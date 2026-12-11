<script setup lang="ts">
import { hasBusinessHoursConfigured, type BusinessHours } from '~/utils/businessHours'
// Settings -> Team: everyone who signs in, and who of them sees patients.
// Each person opens onto their own page (/settings/team/<id>) where
// everything about them is edited. The old Settings -> Practitioners page is
// the "Nombres importados sin vincular" section here: it never managed
// practitioners, only linked names on imported appointments to real people.
//
// «Lujo y simplicidad» (canvas Ajustes 4, 11 Dec 2026): hairline rows with
// what each person is in one plain line, a missing second factor as an amber
// dot rather than a tag, and the invites and «Exigir 2FA» as rows too.

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { formatShortDate } = useDates()
const { showToast } = useToast()

interface MemberRow {
  id: string
  full_name: string
  color: string
  role_id: string | null
  photo_storage_path: string | null
  online_booking_enabled: boolean
  is_practitioner: boolean
  is_owner: boolean
  business_hours: unknown
  deleted_at: string | null
}
interface InviteRow {
  id: string
  email: string | null
  full_name: string | null
  role_id: string | null
  token: string
  is_practitioner: boolean | null
  link_practitioner_name: string | null
  created_at: string
  last_sent_at: string | null
}

const members = ref<MemberRow[]>([])
const clinicLinks = ref<Record<string, string[]>>({})
// Who has a week set for some clinic (team_member_clinics.business_hours).
const hoursPerClinic = ref<Set<string>>(new Set())
const invites = ref<InviteRow[]>([])
const roles = ref<{ id: string; name: string }[]>([])
const twoFactorEnrolled = ref<Set<string>>(new Set())
const requireTwoFactor = ref(false)
const myTwoFactorVerified = ref(false)
const seatAllowance = ref<number | null>(null)
const loading = ref(true)

const active = computed(() => members.value.filter((m) => !m.deleted_at))
const deactivated = computed(() => members.value.filter((m) => m.deleted_at))
const practitionersInUse = computed(() => active.value.filter((m) => m.is_practitioner).length)
const seatsLeft = computed(() => (seatAllowance.value === null ? null : Math.max(0, seatAllowance.value - practitionersInUse.value)))

async function load() {
  if (!store.accountId) await store.load()
  const accountId = store.accountId!
  const [m, links, inv, r, tf, acc, aal, seats] = await Promise.all([
    supabase.from('team_members').select('id, full_name, color, role_id, photo_storage_path, online_booking_enabled, is_practitioner, is_owner, business_hours, deleted_at').eq('account_id', accountId).order('full_name'),
    supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours'),
    supabase.from('account_invites').select('id, email, full_name, role_id, token, is_practitioner, link_practitioner_name, created_at, last_sent_at').is('accepted_at', null).order('created_at', { ascending: false }),
    supabase.from('account_roles').select('id, name').order('is_system', { ascending: false }).order('name'),
    supabase.rpc('team_two_factor_status', { p_account_id: accountId }),
    supabase.from('accounts').select('require_two_factor').eq('id', accountId).maybeSingle(),
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.rpc('practitioner_seat_allowance', { target_account_id: accountId }),
  ])
  if (m.error) showToast(m.error.message, 'error')
  members.value = (m.data ?? []) as MemberRow[]
  const byMember: Record<string, string[]> = {}
  for (const l of links.data ?? []) (byMember[l.team_member_id] ??= []).push(l.clinic_id)
  clinicLinks.value = byMember
  hoursPerClinic.value = new Set((links.data ?? []).filter((l) => hasBusinessHoursConfigured(l.business_hours as BusinessHours | null)).map((l) => l.team_member_id))
  invites.value = (inv.data ?? []) as InviteRow[]
  roles.value = r.data ?? []
  twoFactorEnrolled.value = new Set(((tf.data ?? []) as { team_member_id: string; enrolled: boolean }[]).filter((x) => x.enrolled).map((x) => x.team_member_id))
  requireTwoFactor.value = !!acc.data?.require_two_factor
  myTwoFactorVerified.value = aal.data?.currentLevel === 'aal2'
  seatAllowance.value = typeof seats.data === 'number' ? seats.data : null
  loading.value = false
  loadImportedNames()
}
onMounted(load)

