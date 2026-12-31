<script setup lang="ts">
import { planIncludesGrowth } from '~/utils/growthPlans'
import { BLIND_SPOT_PLAN_ID } from '~/utils/blindSpotPlan'
import { receptionistOnTrialAllowance } from '~/utils/receptionistAllowance'
import { SMS_MONTHLY_FEE_CENTS, SMS_PRICE_CENTS, smsSentCents } from '~/utils/smsBilling'
import type { BillingInfo } from '~/types/billingInfo'
import { annualSavingPercent, clinicAllowance, limitsGrandfathered, meterPercent, planLimitsWaived, checkoutTrialEnd, formatBilling, nextChargeTotal, pricePerMonth, seatAllowance, subscriptionState, trialGraceEndsAt, withIva, billingPrices } from '~/utils/billing'
import type { PaymentEntry } from '~/components/subscription/PaymentsTable.vue'
import type { PlanMeter } from '~/components/subscription/PlanCard.vue'
import type { PriceRow } from '~/components/subscription/PriceRows.vue'

// /subscription, in «lujo y simplicidad» (proposal C, chosen 13 Dec 2026 on
// canvas 7LRj5WvayXZsdmqiTkTAr7): three tabs -- Plan, Add-ons, Payments and
// invoices -- white cards on hairlines, no icons, and the brand colour only on
// "Change plan".
//
// The Plan tab answers the three questions an owner opens it with: what am I
// on (the plan card, with its seats and clinics), how much of the AI
// receptionist have I used (its card: replies, nothing else -- the rest is on
// its own page), and what will be charged, when, to which card (the payment
// card beside them). "What you pay" lists the bill line by line under them.
//
// Nothing on this page formats money or a date itself: utils/billing.ts owns
// both, which is what stopped es-ES amounts appearing inside en-US dates in
// the same sentence.

const SUPPORT_EMAIL = 'hola@quiroflow.com'

interface SubscriptionRow {
  status: string
  billing_interval: string
  extra_professionals: number
  extra_clinics: number
  growth_addon: boolean
  receptionist_addon: boolean
  branding_addon: boolean
  blind_spot_addon: boolean
  verifactu_locations: number
  trial_ends_at: string | null
  comped: boolean
  created_at: string | null
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  plan_id: string
  /** Plan on which this account has no practitioner or location limit (grandfathered terms). */
  limits_waived_on_plan: string | null
  /** Null while a trial's plan still follows the team (sync_trial_plan); set once somebody chose one. */
  plan_chosen_at: string | null
  plans: {
    name: string
    monthly_price_cents: number
    annual_price_cents: number
    included_professionals: number | null
    included_clinics: number | null
    extra_professional_price_cents: number | null
    extra_clinic_price_cents: number | null
  } | null
}

interface PlanRow {
  id: string
  name: string
  monthly_price_cents: number
  annual_price_cents: number
  included_professionals: number | null
  included_clinics: number | null
  extra_professional_price_cents: number | null
  extra_clinic_price_cents: number | null
  sort_order: number
}

interface AddonRow {
  id: string
  name: string
  monthly_price_cents: number
  annual_price_cents: number
  stripe_monthly_price_id?: string | null
}

const route = useRoute()
const router = useRouter()
const store = useAccountStore()
const supabase = useSupabaseClient()
const t = useT()
const { formatLongDate } = useDates()
const { preference: lang } = useLang()
const { showToast } = useToast()
const { openPortal } = useBillingPortal()

const subscription = ref<SubscriptionRow | null>(null)
const plans = ref<PlanRow[]>([])
const growthAddon = ref<AddonRow | null>(null)
const receptionistAddon = ref<AddonRow | null>(null)
// The clinic's own brand in the patient app (Settings > Brand).
const brandingAddon = ref<AddonRow | null>(null)
const brandingPricing = computed(() =>
  brandingAddon.value ? { monthlyPriceCents: brandingAddon.value.monthly_price_cents, annualPriceCents: brandingAddon.value.annual_price_cents } : null,
)
// Blind Spot as an add-on (20261126082211_blind_spot.sql). Offered only once
// Stripe has a price for it, and never on the Blind Spot plan, which is the
// same product sold on its own.
const blindSpotAddon = ref<AddonRow | null>(null)
const blindSpotPricing = computed(() =>
  blindSpotAddon.value ? { monthlyPriceCents: blindSpotAddon.value.monthly_price_cents, annualPriceCents: blindSpotAddon.value.annual_price_cents } : null,
)
const blindSpotOffered = computed(() => (subscription.value?.plan_id !== BLIND_SPOT_PLAN_ID && blindSpotAddon.value?.stripe_monthly_price_id ? blindSpotAddon.value : null))
const receptionistPricing = computed(() =>
  receptionistAddon.value ? { monthlyPriceCents: receptionistAddon.value.monthly_price_cents, annualPriceCents: receptionistAddon.value.annual_price_cents } : null,
)
// 7,50 EUR a month per location from a clinic's VeriFactu live date. Not
// chosen here: it follows Settings > VeriFactu and the number of locations,
// and is not charged while verifactu_locations stays 0.
const verifactuFee = ref<AddonRow | null>(null)
const verifactuFeePricing = computed(() =>
  verifactuFee.value ? { monthlyPriceCents: verifactuFee.value.monthly_price_cents, annualPriceCents: verifactuFee.value.annual_price_cents } : null,
)
const practitioners = ref<{ full_name: string | null }[]>([])
const billingInfo = ref<BillingInfo | null>(null)
const subscriptionIva = useSubscriptionIva()
const loading = ref(true)

