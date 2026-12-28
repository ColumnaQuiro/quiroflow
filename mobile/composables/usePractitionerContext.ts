import { collaboratorSettings, type CollaboratorColumns, type CollaboratorSettings } from '../../utils/collaboratorSettings'
import { dataExportBlocked, isReadOnlyAccount, trialGraceEndsAt, trialPhase } from '../../utils/billing'
import { blindSpotIncluded } from '../../utils/blindSpotPlan'

// The web app resolves account/clinic context from stores/account.ts, a
// Pinia store -- but mobile's nuxt.config.ts deliberately doesn't register
// @pinia/nuxt (keeping this bundle a plain small Nuxt project, not a layer
// of the 57-page staff app), so that store can't be used here. This is the
// same minimal query, done directly, for the handful of practitioner pages
// (My Day, Calendar, Patients, Profile) that need account_id/clinic_id.
//
// Module-level state (like useIdentity.ts) so switching tabs doesn't
// re-query, but reactive to the signed-in user (like useIdentity.ts) so a
// sign-out/sign-in within the same app session doesn't leave stale data
// from the previous account.
export interface PractitionerContext {
  teamMemberId: string
  /** Sees patients: what «Mi mes» is offered on. */
  isPractitioner: boolean
  accountId: string
  /** The account's name (accounts.name): how the list of kept logins names it. */
  accountName: string
  isOwner: boolean
  fullName: string
  clinicId: string | null
  /** The clinic's time zone (clinics.timezone): what "today" means on My Day. */
  timeZone: string
  photoStoragePath: string | null
  /** The role's permissions, as get_my_bootstrap returns them to the web. */
  permissions: Record<string, unknown>
  /**
   * Whether the account has the AI receptionist: the Inbox's banner, drafts
   * and chips ask this, as the web's useGrowthTier does.
   */
  hasReceptionist: boolean
  /**
   * Whether the account has Growth: the web store's hasGrowthAddon, which
   * report pages ask before showing a Growth figure.
   */
  hasGrowth: boolean
  /**
   * Whether the plan includes Personal (staffSectionIncluded): the web
   * store's hasStaffSection. Solo owners get the gate instead.
   */
  hasStaffSection: boolean
  /**
   * Whether the account has Blind Spot (blindSpotIncluded, utils/blindSpotPlan.ts):
   * the web store's hasBlindSpot, which shows the patient's Punto ciego tab
   * and lets a test be taken. The database asks the same question.
   */
  hasBlindSpot: boolean
  /** accounts.clinic_types and hidden_modules, through get_my_bootstrap: what useClinicType() reads. */
  clinicTypes: string[] | null
  hiddenModules: string[]
  /** Practitioners paid a commission (accounts.collaborators_*). */
  collaborators: CollaboratorSettings
  /**
   * The account has not paid (an ended trial past its grace week, or a
   * cancelled plan): every screen reads, and the database refuses any change
   * (20261120184541_trial_grace_then_read_only.sql). The layout says so.
   */
  readOnly: boolean
  /** On a free trial, or ended without ever paying: no data exports (dataExportBlocked, as the web's store). */
  exportsBlocked: boolean
  /** The trial ended with no card: the day the account turns read-only. Null otherwise. */
  graceEndsAt: string | null
}

type BootstrapSubscription = { plan_id?: string | null; growth_addon?: boolean | null; blind_spot_addon?: boolean | null; receptionist_addon?: boolean | null; status?: string | null; comped?: boolean | null; trial_ends_at?: string | null; has_stripe_subscription?: boolean | null }

// The server's rule (server/utils/requireGrowth.ts, hasReceptionist), which
// the web's account store repeats and this repeats again, since neither is
// importable here: comped, trialing (on the trial's allowance until it buys
// it), or the add-on, Growth or a plan that includes it while not locked or
// cancelled.
function receptionistFrom(subscription: BootstrapSubscription | null | undefined): boolean {
  if (!subscription) return false
  if (subscription.comped) return true
  if (subscription.status === 'locked' || subscription.status === 'canceled') return false
  if (subscription.status === 'trialing') return true
  return !!(subscription.growth_addon || planIncludesGrowth(subscription.plan_id) || subscription.receptionist_addon)
}
// stores/account.ts's hasGrowthAddon (server/utils/requireGrowth.ts's rule):
// comped, trialing, or the add-on or a plan that includes it while not
// locked or cancelled. Unlike the receptionist, the trial gives it.
function growthFrom(subscription: BootstrapSubscription | null | undefined): boolean {
  if (!subscription) return false
  if (subscription.comped || subscription.status === 'trialing') return true
  if (subscription.status === 'locked' || subscription.status === 'canceled') return false
  return !!(subscription.growth_addon || planIncludesGrowth(subscription.plan_id))
}

