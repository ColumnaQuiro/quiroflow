import type { TwoFactorGate } from './useTwoFactor'

export interface IdentityPatient {
  id: string
  first_name: string
  last_name: string | null
}
export interface IdentityTeamMember {
  id: string
  account_id: string
}

// Resolves which of the two disjoint account models (patient vs. staff
// team_member) the signed-in auth user belongs to -- nothing in the schema
// prevents a user being both (e.g. a practitioner who is also a patient of
// their own clinic), so callers should handle patient/teamMember both being
// set, not assume exactly one. Replaces the ad-hoc per-page `patients`
// re-query middleware/portal.global.ts and pages/portal/index.vue each do
// today with a single shared source of truth, usable from both the web
// portal and the mobile app.
export function useIdentity() {
  const supabase = useSupabaseClient()
  const user = useSupabaseUser()

  // The login's own patient record. `patient` below is whoever the family
  // switcher is showing (composables/useFamily.ts) -- this record unless they
  // chose somebody they manage -- and is what every patient screen reads.
  const me = ref<IdentityPatient | null>(null)
  const family = useFamily()
  const patient = computed<IdentityPatient | null>(() => {
    if (!me.value) return null
    const a = family.active.value
    return a ? { id: a.patientId, first_name: a.firstName, last_name: a.lastName } : me.value
  })
  const teamMember = ref<IdentityTeamMember | null>(null)
  // Not 'ok' while this login still owes an authenticator code -- see
  // useTwoFactor. Callers show the code prompt (or the set-up) instead of
  // treating the person as unlinked.
  const twoFactor = ref<TwoFactorGate>('ok')
  const loading = ref(true)
  // Why claim_patient_profile() did not link this login, when it did not:
  // 'shared' when several records at the clinic have its email (the clinic
  // has to say which), 'minor' when the only record with it is under 18 by
  // its date of birth (a child's, or an adult's with the year mistyped),
  // 'unmatched' when none does. The screen for an unlinked account says
  // which, and with what email, instead of a bare "not linked" the front
  // desk hears as "account not created".
  const claimError = ref<'shared' | 'minor' | 'unmatched' | null>(null)
  const { gate } = useTwoFactor()

  async function queryIdentity(userId: string) {
    const [{ data: p }, { data: tm }] = await Promise.all([
      supabase.from('patients').select('id, first_name, last_name').eq('user_id', userId).maybeSingle(),
      supabase.from('team_members').select('id, account_id').eq('user_id', userId).maybeSingle(),
    ])
    return { p, tm }
  }

  async function load() {
    if (!user.value) {
      me.value = null
      teamMember.value = null
      loading.value = false
      return
    }
    loading.value = true
    claimError.value = null
    // Before any read. Until the code is in, the database hides this
    // person's patients AND team_members rows, and "neither" is what sends
    // the claim_patient_profile() call below looking for a patients row to
    // link to them -- a staff member must never be claimed as a patient
    // because their second factor was pending.
    twoFactor.value = await gate()
    if (twoFactor.value !== 'ok') {
      me.value = null
      teamMember.value = null
      loading.value = false
      return
    }
    // Right after a sign-in transition, the reactive `user` can update a tick
    // before the client's internal session (and thus the auth header on
    // subsequent requests) has fully settled -- querying immediately can
    // race and come back empty even though the account is genuinely linked.
    // Awaiting the session first closes most of that window, but it isn't
    // airtight (observed live: still raced occasionally on some transitions).
    // Rather than chase the exact internal timing further, retry once after
    // a short beat if the first pass comes back completely empty -- a
    // genuinely unlinked account still resolves correctly, just one round
    // trip slower.
    await supabase.auth.getSession()
    let { p, tm } = await queryIdentity(user.value.sub)
    if (!p && !tm) {
      await new Promise((resolve) => setTimeout(resolve, 400))
      ;({ p, tm } = await queryIdentity(user.value.sub))
    }
    // A freshly signed-up patient's auth user has no patients row yet --
    // claim_patient_profile() links it by matching email against an
    // existing patients row with user_id IS NULL. The web portal has its
    // own copy of this call in middleware/portal.global.ts; mobile has no
    // equivalent middleware, so it belongs here instead, where both
    // platforms' one shared identity resolution passes through.
    //
    // Mobile scopes the match to one clinic via the slug entered in
    // mobile/pages/join.vue (see mobile/middleware/clinic-code.global.ts) --
    // without it, the same patient email at two different clinics would
    // resolve ambiguously. Web has no such gate, so this is always
    // undefined there and the RPC falls back to its unscoped match.
    if (!p && !tm) {
      const accountSlug = import.meta.client ? (localStorage.getItem('clinic_slug') ?? undefined) : undefined
      const { error } = await supabase.rpc('claim_patient_profile', { p_account_slug: accountSlug })
      if (!error) ({ p, tm } = await queryIdentity(user.value.sub))
      const kind = error ? claimErrorKind(error.message) : null
      claimError.value = kind === 'several-clinics' ? 'shared' : kind
    }
    if (p) await family.load()
    me.value = p
    teamMember.value = tm
    loading.value = false
  }

  watch(user, load, { immediate: true })

  return { patient, me, teamMember, twoFactor, loading, claimError, actingForOther: family.actingForOther, canSeeClinical: family.canSeeClinical, reload: load }
}