const contactHref = computed(() => {
  const subject = encodeURIComponent(`Question about my QuiroFlow plan -- ${store.accountName}`)
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}`
})

async function loadSubscription() {
  const { data } = await supabase
    .from('subscriptions')
    .select(
      'status, billing_interval, extra_professionals, extra_clinics, growth_addon, receptionist_addon, branding_addon, blind_spot_addon, verifactu_locations, trial_ends_at, comped, created_at, stripe_customer_id, stripe_subscription_id, plan_id, limits_waived_on_plan, plan_chosen_at, plans(name, monthly_price_cents, annual_price_cents, included_professionals, included_clinics, extra_professional_price_cents, extra_clinic_price_cents)',
    )
    .eq('account_id', store.accountId!)
    .maybeSingle()
  const row = data as SubscriptionRow | null
  // QuiroFlow's prices in the currency the clinic is billed in (billingPrices).
  subscription.value = row?.plans ? { ...row, plans: billingPrices(row.plans) } : row
}

async function loadPractitioners() {
  const { data } = await supabase
    .from('team_members')
    .select('full_name')
    .eq('account_id', store.accountId!)
    .eq('is_practitioner', true)
    .is('deleted_at', null)
    .order('full_name')
  practitioners.value = data ?? []
}

async function loadBillingInfo() {
  if (!store.isOwner) return
  try {
    billingInfo.value = await $fetch<BillingInfo>('/api/billing/billing-info')
    subscriptionIva.value = billingInfo.value.paysIva ?? true
  } catch {
    billingInfo.value = { hasCustomer: false }
  }
}

// ---------------------------------------------------------------- derived

const state = computed(() =>
  subscription.value ? subscriptionState(subscription.value.status, subscription.value.comped) : 'locked',
)
const comped = computed(() => state.value === 'comped')
/**
 * The page's situation, which picks the notice, the payment card and the
 * words on the plan card. The grace week is still 'trialing' in the
 * database; the store's trialEnded is what tells it apart.
 */
const phase = computed<'comped' | 'past_due' | 'grace' | 'read_only' | 'trial' | 'active'>(() => {
  if (comped.value) return 'comped'
  if (state.value === 'past_due') return 'past_due'
  if (store.trialEnded) return 'grace'
  if (state.value === 'locked' || state.value === 'canceled') return 'read_only'
  if (state.value === 'trialing') return 'trial'
  return 'active'
})
// How long this account's trial is, from the row itself: the subscription is
// created with the trial (create_account_with_owner), so its end minus its
// creation is the length it was promised -- 15 days since
// 20261031144140_fifteen_day_trial, 30 for the trials started before. A
// fixed 30 read «Día 15 de 30» on the first day of a 15-day trial. With no
// creation date, the days left are the best floor there is.
const trialTotalDays = computed(() => {
  const sub = subscription.value
  const left = store.trialDaysLeft ?? 0
  if (!sub?.trial_ends_at || !sub.created_at) return Math.max(1, left)
  const days = Math.round((new Date(sub.trial_ends_at).getTime() - new Date(sub.created_at).getTime()) / 86_400_000)
  return Math.max(1, left, days)
})
// No practitioner or location cap: comped, or a trial with no card yet. The
// database lifts them on the same rule, so the plan card cannot claim a
// limit that the seat trigger does not enforce.
const limitsWaived = computed(() => planLimitsWaived(subscription.value))
const interval = computed<'monthly' | 'annual'>(() =>
  subscription.value?.billing_interval === 'annual' ? 'annual' : 'monthly',
)
const currentPlanIncludesGrowth = computed(() => planIncludesGrowth(subscription.value?.plan_id))
/**
 * While a trial has no card and nobody has chosen a plan, the database keeps
 * it on the plan the team needs (sync_trial_plan, 20261127064737): Practice
 * from two practitioners, invites included, Solo otherwise. Said on the card,
 * so a plan that changed on its own after an invite is not a mystery.
 */
const planFollowsTeam = computed(() => {
  const sub = subscription.value
  if (!sub || store.isBlindSpotOnly) return false
  return sub.status === 'trialing' && !sub.comped && !sub.stripe_subscription_id && !sub.plan_chosen_at && !sub.limits_waived_on_plan && (sub.plan_id === 'starter' || sub.plan_id === 'pro')
})

/** Whether Growth is a billed line of its own, rather than bundled into the plan. */
const growthBilled = computed(() => !!subscription.value?.growth_addon && !currentPlanIncludesGrowth.value)
/** The AI receptionist bought on its own; never billed alongside Growth, which includes it. */
const receptionistBilled = computed(() => !!subscription.value?.receptionist_addon && !subscription.value?.growth_addon && !currentPlanIncludesGrowth.value)
/**
 * Why the account has the AI receptionist, for its card -- or null when it
 * does not: the server's receptionistIncludedBy. Every trial is 'trial', and
 * like a complimentary one is never charged for its replies; one that has
 * bought nothing is held to the trial's allowance (receptionistTrialReplies).
 */
const receptionistIncludedBy = computed<'comped' | 'trial' | 'growth' | 'addon' | null>(() => {
  const sub = subscription.value
  if (!sub) return null
  if (comped.value) return 'comped'
  if (sub.status === 'locked' || sub.status === 'canceled') return null
  if (sub.status === 'trialing') return 'trial'
  if (!sub.growth_addon && !currentPlanIncludesGrowth.value && !sub.receptionist_addon) return null
  return sub.growth_addon || currentPlanIncludesGrowth.value ? 'growth' : 'addon'
})
// This calendar month's replies (receptionist_replies_this_month), counted
// whether or not they are charged.
const receptionistReplies = ref<number | null>(null)
async function loadReceptionistReplies() {
  if (!store.accountId) return
  const { data } = await supabase.rpc('receptionist_replies_this_month', { p_account_id: store.accountId })
  receptionistReplies.value = typeof data === 'number' ? data : Number(data ?? 0)
}
// A trial that has bought nothing: its replies since the trial began, of the
// trial's allowance -- counted as server/utils/receptionistUsage.ts counts
// them. Null otherwise. Read once the subscription is, since it decides.
const receptionistTrialReplies = ref<number | null>(null)
const onTrialAllowance = computed(() => receptionistOnTrialAllowance(subscription.value))
async function loadReceptionistTrialReplies() {
  if (!store.accountId || !onTrialAllowance.value) {
    receptionistTrialReplies.value = null
    return
  }
  receptionistTrialReplies.value = await countReceptionistTrialReplies(supabase, store.accountId, subscription.value?.created_at)
}
watch(onTrialAllowance, loadReceptionistTrialReplies)

/** Locations bought on top of the plan's; none on a plan that does not sell them. */
const extraClinicsBilled = computed(() =>
  subscription.value?.plans?.extra_clinic_price_cents ? (subscription.value.extra_clinics ?? 0) : 0,
)

const shape = computed(() => ({
  interval: interval.value,
  extraProfessionals: subscription.value?.extra_professionals ?? 0,
  extraClinics: extraClinicsBilled.value,
  growthBilled: growthBilled.value,
  receptionistBilled: receptionistBilled.value,
  brandingBilled: !!subscription.value?.branding_addon,
  blindSpotBilled: !!subscription.value?.blind_spot_addon,
  verifactuLocations: subscription.value?.verifactu_locations ?? 0,
}))

const planPricing = computed(() => {
  const p = subscription.value?.plans
  if (!p) return null
  return {
    monthlyPriceCents: p.monthly_price_cents,
    annualPriceCents: p.annual_price_cents,
    extraProfessionalPriceCents: p.extra_professional_price_cents,
    extraClinicPriceCents: p.extra_clinic_price_cents,
  }
})

const addonPricing = computed(() =>
  growthAddon.value
    ? { monthlyPriceCents: growthAddon.value.monthly_price_cents, annualPriceCents: growthAddon.value.annual_price_cents }
    : null,
)

/** The clinic's texts (US only); a complimentary account pays for none. */
const sms = computed(() => (comped.value ? null : (billingInfo.value?.sms ?? null)))
/** The texts the bill below counts: the next invoice's, or this month's. */
const smsLines = computed(() => {
  if (!sms.value) return null
  return sms.value.nextInvoice ?? { month: sms.value.month, sent: sms.value.sent, sentCents: smsSentCents(sms.value.sent), feeCents: SMS_MONTHLY_FEE_CENTS, inStripe: false }
})
const smsLinesCents = computed(() => (smsLines.value ? smsLines.value.feeCents + smsLines.value.sentCents : 0))
/** Texts the next invoice will carry that Stripe has not been told of yet: it is told on the 1st. */
const smsNotInStripeCents = computed(() => (sms.value?.nextInvoice && !sms.value.nextInvoice.inStripe ? smsLinesCents.value : 0))

const perMonthCents = computed(() =>
  planPricing.value ? pricePerMonth(planPricing.value, shape.value, addonPricing.value, verifactuFeePricing.value, receptionistPricing.value, brandingPricing.value, blindSpotPricing.value) : 0,
)

// What the next charge will be, IVA included. Stripe's own figure wherever it
// exists; otherwise the price with IVA, flagged as an estimate once there is
// a subscription Stripe should have answered for -- never presented as the
// invoice.
const usingStripeAmount = computed(() => !!billingInfo.value?.upcoming)
const nextChargeCents = computed(() => {
  if (billingInfo.value?.upcoming) return billingInfo.value.upcoming.totalCents + smsNotInStripeCents.value
  return planPricing.value ? withIva(nextChargeTotal(planPricing.value, shape.value, addonPricing.value, verifactuFeePricing.value, receptionistPricing.value, brandingPricing.value, blindSpotPricing.value)) + smsNotInStripeCents.value : null
})

const planLineItems = computed<PriceRow[]>(() => {
  const sub = subscription.value
  const plan = sub?.plans
  if (!sub || !plan) return []
  const annual = interval.value === 'annual'
  const items: PriceRow[] = [
    {
      key: 'plan',
      label: t(`${plan.name} plan`, `Plan ${plan.name}`),
      detail: planIncludesText(plan.included_professionals, plan.included_clinics),
      amountCents: annual ? plan.annual_price_cents : plan.monthly_price_cents,
    },
  ]
  if (sub.extra_professionals > 0 && plan.extra_professional_price_cents) {
    items.push({
      key: 'seats',
      label: sub.extra_professionals === 1
        ? t('Extra practitioner seat', 'Plaza de profesional extra')
        : t(`${sub.extra_professionals} extra practitioner seats`, `${sub.extra_professionals} plazas de profesional extra`),
      detail: seatCeiling.value !== null ? t(`${practitioners.value.length} of ${seatCeiling.value} seats in use`, `${practitioners.value.length} de ${seatCeiling.value} plazas en uso`) : null,
      amountCents: sub.extra_professionals * plan.extra_professional_price_cents,
      editLabel: t('Change the seats', 'Cambiar las plazas'),
    })
  }
  if (extraClinicsBilled.value > 0 && plan.extra_clinic_price_cents) {
    items.push({
      key: 'locations',
      label: extraClinicsBilled.value === 1 ? t('Extra clinic', 'Clínica extra') : t(`${extraClinicsBilled.value} extra clinics`, `${extraClinicsBilled.value} clínicas extra`),
      detail: clinicCeiling.value !== null ? t(`${store.clinics.length} of ${clinicCeiling.value} in use`, `${store.clinics.length} de ${clinicCeiling.value} en uso`) : null,
      amountCents: extraClinicsBilled.value * plan.extra_clinic_price_cents,
    })
  }
  if (growthBilled.value && growthAddon.value) {
    items.push({
      key: 'growth',
      label: t('Growth', 'Growth'),
      detail: t('Includes the AI receptionist', 'Incluye la recepcionista IA'),
      amountCents: annual ? growthAddon.value.annual_price_cents : growthAddon.value.monthly_price_cents,
    })
  }
  if (receptionistBilled.value && receptionistAddon.value) {
    items.push({
      key: 'receptionist',
      label: t('AI receptionist', 'Recepcionista IA'),
      amountCents: annual ? receptionistAddon.value.annual_price_cents : receptionistAddon.value.monthly_price_cents,
    })
  }
  if (sub.branding_addon && brandingAddon.value) {
    items.push({
      key: 'branding',
      label: t('Your brand in the app', 'Tu marca en la app'),
      amountCents: annual ? brandingAddon.value.annual_price_cents : brandingAddon.value.monthly_price_cents,
    })
  }
  if (sub.blind_spot_addon && blindSpotAddon.value) {
    items.push({
      key: 'blind_spot',
      label: t('Blind Spot', 'Blind Spot'),
      amountCents: annual ? blindSpotAddon.value.annual_price_cents : blindSpotAddon.value.monthly_price_cents,
    })
  }
  const locations = sub.verifactu_locations ?? 0
  if (locations > 0 && verifactuFee.value) {
    items.push({
      key: 'verifactu',
      label: t('VeriFactu', 'VeriFactu'),
      detail: locations === 1 ? t('1 location', '1 centro') : t(`${locations} locations`, `${locations} centros`),
      amountCents: locations * (annual ? verifactuFee.value.annual_price_cents : verifactuFee.value.monthly_price_cents),
    })
  }
  if (smsLines.value) {
    const { month, sent, sentCents, feeCents } = smsLines.value
    const monthName = new Date(`${month}T12:00:00Z`).toLocaleDateString(uiLocaleTag(lang.value), { month: 'long', timeZone: 'UTC' })
    const price = formatBilling(SMS_PRICE_CENTS)
    items.push(
      { key: 'sms-fee', label: t('Text messages, monthly fee', 'SMS, fijo mensual'), detail: t('Your number and its verification', 'Tu número y su verificación'), amountCents: feeCents },
      {
        key: 'sms-sent',
        label: t('Texts sent', 'SMS enviados'),
        detail: month === sms.value?.month ? t(`${sent} in ${monthName} so far × ${price}`, `${sent} en ${monthName}, hasta hoy × ${price}`) : t(`${sent} in ${monthName} × ${price}`, `${sent} en ${monthName} × ${price}`),
        amountCents: sentCents,
      },
    )
  }
  return items
})

function planIncludesText(seats: number | null, clinics: number | null) {
  if (seats === null && clinics === null) return t('No practitioner or clinic limit', 'Sin límite de profesionales ni clínicas')
  const s = seats === null ? t('unlimited practitioners', 'profesionales sin límite') : seats === 1 ? t('1 practitioner', '1 profesional') : t(`${seats} practitioners`, `${seats} profesionales`)
  const c = clinics === null ? t('unlimited clinics', 'clínicas sin límite') : clinics === 1 ? t('1 clinic', '1 clínica') : t(`${clinics} clinics`, `${clinics} clínicas`)
  return t(`${s} and ${c} included`, `${s} y ${c} incluidos`)
}

const seatCeiling = computed(() =>
  seatAllowance(subscription.value?.plans?.included_professionals, subscription.value?.extra_professionals ?? 0, limitsWaived.value),
)

const clinicCeiling = computed(() =>
  clinicAllowance(subscription.value?.plans, subscription.value?.extra_clinics ?? 0, limitsWaived.value),
)

// ------------------------------------------------------------ the plan card

const openTrial = computed(() => limitsWaived.value && !comped.value && !limitsGrandfathered(subscription.value))

const planSubtitle = computed(() => {
  const sub = subscription.value
  if (!sub) return ''
  const cadence = interval.value === 'annual' ? t('Annual', 'Anual') : t('Monthly', 'Mensual')
  switch (phase.value) {
    case 'comped':
      // Nothing to buy on a complimentary account, so no Add-ons tab: what it
      // includes is said here instead.
      return `${sub.created_at ? t(`Complimentary access since ${formatLongDate(sub.created_at)}`, `Acceso de cortesía desde el ${formatLongDate(sub.created_at)}`) : t('Complimentary access', 'Acceso de cortesía')} · ${t('Growth, Your brand and Blind Spot included', 'Growth, Tu marca y Blind Spot incluidos')}`
    case 'trial':
      return planFollowsTeam.value
        ? t('Free trial · the plan follows your team until you choose one', 'Prueba gratuita · el plan sigue a tu equipo hasta que elijas uno')
        : t('Free trial', 'Prueba gratuita')
    case 'grace':
      return t('Trial ended', 'Prueba terminada')
    case 'read_only':
      return state.value === 'canceled' ? t('Cancelled · read-only', 'Cancelada · en solo lectura') : t('No card · read-only', 'Sin tarjeta · en solo lectura')
    case 'past_due':
      return t(`${cadence} · payment pending`, `${cadence} · pago pendiente`)
    default: {
      const withGrowth = sub.growth_addon || currentPlanIncludesGrowth.value
      if (withGrowth) return t(`${cadence} · with Growth and the AI receptionist`, `${cadence} · con Growth y la recepcionista IA`)
      if (sub.receptionist_addon) return t(`${cadence} · with the AI receptionist`, `${cadence} · con la recepcionista IA`)
      return cadence
    }
  }
})

const planAmountNote = computed(() => {
  if (phase.value === 'comped') return t('it does not expire and there is no card on file', 'no caduca y no hay tarjeta guardada')
  if (phase.value === 'trial' && subscription.value?.trial_ends_at) return withoutIva(t(`+ IVA from ${formatLongDate(subscription.value.trial_ends_at)}`, `+ IVA desde el ${formatLongDate(subscription.value.trial_ends_at)}`))
  if (sms.value && (phase.value === 'active' || phase.value === 'past_due')) return t('plus the texts you send', 'más los SMS que envíes')
  if (phase.value === 'read_only') return withoutIva(t('+ IVA once reactivated', '+ IVA al reactivarla'))
  return withoutIva(t(`+ IVA · ${formatBilling(withIva(perMonthCents.value))} incl. IVA`, `+ IVA · ${formatBilling(withIva(perMonthCents.value))} con IVA`))
})

const planMeters = computed<PlanMeter[]>(() => {
  const sub = subscription.value
  const plan = sub?.plans
  if (!sub || phase.value === 'read_only') return []
  const used = practitioners.value.length
  const clinics = store.clinics.length
  const unlimitedNote = comped.value ? t('no limit on this account', 'sin límite en esta cuenta') : t('no limit during the trial', 'sin límite en la prueba')

  const seats: PlanMeter = { key: 'seats', label: t('Practitioners', 'Profesionales'), percent: null, foot: '' }
  if (comped.value || openTrial.value) {
    seats.aside = openTrial.value && plan?.included_professionals ? t(`${plan.included_professionals} included`, `${plan.included_professionals} incluidos`) : null
    seats.percent = openTrial.value ? meterPercent(used, plan?.included_professionals ?? null) : null
    seats.foot = `${used} · ${unlimitedNote}`
  } else if (seatCeiling.value === null) {
    seats.foot = t(`${used} · no seat limit`, `${used} · sin límite de plazas`)
  } else {
    seats.aside = sub.extra_professionals > 0 && plan?.extra_professional_price_cents ? t(`${sub.extra_professionals} extra · ${formatBilling(plan.extra_professional_price_cents)}`, `${sub.extra_professionals} extra · ${formatBilling(plan.extra_professional_price_cents)}`) : null
    seats.percent = meterPercent(used, seatCeiling.value)
    seats.foot = t(`${used} of ${seatCeiling.value} seats`, `${used} de ${seatCeiling.value} plazas`)
  }

  const locations: PlanMeter = { key: 'clinics', label: t('Clinics', 'Clínicas'), percent: null, foot: '' }
  if (comped.value || openTrial.value) {
    locations.aside = openTrial.value && plan?.included_clinics ? (plan.included_clinics === 1 ? t('1 included', '1 incluida') : t(`${plan.included_clinics} included`, `${plan.included_clinics} incluidas`)) : null
    locations.percent = openTrial.value ? meterPercent(clinics, plan?.included_clinics ?? null) : null
    locations.foot = `${clinics} · ${unlimitedNote}`
  } else if (clinicCeiling.value === null) {
    locations.foot = t(`${clinics} · no clinic limit`, `${clinics} · sin límite de clínicas`)
  } else {
    // A plan that does not sell extra clinics: the next one needs Clinic.
    locations.aside = extraClinicsBilled.value > 0 && plan?.extra_clinic_price_cents
      ? t(`${extraClinicsBilled.value} extra · ${formatBilling(plan.extra_clinic_price_cents)}`, `${extraClinicsBilled.value} extra · ${formatBilling(plan.extra_clinic_price_cents)}`)
      : !plan?.extra_clinic_price_cents && clinics >= clinicCeiling.value ? t('Another, with Clinic', 'Otra, con Clinic') : null
    locations.percent = meterPercent(clinics, clinicCeiling.value)
    locations.foot = t(`${clinics} of ${clinicCeiling.value}`, `${clinics} de ${clinicCeiling.value}`)
  }
  return [seats, locations]
})

const annualLabel = computed(() => {
  if (!planPricing.value) return null
  const saving = annualSavingPercent({ monthlyPriceCents: planPricing.value.monthlyPriceCents, annualPriceCents: planPricing.value.annualPriceCents })
  return saving > 0 ? t(`Annual · save ${saving}%`, `Anual · ahorra ${saving} %`) : t('Annual', 'Anual')
})

const paymentVariant = computed<'active' | 'trial' | 'grace' | 'read_only' | 'past_due'>(() =>
  phase.value === 'comped' ? 'active' : phase.value,
)
const paymentDate = computed(() => billingInfo.value?.nextPaymentDate ?? (phase.value === 'trial' ? subscription.value?.trial_ends_at ?? null : null))

const smsNextInvoice = computed(() => (phase.value === 'active' ? (sms.value?.nextInvoice ?? null) : null))
const nextPaymentNote = computed(() => (smsNextInvoice.value && !smsNextInvoice.value.inStripe ? t('With the texts sent so far', 'Con los SMS enviados hasta hoy') : null))

/** When the account went read-only: the end of the grace week after the trial. */
const readOnlySince = computed(() => {
  if (store.graceEndsAt) return store.graceEndsAt
  const ends = subscription.value?.trial_ends_at
  if (phase.value !== 'read_only' || state.value !== 'locked' || !ends) return null
  // Locked by hand, or for a payment that never came: no trial date to name.
  const since = trialGraceEndsAt(ends)
  return since.getTime() <= Date.now() ? since : null
})

// ------------------------------------------------------------------ views

type View = 'plan' | 'addons' | 'payments'
const view = ref<View>(route.query.tab === 'payments' ? 'payments' : route.query.tab === 'addons' ? 'addons' : 'plan')
const changingPlan = ref(false)
const changeInterval = ref<'monthly' | 'annual' | null>(null)

// A comped account has no bill and nothing to buy: no tabs at all. An account
// that bought only Blind Spot buys no add-ons.
const views = computed(() => {
  if (comped.value) return []
  return [
    { key: 'plan', label: t('Plan', 'Plan') },
    ...(store.isBlindSpotOnly ? [] : [{ key: 'addons', label: t('Add-ons', 'Complementos') }]),
    { key: 'payments', label: t('Payments and invoices', 'Pagos y facturas') },
  ]
})

watch(view, (value) => {
  changingPlan.value = false
  if (value === 'payments') loadPayments()
}, { immediate: true })

function openChangePlan(intervalWanted: 'monthly' | 'annual' | null = null) {
  changeInterval.value = intervalWanted
  view.value = 'plan'
  changingPlan.value = true
}

// ---------------------------------------------------------------- payments

const payments = ref<PaymentEntry[]>([])
const loadingPayments = ref(false)
const paymentsLoaded = ref(false)
async function loadPayments() {
  if (paymentsLoaded.value || !store.isOwner) return
  loadingPayments.value = true
  try {
    const result = await $fetch<{ payments: PaymentEntry[] }>('/api/billing/payments')
    payments.value = result.payments
    paymentsLoaded.value = true
  } catch {
    payments.value = []
  } finally {
    loadingPayments.value = false
  }
}

// -------------------------------------------------------- post-checkout poll

const MAX_ATTEMPTS = 20
const activating = ref(false)
// When the checkout just completed carried the trial over, the date its first
// charge lands on -- the same rule subscribe.post.ts applied to build it.
// Captured once, on return, because the webhook will rewrite the row it is
// read from while the poll runs.
const activatingFirstChargeOn = ref<string | null>(null)
const attempt = ref(0)
const secondsToNext = ref(3)
let pollTimer: ReturnType<typeof setTimeout> | undefined
let tickTimer: ReturnType<typeof setInterval> | undefined

function stopPolling() {
  clearTimeout(pollTimer)
  clearInterval(tickTimer)
  activating.value = false
}

// Backoff, capped: a webhook that never arrives must not leave the tab
// hammering the API forever. When the attempts run out the copy falls back to
// "we'll email you", which is what actually happens.
async function pollForActivation() {
  if (attempt.value >= MAX_ATTEMPTS) {
    stopPolling()
    return
  }
  attempt.value += 1
  await loadSubscription()
  if (subscription.value?.stripe_subscription_id) {
    // The account store too, not only this page's copy of the row: it is what
    // the banner on every other page reads, and it would otherwise go on
    // asking for the card just added until a hard refresh.
    await Promise.all([loadBillingInfo(), store.load()])
    stopPolling()
    router.replace({ query: {} })
    return
  }
  const delay = Math.min(15, 2 + attempt.value)
  secondsToNext.value = delay
  clearInterval(tickTimer)
  tickTimer = setInterval(() => {
    if (secondsToNext.value > 0) secondsToNext.value -= 1
  }, 1000)
  pollTimer = setTimeout(pollForActivation, delay * 1000)
}

function refreshNow() {
  clearTimeout(pollTimer)
  clearInterval(tickTimer)
  pollForActivation()
}

onBeforeUnmount(stopPolling)

onMounted(async () => {
  const [, { data: planRows }, { data: addonRows }] = await Promise.all([
    loadSubscription(),
    supabase
      .from('plans')
      .select(
        'id, name, monthly_price_cents, annual_price_cents, included_professionals, included_clinics, extra_professional_price_cents, extra_clinic_price_cents, sort_order',
      )
      .order('sort_order'),
    supabase.from('addons').select('id, name, monthly_price_cents, annual_price_cents, stripe_monthly_price_id'),
    loadPractitioners(),
    loadBillingInfo(),
    loadReceptionistReplies(),
  ])
  // The Blind Spot plan is the standalone product's, and the only one it is
  // offered; a clinic on the whole of QuiroFlow is offered the others.
  plans.value = (planRows ?? []).map((p) => billingPrices(p)).filter((p) => (store.isBlindSpotOnly ? p.id === BLIND_SPOT_PLAN_ID : p.id !== BLIND_SPOT_PLAN_ID))
  const addons = (addonRows ?? []).map((a) => billingPrices(a))
  growthAddon.value = addons.find((a) => a.id === 'growth') ?? null
  receptionistAddon.value = addons.find((a) => a.id === 'receptionist') ?? null
  brandingAddon.value = addons.find((a) => a.id === 'branding') ?? null
  blindSpotAddon.value = addons.find((a) => a.id === 'blind_spot') ?? null
  verifactuFee.value = addons.find((a) => a.id === 'verifactu') ?? null
  loading.value = false

  if (route.query.checkout === 'success' && !subscription.value?.stripe_subscription_id) {
    activatingFirstChargeOn.value = checkoutTrialEnd(subscription.value) ? subscription.value?.trial_ends_at ?? null : null
    activating.value = true
    pollForActivation()
  }

  // Settings > Brand and the Blind Spot test send the owner here to switch
  // the add-on on: the Add-ons tab opens on the same confirmation its switch
  // opens, with Stripe's charge shown before anything is bought.
  const addon = route.query.addon
  const wanted =
    (addon === 'branding' && brandingAddon.value && !subscription.value?.branding_addon) ||
    (addon === 'blind_spot' && blindSpotOffered.value && !subscription.value?.blind_spot_addon)
  if (wanted && store.isOwner && !comped.value && !store.isBlindSpotOnly) {
    view.value = 'addons'
    await nextTick()
    addonsCard.value?.start(addon as 'branding' | 'blind_spot', true)
  }
})

// The add-on's change lands through the Stripe webhook, a moment after
// subscribe answers, so the row is re-read until it says what was asked for
// -- a single reload right away would still show the add-on off.
const addonsCard = ref<{ start: (key: 'growth' | 'receptionist' | 'branding' | 'blind_spot', on: boolean) => void } | null>(null)
async function onAddonChanged(expect: { growth: boolean; receptionist: boolean; branding: boolean; blindSpot: boolean }) {
  for (let i = 0; i < 8; i++) {
    await loadSubscription()
    const sub = subscription.value
    if (sub && !!sub.growth_addon === expect.growth && !!sub.receptionist_addon === expect.receptionist && !!sub.branding_addon === expect.branding && !!sub.blind_spot_addon === expect.blindSpot) break
    await new Promise((r) => setTimeout(r, 1500))
  }
  await loadBillingInfo()
  paymentsLoaded.value = false
}

// The change is applied by Stripe in place (subscribe.post.ts updates the
// subscription with create_prorations), so the row here is stale until the
// webhook lands. Re-reading both is cheaper than guessing what changed.
async function onPlanChanged() {
  changingPlan.value = false
  loading.value = true
  await Promise.all([loadSubscription(), loadBillingInfo()])
  paymentsLoaded.value = false
  loading.value = false
}

function openStripePortal() {
  openPortal()
}
function openStripeCancel() {
  openPortal('cancel')
}

// "Add a card", on the payment card.
//
// This once called openStripePortal(), and could not work: the Customer
// Portal needs a Stripe customer, and a TRIALING account has never had one --
// nothing creates it until a subscription is started. portal-session answered
// 400 every time, useBillingPortal swallowed it, and the browser was sent to
// a mailto:.
//
// Collecting a first card is Checkout's job, and Checkout is also what
// creates the customer the portal needs later. The plan is the one they are
// already trialing, so there is nothing to ask them first -- the seat count
// and Growth flag come from the same row so the card they add matches what
// they have been using.
//
// An account that DOES have a customer (past_due, or changing a card later)
// still goes to the portal, which is the right tool once it exists.
const addingCard = ref(false)

async function addPaymentMethod() {
  const sub = subscription.value
  // The subscription row, NOT billingInfo.hasCustomer. billingInfo comes from
  // Stripe and loadBillingInfo() reports { hasCustomer: false } when that call
  // fails for any reason -- so an account that HAS a customer looks like one
  // that does not whenever Stripe is unreachable or unconfigured, and would be
  // sent to Checkout to buy a subscription it already has. stripe_customer_id
  // is the same fact portal-session itself gates on, read from our own table.
  //
  // Except once that subscription has ended. The customer survives a
  // cancellation, but the portal can only manage a subscription, never start
  // one -- so a cancelled account sent there had a card form and nothing to
  // attach it to. Checkout reuses the same customer (subscribe.post.ts).
  if (sub?.stripe_customer_id && state.value !== 'canceled') {
    openStripePortal()
    return
  }
  if (!sub?.plan_id || addingCard.value) return
  addingCard.value = true
  try {
    const result = await $fetch<{ url?: string; updated?: boolean }>('/api/billing/subscribe', {
      method: 'POST',
      body: {
        planId: sub.plan_id,
        interval: interval.value,
        extraProfessionals: sub.extra_professionals ?? 0,
        extraClinics: sub.plans?.extra_clinic_price_cents ? (sub.extra_clinics ?? 0) : 0,
        growth: !!sub.growth_addon,
        receptionist: !!sub.receptionist_addon,
      },
    })
    if (result.url) {
      window.location.href = result.url
      return
    }
    // No redirect means Stripe considered it already subscribed, so the
    // page's own data is what is stale.
    await Promise.all([loadSubscription(), loadBillingInfo()])
  } catch (error: unknown) {
    const detail = (error as { data?: { statusMessage?: string } })?.data?.statusMessage
    showToast(detail || t('Could not start checkout. Please try again.', 'No se pudo iniciar el pago. Inténtalo de nuevo.'), 'error')
  } finally {
    addingCard.value = false
  }
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Subscription', 'Suscripción')" />

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-16 pt-5 sm:px-6 lg:px-10 lg:pt-7">
      <div class="flex max-w-[1080px] flex-col gap-8">
        <!-- Not the permission: /api/billing/* refuses a non-owner server-side.
             This is the courtesy that explains why the page is empty. -->
        <SubscriptionNonOwnerNotice v-if="!store.isOwner" :owner-name="null" :support-email="SUPPORT_EMAIL" class="max-w-[620px]" />

        <SubscriptionLoadingSkeleton v-else-if="loading" />

        <div v-else-if="!subscription" class="text-[14px] text-ink-muted">
          {{ t('No subscription found. Contact', 'No se ha encontrado ninguna suscripción. Escríbenos a') }}
          <a :href="contactHref" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ SUPPORT_EMAIL }}</a>.
        </div>

        <template v-else>
          <header class="flex flex-wrap items-start gap-3">
            <div class="min-w-0 flex-1">
              <div class="hidden items-center gap-1 lg:flex">
                <h2 class="text-[22px] font-semibold tracking-tightTitle text-ink-900">{{ t('Subscription', 'Suscripción') }}</h2>
                <UiHelpIcon :text="t('Your plan with QuiroFlow, what you pay and when. Only the account owner sees it.', 'Tu plan con QuiroFlow, lo que pagas y cuándo. Solo la ve el propietario de la cuenta.')" />
              </div>
              <p class="mt-1 text-[14px] text-ink-muted">
                {{ store.accountName }}<template v-if="subscription.created_at"> · {{ t(`customer since ${formatLongDate(subscription.created_at)}`, `cliente desde el ${formatLongDate(subscription.created_at)}`) }}</template>
              </p>
            </div>
            <UiBtn
              v-if="!comped && !changingPlan"
              variant="primary"
              data-cy="subscription-change-plan"
              @click="openChangePlan()"
            >
              {{ t('Change plan', 'Cambiar de plan') }}
            </UiBtn>
          </header>

          <SubscriptionTabs v-if="views.length > 1" v-model="view" :items="views" />

          <SubscriptionActivatingCard
            v-if="activating"
            :amount-cents="nextChargeCents"
            :first-charge-on="activatingFirstChargeOn"
            :attempt="attempt"
            :max-attempts="MAX_ATTEMPTS"
            :seconds-to-next="secondsToNext"
            :support-email="SUPPORT_EMAIL"
            @refresh="refreshNow"
          />

          <!-- ======================= CHANGE PLAN ========================= -->
          <!-- Its own screen rather than a section below the fold: it is the
               action the header's primary button exists to reach. -->
          <SubscriptionChangePlanPanel
            v-if="view === 'plan' && changingPlan"
            :plans="plans"
            :current-plan-id="subscription.plan_id"
            :limits-waived-on-plan="subscription.limits_waived_on_plan"
            :current-interval="interval"
            :initial-interval="changeInterval"
            :current-extra-seats="subscription.extra_professionals"
            :current-extra-clinics="extraClinicsBilled"
            :open-clinic-count="store.clinics.length"
            :current-growth="!!subscription.growth_addon"
            :growth-addon="growthAddon"
            :current-receptionist="receptionistBilled"
            :receptionist-addon="receptionistAddon"
            :card="billingInfo?.card ?? null"
            :renewal-date="billingInfo?.nextPaymentDate ?? null"
            @back="changingPlan = false"
            @changed="onPlanChanged"
          />

          <!-- ============================ PLAN ============================ -->
          <template v-else-if="view === 'plan'">
            <SubscriptionTrialBanner
              v-if="phase === 'trial' && store.trialDaysLeft !== null"
              :days-left="store.trialDaysLeft"
              :total-days="trialTotalDays"
              :ends-at="subscription.trial_ends_at"
              :card-on-file="!!subscription.stripe_subscription_id"
            />
            <SubscriptionTrialEndedBanner
              v-else-if="phase === 'grace' || phase === 'read_only'"
              :mode="phase === 'grace' ? 'grace' : 'read_only'"
              :trial-ends-at="subscription.trial_ends_at"
              :grace-ends-at="phase === 'grace' ? store.graceEndsAt : readOnlySince"
            />
            <SubscriptionFailedBanner
              v-else-if="phase === 'past_due'"
              :amount-cents="billingInfo?.pastDue?.amountCents ?? nextChargeCents"
              :attempted-on="billingInfo?.pastDue?.attemptedAt ?? null"
              :decline-reason="billingInfo?.pastDue?.declineReason ?? t('The bank declined it.', 'El banco lo rechazó.')"
              :next-attempt-at="billingInfo?.pastDue?.nextAttemptAt ?? null"
              :cancel-at="billingInfo?.pastDue?.cancelAt ?? null"
              :invoice-url="billingInfo?.pastDue?.invoiceUrl ?? null"
            />

            <div class="grid items-start gap-5" :class="comped ? '' : 'lg:grid-cols-[minmax(0,1fr)_300px]'">
              <div class="flex min-w-0 flex-col gap-5">
                <SubscriptionPlanCard
                  :plan-name="subscription.plans?.name ?? t('Plan', 'Plan')"
                  :subtitle="planSubtitle"
                  :follows-team="phase === 'trial' && planFollowsTeam"
                  :amount-label="comped ? t('Your fee', 'Tu cuota') : t('Per month', 'Al mes')"
                  :amount="comped ? t('No charge', 'Sin cargo') : formatBilling(perMonthCents + (sms && phase !== 'read_only' ? SMS_MONTHLY_FEE_CENTS : 0))"
                  :amount-note="planAmountNote"
                  :meters="planMeters"
                />
                <SubscriptionSmsCard v-if="sms" :sms="sms" />
                <SubscriptionReceptionistCard
                  v-if="receptionistIncludedBy && !store.isBlindSpotOnly"
                  :included-by="receptionistIncludedBy"
                  :replies="receptionistReplies"
                  :trial-replies="onTrialAllowance ? receptionistTrialReplies : undefined"
                />
              </div>
              <SubscriptionNextPaymentCard
                v-if="!comped"
                :variant="paymentVariant"
                :total-cents="phase === 'past_due' ? (billingInfo?.pastDue?.amountCents ?? nextChargeCents) : nextChargeCents"
                :date="phase === 'past_due' ? (billingInfo?.pastDue?.attemptedAt ?? null) : paymentDate"
                :card="billingInfo?.card ?? null"
                :card-on-file="!!subscription.stripe_subscription_id && state !== 'canceled'"
                :holder="billingInfo?.name ?? store.accountName"
                :trial-ended-on="subscription.trial_ends_at"
                :estimated="!usingStripeAmount && !!subscription.stripe_subscription_id"
                :note="nextPaymentNote"
                :busy="addingCard"
                @add-card="addPaymentMethod"
                @portal="openStripePortal"
                @payments="view = 'payments'"
              />
            </div>

            <SubscriptionPriceRows
              v-if="!comped && phase !== 'read_only' && planLineItems.length"
              :title="smsNextInvoice ? t('Your next invoice', 'Tu próxima factura') : phase === 'trial' || phase === 'grace' ? t('What you will pay', 'Lo que pagarás') : t('What you pay', 'Lo que pagas')"
              :help="phase === 'trial' && planFollowsTeam
                ? t('During the trial the plan follows your team: Practice from two practitioners, invites included. Choose one yourself and it stays.', 'Durante la prueba el plan sigue a tu equipo: Practice a partir de dos profesionales, contando las invitaciones. Si eliges uno tú, se mantiene.')
                : null"
              :interval="interval"
              :annual-label="annualLabel"
              :can-change="store.isOwner"
              :rows="planLineItems"
              :total-label="smsNextInvoice && !smsNextInvoice.inStripe ? t('Total so far', 'Total hasta hoy') : smsNextInvoice ? t('Total', 'Total') : t('Total per month', 'Total al mes')"
              :total-cents="perMonthCents + smsLinesCents"
              :total-note="smsNextInvoice && paymentDate ? t(`Charged on ${formatLongDate(paymentDate)}`, `Se cobra el ${formatLongDate(paymentDate)}`) : withoutIva(t(`+ IVA · ${formatBilling(withIva(perMonthCents))} incl. IVA`, `+ IVA · ${formatBilling(withIva(perMonthCents))} con IVA`))"
              @interval="(value) => openChangePlan(value)"
              @edit="openChangePlan()"
            />
          </template>

          <!-- ========================== ADD-ONS =========================== -->
          <SubscriptionAddonsCard
            v-else-if="view === 'addons'"
            ref="addonsCard"
            :plan-id="subscription.plan_id"
            :plan-name="subscription.plans?.name ?? ''"
            :interval="interval"
            :extra-professionals="subscription.extra_professionals ?? 0"
            :growth-on="!!subscription.growth_addon"
            :receptionist-on="!!subscription.receptionist_addon"
            :plan-includes-growth="currentPlanIncludesGrowth"
            :comped="comped"
            :trialing="subscription.status === 'trialing'"
            :growth-prices="growthAddon"
            :receptionist-prices="receptionistAddon"
            :branding-on="!!subscription.branding_addon"
            :branding-prices="brandingAddon"
            :blind-spot-on="!!subscription.blind_spot_addon"
            :blind-spot-prices="blindSpotOffered"
            :can-manage="store.isOwner"
            :receptionist-replies="receptionistReplies"
            :per-month-cents="perMonthCents"
            :renewal-date="billingInfo?.nextPaymentDate ?? null"
            :card="billingInfo?.card ?? null"
            @changed="onAddonChanged"
          />

          <!-- ==================== PAYMENTS AND INVOICES ==================== -->
          <template v-else>
            <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
              <SubscriptionPaymentsTable
                :payments="payments"
                :loading="loadingPayments"
                :first-charge-date="phase === 'trial' ? subscription.trial_ends_at : null"
                @download-all="openStripePortal"
              />
              <SubscriptionNextPaymentCard
                :variant="paymentVariant"
                :total-cents="phase === 'past_due' ? (billingInfo?.pastDue?.amountCents ?? nextChargeCents) : nextChargeCents"
                :date="phase === 'past_due' ? (billingInfo?.pastDue?.attemptedAt ?? null) : paymentDate"
                :card="billingInfo?.card ?? null"
                :card-on-file="!!subscription.stripe_subscription_id && state !== 'canceled'"
                :holder="billingInfo?.name ?? store.accountName"
                :trial-ended-on="subscription.trial_ends_at"
                :estimated="!usingStripeAmount && !!subscription.stripe_subscription_id"
                :note="nextPaymentNote"
                :busy="addingCard"
                compact
                @add-card="addPaymentMethod"
                @portal="openStripePortal"
              />
            </div>

            <SubscriptionBillingRecord
              v-if="billingInfo?.hasCustomer"
              :account-name="store.accountName"
              :name="billingInfo?.name ?? null"
              :tax-id="billingInfo?.taxId ?? null"
              :billing-email="billingInfo?.email ?? null"
              :address="billingInfo?.address ?? null"
              @portal="openStripePortal"
            />
            <p v-else class="text-[14px] text-ink-muted">{{ t('No billing details yet — start a subscription first.', 'Todavía no hay datos de facturación: primero inicia una suscripción.') }}</p>

            <!-- Keyed off our OWN subscription row, not off billing-info.
                 Reading the Stripe customer can fail (rate limit, outage, a key
                 that is not configured in an environment) and an owner who
                 cannot reach "Cancel subscription" because of that has no way
                 out of a plan they are paying for. -->
            <div v-if="subscription.stripe_subscription_id && state !== 'canceled'" class="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <UiBtn variant="link" tone="ink" size="lg" data-cy="subscription-cancel" @click="openStripeCancel">
                {{ t('Cancel subscription', 'Cancelar la suscripción') }}
              </UiBtn>
              <span class="text-[14px] text-ink-muted">
                <template v-if="billingInfo?.nextPaymentDate">{{ t(`If you cancel, you keep access until ${formatLongDate(billingInfo.nextPaymentDate)}.`, `Si la cancelas, sigues teniendo acceso hasta el ${formatLongDate(billingInfo.nextPaymentDate)}.`) }}</template>
                <template v-else>{{ t('If you cancel, you keep access until the end of the period you have paid for.', 'Si la cancelas, sigues teniendo acceso hasta el final del periodo pagado.') }}</template>
              </span>
            </div>
          </template>

          <p v-if="!changingPlan" class="text-[14px] text-ink-muted">
            {{ t('Any question about your invoice? Write to', '¿Alguna duda con tu factura? Escríbenos a') }}
            <a :href="contactHref" class="text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900">{{ SUPPORT_EMAIL }}</a>
            {{ t('and a person answers.', 'y te responde una persona.') }}
          </p>
        </template>
      </div>
    </div>
  </div>
</template>