const context = ref<PractitionerContext | null>(null)
const loading = ref(true)
/**
 * The last load failed (no connection, a refused read): not the same as "this
 * account has no team record". The layout says so, and the load is tried
 * again shortly, on reconnecting and on returning to the app. It used to be
 * marked done for good, so one failed cold start left My Day saying "no
 * visits today" and the calendar empty until the person signed out.
 */
const loadFailed = ref(false)
/** Every open clinic of the account, by name -- the switcher's list. */
const clinics = ref<{ id: string; name: string; timezone: string | null }[]>([])
// The clinic chosen on this device, as the web keeps it (stores/account.ts):
// a practitioner at a second location saw only the alphabetically first one.
const CLINIC_KEY = 'quiroflow_current_clinic'
// The user AND their assurance level (twoFactorSessionKey): a load made while
// the authenticator code was still owed read nothing, and is made again once
// the code is in instead of being kept for that user.
let loadedForKey: string | null = null
// Which load is the latest. The one started before the code was typed can
// answer after the one started once it was, and its empty answer would then
// win: an older load stops at its first await instead.
let loadSeq = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
// The web's account store asks the same two things (isReadOnly, trialEnded),
// from the same shared rules in utils/billing.ts.
function billingStateFrom(subscription: BootstrapSubscription | null | undefined): { readOnly: boolean; exportsBlocked: boolean; graceEndsAt: string | null } {
  const comped = !!subscription?.comped
  const phase = trialPhase({
    status: subscription?.status ?? null,
    trial_ends_at: subscription?.trial_ends_at ?? null,
    comped,
    has_stripe_subscription: !!subscription?.has_stripe_subscription,
  })
  return {
    readOnly: isReadOnlyAccount(subscription?.status ?? null, comped),
    exportsBlocked: dataExportBlocked(subscription),
    graceEndsAt: phase === 'grace' && subscription?.trial_ends_at ? trialGraceEndsAt(subscription.trial_ends_at).toISOString() : null,
  }
}

let retryHooked = false

