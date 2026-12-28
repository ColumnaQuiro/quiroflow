import { NO_COLLABORATORS, collaboratorSettings, type CollaboratorColumns, type CollaboratorSettings } from '~/utils/collaboratorSettings'
import { defineStore } from 'pinia'
import type { UiLanguage } from '../utils/uiLanguage'
import type { AccountProduct } from '../utils/blindSpotPlan'
import { accountRegion, type AccountRegion } from '../utils/money'

export interface TeamMember {
  id: string
  account_id: string
  full_name: string
  role: 'owner' | 'practitioner' | 'front_desk'
  color: string
  is_owner: boolean
  is_practitioner?: boolean
  theme_preference: 'light' | 'dark' | 'system'
  language_preference: UiLanguage
  photo_storage_path: string | null
}

export type PermissionValue = boolean | 'all' | 'own' | 'none'

// Remembers which clinic a team member was last looking at across reloads.
// Scoped to whatever ends up in this.clinics (account-scoped) before being
// trusted, so a stale id from a previous account/browser profile can't leak
// in.
//
// A cookie, not only localStorage. A full page load runs load() on the
// server, where localStorage does not exist, so the server picked clinics[0]
// -- and the client, receiving the store already loaded, never looked again:
// every reload quietly switched a two-clinic account back to whichever clinic
// the database happened to list first. The cookie reaches the server;
// localStorage is still read as a fallback so an existing choice survives the
// change.
const CURRENT_CLINIC_STORAGE_KEY = 'quiroflow-current-clinic-id'
const CLINIC_COOKIE_OPTIONS = { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' as const }

// The load in progress, per store instance. A second caller used to return at
// once while the first was still waiting on the bootstrap, so middleware could
// go on to read an empty store -- no team member, no permissions -- and route
// on that. Keyed by the store rather than held in a module variable because on
// the server the module outlives the request, and a promise is not state the
// SSR payload can carry.
const inFlightLoads = new WeakMap<object, Promise<void>>()

export interface Clinic {
  id: string
  account_id: string
  name: string
  address: string | null
  slot_duration_minutes: number
  business_hours: Record<string, [string, string][]> | null
  legal_name: string | null
  tax_id: string | null
  invoice_footer_text: string | null
  logo_storage_path: string | null
}

export const useAccountStore = defineStore('account', {
  state: () => ({
    teamMember: null as TeamMember | null,
    accountName: '' as string,
    accountSlug: '' as string,
    whatsappConfirmationTemplateName: '' as string,
    whatsappRecallTemplateName: '' as string,
    schedulingPolicyFeeCents: null as number | null,
    // Which country a phone number belongs to when nobody has said: the
    // manual "add a number" field, the new-patient forms, and an import's
    // fallback. Hardcoded 'ES' everywhere before this, which quietly made
    // every number Spanish for any clinic that isn't.
    defaultPhoneCountry: 'ES' as string,
    // Europe or the United States (accounts.region): the currency every
    // amount is in. Handed to formatMoney through useMoneyRegion().
    region: 'eu' as AccountRegion,
    // The clinic requires every team member to sign in with an
    // authenticator-app code (Settings > Team Members).
    requireTwoFactor: false,
    // What get_my_bootstrap said about the second factor: 'ok', or
    // 'verify'/'enroll' while it is still owed, in which case nothing else
    // in here is filled and `loaded` stays false so the next navigation asks
    // again. null until the first load answers.
    twoFactorGate: null as 'ok' | 'verify' | 'enroll' | null,
    clinics: [] as Clinic[],
    currentClinicId: null as string | null,
    permissions: {} as Record<string, PermissionValue>,
    subscriptionStatus: null as string | null,
    trialEndsAt: null as string | null,
    growthAddon: false,
    receptionistAddon: false,
    blindSpotAddon: false,
    // 'blind_spot': the account bought only Blind Spot and sees only that
    // (utils/blindSpotPlan.ts). 'clinic' is the whole of QuiroFlow.
    product: 'clinic' as AccountProduct,
    planId: null as string | null,
    comped: false,
    hasStripeSubscription: false,
    // What kind of clinic this is and what it has switched off
    // (accounts.clinic_types / hidden_modules, utils/clinicTypes.ts). Read
    // through useClinicType(), which turns them into words and switches.
    clinicTypes: null as string[] | null,
    hiddenModules: [] as string[],
    // Practitioners paid a commission (Ajustes › Cuentas y colaboradores).
    collaborators: { ...NO_COLLABORATORS } as CollaboratorSettings,
    loaded: false,
    /** The last read did not answer (utils/accountBootstrap.ts): not the same as having no clinic. */
    loadFailed: false,
    loading: false,
  }),
  getters: {
    accountId: (state) => state.teamMember?.account_id ?? null,
    currentClinic: (state) => state.clinics.find((c) => c.id === state.currentClinicId) ?? null,
    isOwner: (state) => state.teamMember?.is_owner ?? false,
    // No row at all (shouldn't happen post-backfill, but a store reload
    // mid-migration is possible) fails open, same as requireActiveAccount.
    isBillingLocked: (state) => state.subscriptionStatus === 'locked' || state.subscriptionStatus === 'canceled',
    // The same rule the server applies in requireGrowth, so the screen and
    // the API cannot disagree about what this account has bought. Trialing
    // counts: the trial exists to sell the product, and this is the part
    // most worth selling.
    hasGrowthAddon: (state) =>
      state.comped ||
      state.subscriptionStatus === 'trialing' ||
      ((state.growthAddon || planIncludesGrowth(state.planId))
        && state.subscriptionStatus !== 'locked' && state.subscriptionStatus !== 'canceled'),
    // hasReceptionist() on the server: Growth includes the receptionist, it
    // is also sold on its own, and the trial has it on an allowance
    // (RECEPTIONIST_TRIAL_REPLIES) until it buys it.
    hasReceptionist: (state) =>
      state.comped ||
      ((state.subscriptionStatus === 'trialing' || state.growthAddon || planIncludesGrowth(state.planId) || state.receptionistAddon)
        && state.subscriptionStatus !== 'locked' && state.subscriptionStatus !== 'canceled'),
    // Personal (staff files, documents, the gestoría pack, profitability):
    // Practice and Clinic, a trial, or comped -- staffSectionIncluded, which
    // the server routes for the pack apply too.
    // Blind Spot (punto ciego): the same reading as blindSpotIncluded(), which
    // requireBlindSpot() and account_has_blind_spot() share.
    hasBlindSpot: (state) =>
      blindSpotIncluded({ plan_id: state.planId, blind_spot_addon: state.blindSpotAddon, status: state.subscriptionStatus, comped: state.comped }),
    isBlindSpotOnly: (state) => state.product === 'blind_spot',
    hasStaffSection: (state) => staffSectionIncluded({ plan_id: state.planId, status: state.subscriptionStatus, comped: state.comped }),
    // Only meaningful while still trialing -- null once on a real plan (no
    // trial_ends_at) or once it has ended (the grace week is trialEnded), so
    // the banner can just check `!== null`.
    trialDaysLeft: (state) => {
      if (state.subscriptionStatus !== 'trialing' || !state.trialEndsAt) return null
      const ms = new Date(state.trialEndsAt).getTime() - Date.now()
      if (ms <= 0) return null
      return Math.ceil(ms / 86400000)
    },
    // The trial ended with no card and the account is in its grace week:
    // still 'trialing', everything working, until trialGraceEndsAt.
    trialEnded: (state) =>
      trialPhase({ status: state.subscriptionStatus, trial_ends_at: state.trialEndsAt, comped: state.comped, has_stripe_subscription: state.hasStripeSubscription }) === 'grace',
    // When the grace week ends and the account turns read-only; null outside it.
    graceEndsAt(): Date | null {
      return this.trialEnded && this.trialEndsAt ? trialGraceEndsAt(this.trialEndsAt) : null
    },
    graceDaysLeft(): number | null {
      return this.graceEndsAt ? daysUntil(this.graceEndsAt) : null
    },
    // 'locked' (an ended trial past its grace week) or 'canceled': every
    // screen reads, nothing changes (20261120184541_trial_grace_then_read_only).
    isReadOnly: (state) => isReadOnlyAccount(state.subscriptionStatus, state.comped),
    // A free trial, or a trial that ended without paying: no exports, no API,
    // no AI assistants (dataExportBlocked; the server refuses the same).
    exportsBlocked: (state) =>
      dataExportBlocked({ status: state.subscriptionStatus, comped: state.comped, has_stripe_subscription: state.hasStripeSubscription }),
    // Still trialing AND nothing will be charged when it ends. An owner who
    // added a card mid-trial is also 'trialing' -- the trial carries over into
    // Stripe -- but asking them to "upgrade now" is asking for what they have
    // already done.
    trialAwaitingCard(): boolean {
      return this.trialDaysLeft !== null && !this.comped && !this.hasStripeSubscription
    },
  },
  actions: {
    /** After its settings page saves one: the menus and screens follow without a reload. */
    setCollaborators(account: CollaboratorColumns) {
      this.collaborators = collaboratorSettings(account)
    },
    load(): Promise<void> {
      const pending = inFlightLoads.get(this)
      if (pending) return pending
      const run = this.loadBootstrap().finally(() => {
        if (inFlightLoads.get(this) !== run) return
        inFlightLoads.delete(this)
        // A bootstrap that threw left this true, and layouts/default.vue then
        // never asked again.
        this.loading = false
      })
      inFlightLoads.set(this, run)
      return run
    },
    // Called through load(), which shares one run between callers.
    async loadBootstrap() {
      this.loading = true
      const supabase = useSupabaseClient()
      const user = useSupabaseUser()
      // Before the first await: on the server, useCookie needs the request
      // context, which an await drops.
      const clinicCookie = useCookie<string | null>(CURRENT_CLINIC_STORAGE_KEY, CLINIC_COOKIE_OPTIONS)
      // Same for these: their preference is per-request state (useState),
      // which is out of reach once the await below has run. Reading the
      // currency's region after it took every server-rendered page down.
      const theme = useTheme()
      const lang = useLang()
      const moneyRegion = useMoneyRegion()

      if (!user.value) {
        this.teamMember = null
        this.loaded = true
        this.loading = false
        return
      }

      // One round-trip, not two. This used to fetch team_members, and only
      // once that resolved (it carries the account_id everything else keys
      // off) fetch account/clinics/permissions/subscription. Because
      // middleware/account.global.ts blocks navigation on this, that second
      // hop delayed *everything* -- page queries, sidebar badges, the
      // Billing tab all sat idle until it finished, then started at once.
      // get_my_bootstrap resolves the team member from auth.uid() server-side
      // and returns all five together.
      const { boot, failed } = await readBootstrap(() => supabase.rpc('get_my_bootstrap'))
      // Whatever was loaded before stays; the middleware shows the error page
      // when there was nothing.
      this.loadFailed = failed
      if (failed) return
      const bootstrap = (boot ?? {}) as unknown as {
        two_factor?: 'ok' | 'verify' | 'enroll'
        team_member: TeamMember | null
        account: { name: string; slug: string; whatsapp_confirmation_template_name: string | null; whatsapp_recall_template_name: string | null; scheduling_policy_fee_cents: number | null; default_phone_country: string | null; region?: string | null; require_two_factor?: boolean; product?: AccountProduct; clinic_types?: string[] | null; hidden_modules?: string[] | null } & CollaboratorColumns | null
        clinics: Clinic[]
        permissions: Record<string, PermissionValue>
        subscription: { status: string; trial_ends_at: string | null; growth_addon?: boolean; receptionist_addon?: boolean; blind_spot_addon?: boolean; plan_id?: string | null; comped?: boolean; has_stripe_subscription?: boolean } | null
      }
      // Before the team member: under a pending second factor the database
      // hides it, and "no team member" would otherwise read as "send them to
      // onboarding" (middleware/account.global.ts).
      this.twoFactorGate = bootstrap.two_factor ?? 'ok'
      if (this.twoFactorGate !== 'ok') {
        this.teamMember = null
        this.loaded = false
        this.loading = false
        return
      }

      const teamMember = bootstrap.team_member

      if (!teamMember) {
        this.teamMember = null
        this.loaded = true
        this.loading = false
        return
      }

      this.teamMember = teamMember
      // The client plugin already applied whatever was cached in
      // localStorage before this resolved -- this reconciles it with the
      // user's real saved preference (e.g. first login on a new device).
      theme.setPreference(teamMember.theme_preference as 'light' | 'dark' | 'system')
      lang.setPreference(teamMember.language_preference as UiLanguage)

      const account = bootstrap.account
      const clinics = bootstrap.clinics
      const permissions = bootstrap.permissions
      const subscription = bootstrap.subscription

      this.accountName = account?.name ?? ''
      this.accountSlug = account?.slug ?? ''
      this.whatsappConfirmationTemplateName = account?.whatsapp_confirmation_template_name ?? ''
      this.whatsappRecallTemplateName = account?.whatsapp_recall_template_name ?? ''
      this.schedulingPolicyFeeCents = account?.scheduling_policy_fee_cents ?? null
      this.defaultPhoneCountry = account?.default_phone_country || 'ES'
      this.region = accountRegion(account?.region)
      moneyRegion.value = this.region
      this.requireTwoFactor = account?.require_two_factor ?? false
      // By name, so the menu and the default clinic are the same on every
      // load -- the bootstrap returns them in no particular order.
      this.clinics = ((clinics as Clinic[]) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, 'es'))
      this.permissions = (permissions as Record<string, PermissionValue>) ?? {}
      this.subscriptionStatus = subscription?.status ?? null
      this.trialEndsAt = subscription?.trial_ends_at ?? null
      this.growthAddon = subscription?.growth_addon ?? false
      this.receptionistAddon = subscription?.receptionist_addon ?? false
      this.blindSpotAddon = subscription?.blind_spot_addon ?? false
      this.product = account?.product === 'blind_spot' ? 'blind_spot' : 'clinic'
      this.planId = subscription?.plan_id ?? null
      this.comped = subscription?.comped ?? false
      this.hasStripeSubscription = subscription?.has_stripe_subscription ?? false
      this.clinicTypes = account?.clinic_types ?? null
      this.hiddenModules = account?.hidden_modules ?? []
      this.collaborators = collaboratorSettings(account)
      if (!this.currentClinicId && this.clinics.length > 0) {
        const stored = clinicCookie.value || (import.meta.server ? null : localStorage.getItem(CURRENT_CLINIC_STORAGE_KEY))
        this.currentClinicId = (stored && this.clinics.some((c) => c.id === stored)) ? stored : this.clinics[0].id
      }

      this.loaded = true
      this.loading = false
    },
    // The only place currentClinicId should be written to after initial
    // load -- routes through here (not a direct state.currentClinicId =
    // assignment) so the switcher's choice also persists across reloads.
    setCurrentClinic(id: string) {
      this.currentClinicId = id
      useCookie<string | null>(CURRENT_CLINIC_STORAGE_KEY, CLINIC_COOKIE_OPTIONS).value = id
      if (!import.meta.server) localStorage.setItem(CURRENT_CLINIC_STORAGE_KEY, id)
    },
    reset() {
      inFlightLoads.delete(this)
      this.teamMember = null
      this.accountName = ''
      this.accountSlug = ''
      this.whatsappConfirmationTemplateName = ''
      this.whatsappRecallTemplateName = ''
      this.schedulingPolicyFeeCents = null
      this.region = 'eu'
      // Only within a request (or in the browser): a reset after an await on
      // the server has no state to clear, and useState would throw there.
      if (tryUseNuxtApp()) useMoneyRegion().value = 'eu'
      this.requireTwoFactor = false
      this.twoFactorGate = null
      this.clinics = []
      this.currentClinicId = null
      this.permissions = {}
      this.subscriptionStatus = null
      this.trialEndsAt = null
      this.growthAddon = false
      this.receptionistAddon = false
      this.blindSpotAddon = false
      this.product = 'clinic'
      this.planId = null
      this.comped = false
      this.hasStripeSubscription = false
      this.clinicTypes = null
      this.hiddenModules = []
      this.collaborators = { ...NO_COLLABORATORS }
      this.loaded = false
      this.loading = false
    },
  },
})