// --- Labels -------------------------------------------------------------------------
function roleName(id: string | null) {
  const name = roles.value.find((r) => r.id === id)?.name
  if (!name) return t('No role', 'Sin rol')
  return name === 'Owner' ? t('Owner', 'Propietario') : name === 'Practitioner' ? t('Practitioner', 'Profesional') : name === 'Front Desk' ? t('Front Desk', 'Recepción') : name
}
function roleIsOwner(id: string | null) {
  return roles.value.find((r) => r.id === id)?.name === 'Owner'
}
function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '·'
}
function clinicsText(id: string) {
  const ids = clinicLinks.value[id] ?? []
  const names = store.clinics.filter((c) => ids.includes(c.id)).map((c) => c.name)
  if (names.length === 0) return t('No clinic', 'Sin sede')
  return names.length === 1 ? names[0] : t(`${names.length} clinics`, `${names.length} sedes`)
}
function hasOwnHours(m: MemberRow) {
  return Object.values((m.business_hours as Record<string, unknown[]>) ?? {}).some((w) => Array.isArray(w) && w.length > 0)
}

// --- Filters ------------------------------------------------------------------------
const search = ref('')
const filter = ref<'all' | 'practitioners' | 'no2fa'>('all')
const visible = computed(() => {
  const q = search.value.trim().toLowerCase()
  return active.value.filter((m) => {
    if (q && !m.full_name.toLowerCase().includes(q)) return false
    if (filter.value === 'practitioners') return m.is_practitioner
    if (filter.value === 'no2fa') return !twoFactorEnrolled.value.has(m.id)
    return true
  })
})
const membersWithoutTwoFactor = computed(() => active.value.filter((m) => !twoFactorEnrolled.value.has(m.id)))

// --- Reactivate ---------------------------------------------------------------------
async function reactivate(m: MemberRow) {
  try {
    await useStaffFetch(`/api/team-members/${m.id}/reactivate`, { method: 'POST' })
    showToast(t(`${m.full_name} is back.`, `${m.full_name} vuelve a estar activo.`))
    await load()
  } catch (e: any) {
    // The seat cap (402) explains itself.
    showToast(e?.data?.statusMessage ?? e?.message ?? String(e), 'error', 8000)
  }
}

