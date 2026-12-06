import type { H3Event } from 'h3'
import { requireAnyPermission, requirePermission } from '~/server/utils/requirePermission'
import { planIncludesGrowth } from '~/utils/growthPlans'
import { receptionistPurchased } from '~/utils/receptionistAllowance'
import { blindSpotIncluded } from '~/utils/blindSpotPlan'

// Growth is a paid add-on, and this is where that is true.
//
// It used to be true only in the browser: useGrowthTier read a flag out of
// localStorage, and every /api/growth/* route checked the
// communication_config permission and nothing else. So any account on any
// plan could call the entire Growth API, and the tier was a suggestion the
// UI made rather than something the product enforced.
//
// Two separate questions, deliberately kept apart and answered in this
// order:
//
//   permission  -- may THIS person use Growth for this account?
//   entitlement -- has this ACCOUNT bought Growth at all?
//
// Permission first, so someone without it gets 403 rather than learning
// what the clinic does or does not pay for.

export type GrowthAccess = Awaited<ReturnType<typeof requirePermission>>

export async function requireGrowth(event: H3Event): Promise<GrowthAccess> {
  return entitled(await requirePermission(event, 'communication_config'))
}

/**
 * The lead side of Growth -- the Leads board, a lead's thread and drawer,
 * converting them, and lead conversations in the Inbox. "See leads"
 * (leads_access) opens it on its own, so reception can work leads without
 * "Communication and Growth", which is Settings; that one still includes it.
 */
export async function requireLeads(event: H3Event): Promise<GrowthAccess> {
  return entitled(await requireAnyPermission(event, ['leads_access', 'communication_config']))
}

/**
 * Reports › Leads, which reads what the clinic spends on ads. The same people
 * as the lead side of Growth (requireLeads), who also see reports and are not
 * limited to their own figures -- ad spend is the whole clinic's and cannot
 * be narrowed to one practitioner. utils/routePermissions.ts gates the page
 * the same way. Then the Growth entitlement, like every other Growth figure.
 */
export async function requireGrowthReport(event: H3Event): Promise<GrowthAccess> {
  const access = await requireAnyPermission(event, ['leads_access', 'communication_config'])
  if (!access.teamMember.is_owner) {
    const target = access.teamMember.account_id
    const [reports, ownOnly] = await Promise.all([
      access.supabase.rpc('has_permission', { target_account_id: target, perm_key: 'reports_access' }),
      access.supabase.rpc('has_restriction', { target_account_id: target, perm_key: 'reports_own_only' }),
    ])
    if (!reports.data) throw createError({ statusCode: 403, statusMessage: 'Missing permission: reports_access' })
    if (ownOnly.data) throw createError({ statusCode: 403, statusMessage: 'This report is about the whole clinic, and your role shows only your own figures.' })
  }
  return entitled(access)
}

async function entitled(access: GrowthAccess): Promise<GrowthAccess> {
  // Read alongside the team member in requireActiveAccount, one round trip
  // rather than two; none or several rows arrive as null, as .maybeSingle()
  // gave them here before.
  if (!hasGrowth(access.subscription)) {
    throw createError({
      statusCode: 402,
      statusMessage: 'Growth is not on this subscription. Add it under Billing to use leads, the AI receptionist and reputation.',
    })
  }

  return access
}

/**
 * Comped accounts get everything -- that row exists so QuiroFlow's own
 * account appears in the customer list like any other, not to bill it.
 *
 * A trial includes Growth, without having bought the add-on. The trial
 * exists to sell the product and this is the part most worth selling, so
 * hiding it behind a purchase during the one period a clinic is deciding
 * would be the wrong way round. It does mean a cliff when the trial ends --
 * lead capture stops until they buy -- which is why the refusal says so in
 * words rather than failing quietly.
 *
 * The Practice and Clinic plans include Growth in their price, so they are
 * entitled without growth_addon ever being set. That is a packaging decision,
 * not a flag: such a subscription has no Growth line item on its Stripe invoice, because
 * charging 39 euros on top of a plan sold as "Growth included" is exactly the
 * bill nobody wants to explain. Read the plan here rather than writing
 * growth_addon = true on those rows, so the entitlement cannot drift from what
 * the plan actually is.
 *
 * Past that, the add-on is required. 'locked' and 'canceled' are the two
 * statuses that stop it; past_due is somebody whose card failed this
 * morning, and cutting their lead capture off over that would lose enquiries
 * they have already paid for.
 */