export function usePractitionerContext() {
  const supabase = useSupabaseClient()
  const user = useSupabaseUser()

  function fail() {
    loading.value = false
    loadFailed.value = true
    // Not marked as loaded, so the next attempt is not skipped.
    loadedForKey = null
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => retry(), 5000)
  }
  function retry() {
    const key = twoFactorSessionKey(user.value)
    const id = user.value?.sub
    if (!key || !id || loadedForKey === key || !loadFailed.value) return
    loadedForKey = key
    load(id)
  }

  async function load(userId: string) {
    const seq = ++loadSeq
    loading.value = true
    const { data: teamMember, error: memberError } = await supabase
      .from('team_members')
      .select('id, account_id, is_owner, is_practitioner, full_name, photo_storage_path')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .maybeSingle()
    if (seq !== loadSeq) return
    if (memberError) return fail()
    if (!teamMember) {
      context.value = null
      loadFailed.value = false
      loading.value = false
      return
    }
    const [{ data: clinicRows, error: clinicsError }, { data: boot, error: bootError }, { data: links }] = await Promise.all([
      supabase.from('clinics').select('id, name, timezone').eq('account_id', teamMember.account_id).is('archived_at', null).order('name'),
      // The same source the web's store reads permissions from, so the app
      // hides what the role cannot do instead of offering it and failing.
      supabase.rpc('get_my_bootstrap' as never),
      supabase.from('team_member_clinics').select('clinic_id').eq('team_member_id', teamMember.id),
    ])
    if (seq !== loadSeq) return
    // Without the role's permissions every restriction would read as absent
    // (an 'own'-diary role would be offered colleagues' free times), so a
    // failed read is a failed load, not an empty one.
    if (clinicsError || bootError) return fail()
    loadFailed.value = false
    // The account's currency, for every amount the app writes (utils/money.ts).
    useMoneyRegion().value = accountRegion((boot as { account?: { region?: string | null } | null } | null)?.account?.region)
    clinics.value = ((clinicRows as typeof clinics.value | null) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, 'es'))
    let stored: string | null = null
    try {
      stored = localStorage.getItem(CLINIC_KEY)
    } catch {
      stored = null
    }
    // Never chosen here: the first clinic this person works at, then the
    // first by name.
    const mine = new Set(((links as { clinic_id: string }[] | null) ?? []).map((l) => l.clinic_id))
    const chosen = clinics.value.find((c) => c.id === stored) ?? clinics.value.find((c) => mine.has(c.id)) ?? clinics.value[0] ?? null
    context.value = {
      teamMemberId: teamMember.id,
      isPractitioner: teamMember.is_practitioner,
      accountId: teamMember.account_id,
      accountName: (boot as { account?: { name?: string | null } | null } | null)?.account?.name ?? '',
      isOwner: teamMember.is_owner,
      fullName: teamMember.full_name,
      clinicId: chosen?.id ?? null,
      timeZone: chosen?.timezone || DEFAULT_CLINIC_TIMEZONE,
      photoStoragePath: teamMember.photo_storage_path,
      permissions: ((boot as { permissions?: Record<string, unknown> } | null)?.permissions ?? {}) as Record<string, unknown>,
      hasReceptionist: receptionistFrom((boot as { subscription?: BootstrapSubscription | null } | null)?.subscription),
      hasGrowth: growthFrom((boot as { subscription?: BootstrapSubscription | null } | null)?.subscription),
      hasStaffSection: staffSectionIncluded((boot as { subscription?: BootstrapSubscription | null } | null)?.subscription ?? null),
      hasBlindSpot: blindSpotIncluded((boot as { subscription?: BootstrapSubscription | null } | null)?.subscription ?? null),
      clinicTypes: (boot as { account?: { clinic_types?: string[] | null } | null } | null)?.account?.clinic_types ?? null,
      hiddenModules: (boot as { account?: { hidden_modules?: string[] | null } | null } | null)?.account?.hidden_modules ?? [],
      collaborators: collaboratorSettings((boot as { account?: CollaboratorColumns | null } | null)?.account),
      ...billingStateFrom((boot as { subscription?: BootstrapSubscription | null } | null)?.subscription),
    }
    loading.value = false
  }

  if (import.meta.client && !retryHooked) {
    retryHooked = true
    window.addEventListener('online', () => retry())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') retry()
    })
  }

  watch(
    user,
    (u) => {
      if (!u) {
        context.value = null
        loadedForKey = null
        loadSeq++
        loadFailed.value = false
        clearTimeout(retryTimer)
        loading.value = false
        return
      }
      const key = twoFactorSessionKey(u)
      if (!key || loadedForKey === key) return
      loadedForKey = key
      load(u.sub)
    },
    { immediate: true },
  )

  // Mirrors composables/usePermission.ts on the web: an owner can do
  // everything and is never restricted.
  function can(key: string): boolean {
    return !!context.value && (context.value.isOwner || context.value.permissions[key] === true)
  }
  function restricted(key: string): boolean {
    return !!context.value && !context.value.isOwner && context.value.permissions[key] === true
  }

  // calendar_scope 'own': RLS returns this person only the appointments in
  // their own diary. Anything counted or searched across appointments --
  // free slots, "nothing booked", which visit of a care plan this is --
  // silently leaves out every colleague's. One rule, read by every screen
  // that has to say so or work around it.
  const ownDiaryOnly = computed(() => !!context.value && !context.value.isOwner && context.value.permissions.calendar_scope === 'own')

  /** Switches the clinic every screen works in, and remembers it here. */
  function setClinic(id: string) {
    const c = clinics.value.find((x) => x.id === id)
    if (!c || !context.value) return
    try {
      localStorage.setItem(CLINIC_KEY, id)
    } catch {
      // Not remembered; still switched for this run.
    }
    context.value = { ...context.value, clinicId: c.id, timeZone: c.timezone || DEFAULT_CLINIC_TIMEZONE }
  }

  return { context, loading, loadFailed, retry: () => retry(), can, restricted, ownDiaryOnly, clinics, setClinic }
}