// --- Invites --------------------------------------------------------------------------
const inviteOpen = ref(false)
const invitePrefill = ref<{ name?: string; link?: string }>({})
function openInvite(prefill: { name?: string; link?: string } = {}) {
  invitePrefill.value = prefill
  inviteOpen.value = true
}
function inviteLink(i: InviteRow) {
  return `${window.location.origin}/join?token=${i.token}`
}
async function copyInvite(i: InviteRow) {
  try {
    await navigator.clipboard.writeText(inviteLink(i))
    showToast(t('Link copied', 'Enlace copiado'))
  } catch {
    showToast(t('Could not copy the link.', 'No se pudo copiar el enlace.'), 'error')
  }
}
const resending = ref<string | null>(null)
async function resend(i: InviteRow) {
  resending.value = i.id
  try {
    await useStaffFetch('/api/invites/send', { method: 'POST', body: { inviteId: i.id } })
    showToast(t(`Sent again to ${i.email}.`, `Enviada de nuevo a ${i.email}.`))
    await load()
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? t('Could not send the email.', 'No se pudo enviar el email.'), 'error', 8000)
  } finally {
    resending.value = null
  }
}
const revokeFor = ref<InviteRow | null>(null)
async function revoke() {
  const i = revokeFor.value
  if (!i) return
  const { error } = await supabase.from('account_invites').delete().eq('id', i.id)
  revokeFor.value = null
  if (error) {
    showToast(error.message, 'error')
    return
  }
  showToast(t('Invite revoked.', 'Invitación revocada.'))
  await load()
}
function inviteTitle(i: InviteRow) {
  return i.email ?? i.full_name ?? t('Link only', 'Solo enlace')
}
function inviteMeta(i: InviteRow) {
  const parts: string[] = []
  if (i.email && i.full_name) parts.push(i.full_name)
  parts.push(roleName(i.role_id))
  if (i.is_practitioner === true) parts.push(t('will see patients', 'atenderá pacientes'))
  else if (i.is_practitioner === false) parts.push(t('will not see patients', 'no atenderá pacientes'))
  if (i.link_practitioner_name) parts.push(t(`gets the imported appointments of "${i.link_practitioner_name}"`, `recibirá las citas importadas de «${i.link_practitioner_name}»`))
  parts.push(i.last_sent_at ? t(`sent ${formatShortDate(i.last_sent_at)}`, `enviada el ${formatShortDate(i.last_sent_at)}`) : t(`created ${formatShortDate(i.created_at)}`, `creada el ${formatShortDate(i.created_at)}`))
  return parts.join(' · ')
}

// --- Imported names (formerly Settings -> Practitioners) ----------------------------
// Appointments imported from PracticeHub carry the practitioner only as text
// (practitioner_name). They are linked to a real person here, or that person
// is invited and the appointments become theirs when they accept.
const importedNames = ref<{ name: string; count: number }[]>([])
const linkTarget = ref<Record<string, string>>({})
async function loadImportedNames() {
  const counts: Record<string, number> = {}
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('appointments')
      .select('practitioner_name')
      .is('practitioner_id', null)
      .not('practitioner_name', 'is', null)
      .is('deleted_at', null)
      // A fixed order: pages of an unordered read can repeat or skip rows.
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) {
      showToast(error.message, 'error')
      return
    }
    for (const a of data ?? []) counts[a.practitioner_name!] = (counts[a.practitioner_name!] ?? 0) + 1
    if (!data || data.length < PAGE) break
  }
  importedNames.value = Object.entries(counts).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
}
// A name already promised to someone by a pending invite. Accepting it only
// takes appointments nobody is linked to yet, so linking the name to anyone
// meanwhile leaves the invitee with nothing -- and while they have not joined,
// the only person "Link to…" offers is usually the owner. That is how one
// clinic handed a colleague's 2,865 appointments to its owner three minutes
// after inviting her. So the row says it is spoken for instead of offering it.
function pendingInviteFor(name: string) {
  return invites.value.find((i) => i.link_practitioner_name === name) ?? null
}
const linkFor = ref<{ name: string; count: number; memberId: string } | null>(null)
function askLink(n: { name: string; count: number }) {
  const memberId = linkTarget.value[n.name]
  if (!memberId) return
  linkFor.value = { ...n, memberId }
}
const linking = ref(false)
const linkedSoFar = ref(0)
// In batches, not one UPDATE. Every appointment row fires its own triggers --
// the audit trail, webhooks, the patient's practitioner, class places -- and a
// signed-in user's statement is cut off at 8 s. One statement for a
// practitioner with years of history (8,143 appointments at the clinic where
// this was found) never finished: "canceling statement due to statement
// timeout", and nothing was linked at all, since the whole statement rolled
// back. A batch commits on its own, so a stop part-way keeps what was done and
// pressing Link again carries on from there.
const LINK_BATCH = 200
async function link() {
  const l = linkFor.value
  if (!l || !store.accountId) return
  linking.value = true
  linkedSoFar.value = 0
  let failure = ''
  for (;;) {
    // Linked rows leave this filter, so the next read is always the next batch
    // without an offset.
    const { data: page, error: readError } = await supabase
      .from('appointments')
      .select('id')
      .eq('account_id', store.accountId)
      .eq('practitioner_name', l.name)
      .is('practitioner_id', null)
      .order('id')
      .limit(LINK_BATCH)
    if (readError) {
      failure = readError.message
      break
    }
    const ids = (page ?? []).map((a) => a.id)
    if (ids.length === 0) break
    const { data, error } = await supabase
      .from('appointments')
      .update({ practitioner_id: l.memberId })
      .in('id', ids)
      .is('practitioner_id', null)
      .select('id')
    if (error) {
      failure = error.message
      break
    }
    // An update RLS does not allow comes back empty rather than as an error.
    // Those rows would still match the read above, so stop rather than ask for
    // them forever.
    const moved = data?.length ?? 0
    linkedSoFar.value += moved
    if (moved < ids.length || ids.length < LINK_BATCH) break
  }
  const moved = linkedSoFar.value
  linking.value = false
  linkFor.value = null
  if (failure) {
    showToast(
      moved > 0
        ? t(`${moved} appointments linked, then: ${failure}. Link again to carry on.`, `${moved} citas vinculadas y después: ${failure}. Vuelve a vincular para continuar.`)
        : failure,
      'error',
      8000,
    )
    if (moved > 0) await loadImportedNames()
    return
  }
  if (moved === 0) {
    showToast(t('Nothing was linked — you may not have access to those appointments.', 'No se vinculó nada: puede que no tengas acceso a esas citas.'), 'error', 8000)
    return
  }
  showToast(t(`${moved} appointments linked.`, `${moved} citas vinculadas.`))
  await loadImportedNames()
}
function memberName(id: string) {
  return active.value.find((m) => m.id === id)?.full_name ?? ''
}