export function hasGrowth(
  subscription: { plan_id?: string | null; growth_addon?: boolean | null; status?: string | null; comped?: boolean | null } | null,
): boolean {
  if (!subscription) return false
  if (subscription.comped) return true
  if (subscription.status === 'trialing') return true
  const entitled = subscription.growth_addon || planIncludesGrowth(subscription.plan_id)
  if (!entitled) return false
  return subscription.status !== 'locked' && subscription.status !== 'canceled'
}

// The AI receptionist, which Growth includes and which is also sold on its
// own (20261014184755_receptionist_addon.sql). Its own question rather than
// hasGrowth(), because an account with only the receptionist must get it
// without the lead pipeline, reputation and the rest of Growth -- and the
// account store's hasReceptionist getter must give the same answer.
//
// The trial has it, on an allowance. Every reply is a paid model call and a
// trial is charged for none of them (receptionist-overage-cron), so a trial
// that has bought nothing gets RECEPTIONIST_TRIAL_REPLIES over the whole
// trial (utils/receptionistAllowance.ts, enforced by overTrialAllowance in
// receptionistUsage.ts) -- enough to see it answer and book. Buying something
// that includes it (the add-on, Growth, or a plan with Growth, through
// Checkout with a card) lifts the allowance. It was left out of the trial
// entirely from 3 Nov to 21 Nov 2026, which meant a trial could not try it.

export function hasReceptionist(
  subscription: { plan_id?: string | null; growth_addon?: boolean | null; receptionist_addon?: boolean | null; status?: string | null; comped?: boolean | null } | null,
): boolean {
  if (!subscription) return false
  if (subscription.comped) return true
  // The same two statuses that stop Growth stop this; past_due keeps it, for
  // the reason hasGrowth gives.
  if (subscription.status === 'locked' || subscription.status === 'canceled') return false
  if (subscription.status === 'trialing') return true
  return receptionistPurchased(subscription)
}

/**
 * How the account comes to have the receptionist, for the settings page's
 * header: the same reading as the Subscription page's card, so the two
 * screens cannot disagree about why a clinic is or is not charged for it.
 * 'trial' is any trialing account: nothing is charged until the trial ends,
 * and one that has bought nothing is held to the trial's allowance.
 */
export type ReceptionistIncludedBy = 'comped' | 'trial' | 'growth' | 'addon' | null

export function receptionistIncludedBy(
  subscription: { plan_id?: string | null; growth_addon?: boolean | null; receptionist_addon?: boolean | null; status?: string | null; comped?: boolean | null } | null,
): ReceptionistIncludedBy {
  if (!subscription || !hasReceptionist(subscription)) return null
  if (subscription.comped) return 'comped'
  if (subscription.status === 'trialing') return 'trial'
  if (subscription.growth_addon || planIncludesGrowth(subscription.plan_id)) return 'growth'
  return 'addon'
}

/** requireGrowth's two questions, in the same order, for the receptionist's own routes. */
export async function requireReceptionist(event: H3Event): Promise<GrowthAccess> {
  const access = await requirePermission(event, 'communication_config')
  if (!hasReceptionist(access.subscription)) {
    throw createError({
      statusCode: 402,
      statusMessage: 'The AI receptionist is not on this subscription. Add it, or Growth, under Billing.',
    })
  }
  return access
}

// The clinic's own look in the patient app, an add-on of its own
// (20261111063546_patient_app_branding.sql). The same reading as
// get_clinic_branding() in the database, which is what the app asks: a comped
// account has it, and a locked or cancelled one keeps nothing it had bought.
// Not part of Growth or of any plan, and not given by the trial.
export function hasClinicBranding(subscription: { branding_addon?: boolean | null; status?: string | null; comped?: boolean | null } | null): boolean {
  if (!subscription) return false
  if (subscription.comped) return true
  if (subscription.status === 'locked' || subscription.status === 'canceled') return false
  return !!subscription.branding_addon
}

// Blind Spot (punto ciego), sold as an add-on and as a plan of its own
// (20261126082211_blind_spot.sql). The rule lives in utils/blindSpotPlan.ts
// so the account store and account_has_blind_spot() read it the same way.
export function hasBlindSpot(subscription: Parameters<typeof blindSpotIncluded>[0]): boolean {
  return blindSpotIncluded(subscription)
}

/** Seeing a patient's progress first, then whether the account has Blind Spot. */
export async function requireBlindSpot(event: H3Event): Promise<GrowthAccess> {
  const access = await requireAnyPermission(event, ['progress_access', 'visit_notes_access'])
  if (!hasBlindSpot(access.subscription)) {
    throw createError({
      statusCode: 402,
      statusMessage: 'Blind Spot is not on this subscription. Add it under Subscription.',
    })
  }
  return access
}