// --- Require two-factor ----------------------------------------------------------------
const savingRequirement = ref(false)
const requireConfirmOpen = ref(false)
function onRequireToggle() {
  if (!requireTwoFactor.value) requireConfirmOpen.value = true
  else setRequireTwoFactor(false)
}
async function setRequireTwoFactor(next: boolean) {
  requireConfirmOpen.value = false
  savingRequirement.value = true
  const { error } = await supabase.from('accounts').update({ require_two_factor: next }).eq('id', store.accountId!)
  savingRequirement.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  requireTwoFactor.value = next
  store.requireTwoFactor = next
  showToast(next ? t('Two-factor is now required.', 'La verificación en dos pasos ahora es obligatoria.') : t('Two-factor is now optional.', 'La verificación en dos pasos ahora es opcional.'))
}

// The old /settings/practitioners lands here with #importados.
onMounted(() => {
  if (window.location.hash === '#importados') nextTick(() => document.getElementById('importados')?.scrollIntoView())
})

const iconBtn = 'flex h-8 w-8 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11 touch:w-11'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Team', 'Equipo')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-10" data-cy="team-page" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-1.5">
            <div class="flex items-center gap-3">
              <h2 class="hidden flex-1 text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Team', 'Equipo') }}</h2>
              <UiBtn variant="primary" class="ml-auto" data-cy="team-invite" @click="openInvite()">
                {{ t('Invite', 'Invitar') }}
              </UiBtn>
            </div>
            <p class="text-[13.5px] text-ink-muted">{{ t('Who signs in to QuiroFlow, with which role, and who of them sees patients.', 'Quién entra en QuiroFlow, con qué rol, y quién atiende pacientes.') }}</p>
            <p v-if="seatAllowance !== null" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-500" data-cy="team-seats">
              <span>{{ t(`${practitionersInUse} of ${seatAllowance} practitioner seats`, `${practitionersInUse} de ${seatAllowance} plazas de profesional`) }}</span>
              <span role="progressbar" :aria-label="t('Seats used', 'Plazas usadas')" :aria-valuenow="practitionersInUse" aria-valuemin="0" :aria-valuemax="seatAllowance" class="h-1 w-24 overflow-hidden rounded-full bg-line-row">
                <span class="block h-full bg-ink-900" :style="{ width: `${Math.min(100, (practitionersInUse / Math.max(1, seatAllowance)) * 100)}%` }" />
              </span>
              <SettingsInfoTip :text="t('Staff who do not see patients take no seat.', 'El personal que no atiende pacientes no ocupa plaza.')" />
              <NuxtLink to="/subscription" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Add seats', 'Añadir plazas') }}</NuxtLink>
            </p>
          </header>

          <!-- Members -->
          <section aria-labelledby="h-members">
            <h2 id="h-members" class="sr-only">{{ t('Team', 'Equipo') }}</h2>
            <div class="flex flex-wrap items-center gap-3 pb-3">
              <label class="relative block w-full sm:w-60">
                <span class="sr-only">{{ t('Search the team', 'Buscar en el equipo') }}</span>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
                <input v-model="search" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" data-cy="team-search" :placeholder="t('Search by name', 'Buscar por nombre')" class="h-9 w-full rounded-ctl border border-line-control bg-surface pl-[34px] pr-3 text-[13px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11" />
              </label>
              <span role="radiogroup" :aria-label="t('Show', 'Mostrar')" class="inline-flex flex-wrap rounded-[9px] bg-chip-bg p-[3px]">
                <button
                  v-for="f in [
                    { key: 'all', label: t(`All ${active.length}`, `Todos ${active.length}`) },
                    { key: 'practitioners', label: t(`See patients ${practitionersInUse}`, `Atienden pacientes ${practitionersInUse}`) },
                    { key: 'no2fa', label: t(`Without two-factor ${membersWithoutTwoFactor.length}`, `Sin verificación en dos pasos ${membersWithoutTwoFactor.length}`) },
                  ]"
                  :key="f.key"
                  type="button"
                  role="radio"
                  :aria-checked="filter === f.key"
                  :data-cy="`team-filter-${f.key}`"
                  class="h-[30px] rounded-[7px] px-3 text-[13.5px] touch:h-11"
                  :class="filter === f.key ? 'bg-surface font-medium text-ink-900 shadow-card' : 'text-ink-500'"
                  @click="filter = f.key as 'all' | 'practitioners' | 'no2fa'"
                >
                  {{ f.label }}
                </button>
              </span>
            </div>
            <div v-if="loading" aria-hidden="true">
              <div v-for="i in 3" :key="i" class="flex h-[68px] items-center gap-4 border-t border-line-row">
                <UiSkeleton class="h-9 w-9 rounded-full" />
                <UiSkeleton class="h-3.5 w-56 rounded-ctlSm" />
              </div>
            </div>
            <NuxtLink
              v-for="(m, i) in visible"
              v-else
              :key="m.id"
              :to="`/settings/team/${m.id}`"
              data-cy="team-member-row"
              :data-member-id="m.id"
              class="flex min-h-[68px] items-center gap-4 border-t border-line-row py-3 hover:bg-surface-subtle"
              :class="i === visible.length - 1 ? 'border-b' : ''"
            >
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-medium text-white" :style="{ backgroundColor: m.color }" aria-hidden="true">{{ initials(m.full_name) }}</span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">{{ m.full_name }}<span v-if="m.id === store.teamMember?.id" class="text-ink-500"> ({{ t('you', 'tú') }})</span></span>
                <span class="text-[13px] text-ink-500">
                  <span v-if="m.is_owner" data-cy="team-row-owner">{{ t('Owner', 'Propietario') }}</span>
                  <template v-if="!(m.is_owner && roleIsOwner(m.role_id))"><template v-if="m.is_owner"> · </template><span data-cy="team-row-role">{{ roleName(m.role_id) }}</span></template>
                  · <span v-if="m.is_practitioner" data-cy="team-row-practitioner">{{ t('sees patients', 'atiende pacientes') }}</span><span v-else>{{ t('does not see patients', 'no atiende pacientes') }}</span>
                  <template v-if="m.is_practitioner">
                    · {{ m.online_booking_enabled ? t('online booking', 'reserva online') : t('not bookable online', 'no se reserva online') }}
                    <template v-if="hoursPerClinic.has(m.id)"> · <span data-cy="team-hours-per-clinic">{{ t('hours per clinic', 'horario por sede') }}</span></template>
                    <template v-else-if="hasOwnHours(m)"> · {{ t('own hours', 'horario propio') }}</template>
                  </template>
                  <template v-if="store.clinics.length > 1"> · {{ clinicsText(m.id) }}</template>
                </span>
              </span>
              <span v-if="!twoFactorEnrolled.has(m.id)" class="hidden shrink-0 items-center gap-[7px] text-[13px] text-ink-500 sm:inline-flex" data-cy="team-row-no-2fa">
                <span class="h-[7px] w-[7px] rounded-full bg-warning-accent" aria-hidden="true" />{{ t('No two-factor', 'Sin verificación en dos pasos') }}
              </span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </NuxtLink>
            <p v-if="!loading && visible.length === 0" class="border-y border-line-row py-5 text-[14px] text-ink-muted">{{ t('Nobody matches.', 'Nadie coincide.') }}</p>
          </section>

          <!-- Pending invites -->
          <section v-if="invites.length" aria-labelledby="h-invites" data-cy="team-invites">
            <h2 id="h-invites" class="flex items-center gap-1 pb-3 text-[16px] font-medium text-ink-900">
              {{ t('Pending invites', 'Invitaciones pendientes') }}
              <SettingsInfoTip :text="t('Whoever opens the link joins with that role. Invites do not expire: revoke the ones you no longer want.', 'Quien abra el enlace entra con ese rol. Las invitaciones no caducan: revoca las que ya no quieras.')" />
            </h2>
            <div v-for="(inv, n) in invites" :key="inv.id" class="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-row py-2.5" :class="n === invites.length - 1 ? 'border-b' : ''" data-cy="team-invite-row">
              <span class="flex min-w-[220px] flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">{{ inviteTitle(inv) }}</span>
                <span class="text-[13px] text-ink-500">{{ inviteMeta(inv) }}</span>
              </span>
              <button type="button" data-cy="team-invite-copy" :class="iconBtn" :aria-label="t('Copy link', 'Copiar enlace')" :title="t('Copy link', 'Copiar enlace')" @click="copyInvite(inv)">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" /><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" /></svg>
              </button>
              <button v-if="inv.email" type="button" data-cy="team-invite-resend" :class="iconBtn" :disabled="resending === inv.id" :aria-label="t('Resend email', 'Reenviar email')" :title="t('Resend email', 'Reenviar email')" @click="resend(inv)">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4 20-7z" /></svg>
              </button>
              <button type="button" data-cy="team-invite-revoke" :class="iconBtn" :aria-label="t('Revoke', 'Revocar')" :title="t('Revoke', 'Revocar')" @click="revokeFor = inv">
                <UiCloseIcon class="!h-3.5 !w-3.5" />
              </button>
            </div>
          </section>

          <!-- Imported names -->
          <section v-if="importedNames.length" id="importados" aria-labelledby="h-imported" class="scroll-mt-4" data-cy="team-imported">
            <h2 id="h-imported" class="flex items-center gap-1 pb-3 text-[16px] font-medium text-ink-900">
              {{ t('Imported names not linked', 'Nombres importados sin vincular') }}
              <SettingsInfoTip :text="t('Appointments imported from PracticeHub that only carry the practitioner\'s name. Link them to someone on the team, or invite that person so they become theirs when they join.', 'Citas importadas de PracticeHub que solo traen el nombre del profesional. Vincúlalas a alguien del equipo, o invítale para que sean suyas al entrar.')" />
            </h2>
            <div v-for="(n, k) in importedNames" :key="n.name" class="flex min-h-[60px] flex-wrap items-center gap-2.5 border-t border-line-row py-2.5" :class="k === importedNames.length - 1 ? 'border-b' : ''" data-cy="team-imported-row" :data-name="n.name">
              <span class="flex min-w-[180px] flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">{{ n.name }}</span>
                <span class="text-[13px] text-ink-500">{{ t(`${n.count} appointments`, `${n.count} citas`) }}</span>
              </span>
              <p v-if="pendingInviteFor(n.name)" class="text-[13px] text-ink-500" data-cy="team-imported-pending">
                {{ t(`Invited (${inviteTitle(pendingInviteFor(n.name)!)}): they become theirs when they accept.`, `Invitación enviada (${inviteTitle(pendingInviteFor(n.name)!)}): serán suyas cuando la acepte.`) }}
              </p>
              <template v-else>
                <select v-model="linkTarget[n.name]" data-cy="team-imported-target" :aria-label="t(`Link ${n.name} to`, `Vincular ${n.name} a`)" class="h-9 w-[220px] rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11">
                  <option :value="undefined" disabled>{{ t('Link to…', 'Vincular a…') }}</option>
                  <option v-for="m in active" :key="m.id" :value="m.id">{{ m.full_name }}</option>
                </select>
                <UiBtn data-cy="team-imported-link" :disabled="!linkTarget[n.name]" @click="askLink(n)">{{ t('Link', 'Vincular') }}</UiBtn>
                <UiBtn variant="ghost" data-cy="team-imported-invite" @click="openInvite({ name: n.name, link: n.name })">{{ t('Invite as practitioner', 'Invitar como profesional') }}</UiBtn>
              </template>
            </div>
          </section>

          <!-- Security -->
          <section aria-labelledby="h-2fa" data-testid="require-two-factor">
            <h2 id="h-2fa" class="pb-3 text-[16px] font-medium text-ink-900">{{ t('Security', 'Seguridad') }}</h2>
            <div class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-1 border-y border-line-row py-2">
              <span class="flex min-w-0 flex-1 items-center gap-1 text-[14.5px] text-ink-900">
                {{ t('Require two-factor authentication', 'Exigir verificación en dos pasos') }}
                <SettingsInfoTip :text="t('Everyone on the team signs in with their password and a 6-digit code from an authenticator app. Anyone who has not set it up is asked to the next time they open QuiroFlow.', 'Todo el equipo inicia sesión con su contraseña y un código de 6 dígitos de una app de autenticación. A quien no lo tenga configurado se le pedirá la próxima vez que abra QuiroFlow.')" />
              </span>
              <SettingsToggle
                :model-value="requireTwoFactor"
                tone="ink"
                :disabled="loading || savingRequirement || (!requireTwoFactor && !myTwoFactorVerified)"
                :aria-label="t('Require two-factor authentication', 'Exigir verificación en dos pasos')"
                @update:model-value="onRequireToggle"
              />
              <p v-if="!requireTwoFactor && !myTwoFactorVerified && !loading" class="w-full text-[13.5px] text-ink-500">
                {{ t('Set up two-factor on your own login first, in', 'Primero configura la verificación en dos pasos en tu propio acceso, en') }}
                <NuxtLink to="/account" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Account Settings', 'Ajustes de la Cuenta') }}</NuxtLink>.
              </p>
              <p v-else-if="membersWithoutTwoFactor.length > 0" class="w-full text-[13.5px] text-ink-500">
                {{ t('Not set up yet:', 'Aún sin configurar:') }} {{ membersWithoutTwoFactor.map((m) => m.full_name).join(', ') }}
              </p>
            </div>
          </section>

          <section v-if="deactivated.length" aria-labelledby="h-deactivated" data-cy="team-deactivated">
            <h2 id="h-deactivated" class="pb-3 text-[16px] font-medium text-ink-900">{{ t('Deactivated', 'Desactivados') }}</h2>
            <div v-for="(m, k) in deactivated" :key="m.id" class="flex min-h-[60px] items-center gap-4 border-t border-line-row py-2.5" :class="k === deactivated.length - 1 ? 'border-b' : ''" data-cy="team-deactivated-row" :data-member-id="m.id">
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[13px] font-medium text-ink-500" aria-hidden="true">{{ initials(m.full_name) }}</span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <NuxtLink :to="`/settings/team/${m.id}`" class="text-[14.5px] text-ink-700 hover:text-ink-900">{{ m.full_name }}</NuxtLink>
                <span class="text-[13px] text-ink-500">{{ t(`Deactivated ${formatShortDate(m.deleted_at!)} · their appointments, notes and payments are kept`, `Desactivado el ${formatShortDate(m.deleted_at!)} · sus citas, notas y cobros se conservan`) }}</span>
              </span>
              <UiBtn data-cy="team-reactivate" @click="reactivate(m)">{{ t('Reactivate', 'Reactivar') }}</UiBtn>
            </div>
          </section>
        </div>
      </div>
    </div>

    <SettingsInviteDialog
      v-if="inviteOpen"
      :roles="roles"
      :seats-left="seatsLeft"
      :prefill-name="invitePrefill.name"
      :link-practitioner-name="invitePrefill.link"
      @close="inviteOpen = false"
      @created="load"
    />
    <UiConfirmDialog
      v-if="revokeFor"
      :title="t(`Revoke the invite for ${inviteTitle(revokeFor)}?`, `¿Revocar la invitación a ${inviteTitle(revokeFor)}?`)"
      :confirm-label="t('Revoke', 'Revocar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="revoke"
      @cancel="revokeFor = null"
    >
      <p class="text-[14px] text-ink-500">{{ t('The link stops working. You can invite them again whenever you like.', 'El enlace deja de funcionar. Puedes invitarle otra vez cuando quieras.') }}</p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="linkFor"
      :title="t(`Link ${linkFor.count} appointments to ${memberName(linkFor.memberId)}?`, `¿Vincular ${linkFor.count} citas a ${memberName(linkFor.memberId)}?`)"
      :confirm-label="t('Link', 'Vincular')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="linking"
      @confirm="link"
      @cancel="linkFor = null"
    >
      <p class="text-[14px] text-ink-500">{{ t(`The imported appointments under "${linkFor.name}" become theirs: in their calendar, reports and My Day. The imported name is kept on each appointment.`, `Las citas importadas a nombre de «${linkFor.name}» pasan a ser suyas: aparecerán en su calendario, sus informes y su Mi día. El nombre importado se conserva en cada cita.`) }}</p>
      <p v-if="linking" class="mt-2 tabular-nums text-[13px] text-ink-700" data-cy="link-progress">{{ linkedSoFar }} / {{ linkFor.count }}</p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="requireConfirmOpen"
      :title="t('Require two-factor for everyone?', '¿Exigir la verificación en dos pasos a todo el equipo?')"
      :confirm-label="t('Require it', 'Exigirla')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="setRequireTwoFactor(true)"
      @cancel="requireConfirmOpen = false"
    >
      <p class="text-[14px] text-ink-500">
        <template v-if="membersWithoutTwoFactor.length">{{ t(`${membersWithoutTwoFactor.map((m) => m.full_name).join(', ')} will have to set it up the next time they open QuiroFlow.`, `${membersWithoutTwoFactor.map((m) => m.full_name).join(', ')} tendrán que configurarla la próxima vez que abran QuiroFlow.`) }}</template>
        <template v-else>{{ t('Everyone already has it set up.', 'Todo el equipo ya la tiene configurada.') }}</template>
      </p>
    </UiConfirmDialog>
  </div>
</template>
