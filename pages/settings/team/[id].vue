<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import { hasBusinessHoursConfigured, practitionerHoursAt, type BusinessHours } from '~/utils/businessHours'
import { fullWeek, hoursProblems, normalizeHours } from '~/utils/clinicHours'
import { CALENDAR_PALETTE } from '~/utils/calendarPalette'
import { formatMoney } from '~/utils/money'
import { absenceKindLabel } from '~/utils/staffShifts'

// One person on the team, in «lujo y simplicidad» (canvas Ajustes 4,
// approved 11 Dec 2026): two tabs where there were six cards.
//
//   Perfil y acceso   photo, name, email, colour; role, owner, two-factor,
//                     last sign-in; and any absence on record.
//   Agenda            sees patients, bookable online, which locations, first
//                     visits at the end of another; their hours at each
//                     location; one-off days; their own durations and prices.
//
// Away, the password email and deactivating moved to the ⋯ beside the name.
// Everything saves as it is changed and writes only the column that changed:
// sending the whole form once switched off a Front Desk member's online
// booking and replaced their null hours with an empty week when they were
// only renamed.

const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { formatShortDate } = useDates()
const { showToast } = useToast()
const memberId = route.params.id as string

interface Member {
  full_name: string
  color: string
  role_id: string | null
  is_practitioner: boolean
  online_booking_enabled: boolean
  // A first visit may start in the last this-many minutes of another visit
  // of theirs (team_members.first_visit_overlap_minutes); 0 never.
  first_visit_overlap_minutes: number
  // What they can have on at once, across types (team_members.appointments_at_once);
  // null for no capacity.
  appointments_at_once: number | null
  // As stored: null is "no hours of their own", and stays null until someone
  // sets some.
  business_hours: BusinessHours | null
}
interface Override {
  id: string
  duration_minutes: number | null
  price_cents: number | null
  places_per_slot?: number | null
  type: { id: string; name: string; duration_minutes: number; default_price_cents: number } | null
}

const loaded = ref(false)
const missing = ref(false)
// What the inputs show, and what is stored: each autosave compares the two.
const form = ref<Member | null>(null)
const saved = ref<Member | null>(null)
const clinicIds = ref<string[]>([])
// Their week at one location, by clinic id (team_member_clinics.business_hours).
// Missing or null: their usual hours there.
const clinicHours = ref<Record<string, BusinessHours | null>>({})
const savedClinicHours = ref<Record<string, BusinessHours | null>>({})
const isOwner = ref(false)
const deletedAt = ref<string | null>(null)
const createdAt = ref<string | null>(null)
const photoPath = ref<string | null>(null)
const roles = ref<{ id: string; name: string }[]>([])
const others = ref<{ id: string; full_name: string; is_practitioner: boolean }[]>([])
const overrides = ref<Override[]>([])
const email = ref<string | null>(null)
const lastSignInAt = ref<string | null>(null)
const twoFactor = ref(false)
const requireTwoFactor = ref(false)
const futureCount = ref(0)

const isMe = computed(() => store.teamMember?.id === memberId)

async function load() {
  if (!store.accountId) await store.load()
  const accountId = store.accountId!
  const [m, links, r, all, ov, tf, acc, future] = await Promise.all([
    supabase.from('team_members').select('id, full_name, color, role_id, is_practitioner, online_booking_enabled, first_visit_overlap_minutes, appointments_at_once, business_hours, is_owner, deleted_at, created_at, photo_storage_path').eq('id', memberId).maybeSingle(),
    supabase.from('team_member_clinics').select('clinic_id, business_hours').eq('team_member_id', memberId),
    supabase.from('account_roles').select('id, name').order('is_system', { ascending: false }).order('name'),
    supabase.from('team_members').select('id, full_name, is_practitioner').eq('account_id', accountId).is('deleted_at', null).neq('id', memberId).order('full_name'),
    supabase.from('appointment_type_overrides').select('id, duration_minutes, price_cents, places_per_slot, type:appointment_types(id, name, duration_minutes, default_price_cents)').eq('team_member_id', memberId),
    supabase.rpc('team_two_factor_status', { p_account_id: accountId }),
    supabase.from('accounts').select('require_two_factor').eq('id', accountId).maybeSingle(),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('practitioner_id', memberId).is('deleted_at', null).neq('status', 'cancelled').gte('starts_at', new Date().toISOString()),
  ])
  loaded.value = true
  if (!m.data) {
    missing.value = true
    return
  }
  const f: Member = {
    full_name: m.data.full_name,
    color: m.data.color,
    role_id: m.data.role_id,
    is_practitioner: m.data.is_practitioner,
    online_booking_enabled: m.data.online_booking_enabled,
    first_visit_overlap_minutes: m.data.first_visit_overlap_minutes ?? 0,
    appointments_at_once: m.data.appointments_at_once,
    business_hours: m.data.business_hours as BusinessHours | null,
  }
  form.value = { ...f }
  saved.value = { ...f }
  clinicIds.value = (links.data ?? []).map((l) => l.clinic_id).sort()
  clinicHours.value = Object.fromEntries((links.data ?? []).map((l) => [l.clinic_id, l.business_hours as BusinessHours | null]))
  savedClinicHours.value = { ...clinicHours.value }
  isOwner.value = m.data.is_owner
  deletedAt.value = m.data.deleted_at
  createdAt.value = m.data.created_at
  photoPath.value = m.data.photo_storage_path
  roles.value = r.data ?? []
  others.value = all.data ?? []
  overrides.value = ((ov.data ?? []) as unknown as Override[]).filter((o) => o.type).sort((a, b) => a.type!.name.localeCompare(b.type!.name, 'es'))
  twoFactor.value = ((tf.data ?? []) as { team_member_id: string; enrolled: boolean }[]).some((x) => x.team_member_id === memberId && x.enrolled)
  requireTwoFactor.value = !!acc.data?.require_two_factor
  futureCount.value = future.count ?? 0
  // Email and last sign-in live in auth, which only the server can read.
  useStaffFetch<{ members: { id: string; email: string | null; lastSignInAt: string | null }[] }>('/api/team-members/activity')
    .then((res) => {
      const me = res.members.find((x) => x.id === memberId)
      email.value = me?.email ?? null
      lastSignInAt.value = me?.lastSignInAt ?? null
    })
    .catch(() => {})
}
onMounted(load)

// --- Labels ---------------------------------------------------------------------------
function roleLabel(name: string) {
  return name === 'Owner' ? t('Owner', 'Propietario') : name === 'Practitioner' ? t('Practitioner', 'Profesional') : name === 'Front Desk' ? t('Front Desk', 'Recepción') : name
}
const initials = computed(() => nameInitials(form.value?.full_name ?? '') || '·')
const colorName = computed(() => {
  const c = CALENDAR_PALETTE.find((p) => p.hex.toLowerCase() === (form.value?.color ?? '').toLowerCase())
  return c ? t(c.en, c.es) : t('Custom', 'Personalizado')
})
const activeClinics = computed(() => store.clinics)
// What the absence list reports as running today, for the line under the name.
const away = ref<{ kind: string; endsOn: string } | null>(null)
const absence = ref<{ startAdding: () => void } | null>(null)

// --- Saving as it changes --------------------------------------------------------------
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const seatRefused = ref('')

async function writeMember(update: TablesUpdate<'team_members'>) {
  saveState.value = 'saving'
  seatRefused.value = ''
  // .select().single() so a write RLS refuses errors instead of "succeeding"
  // on zero rows. Someone who has left is never bookable online: the
  // database holds that (team_member_leaving_stops_online_booking).
  const { error } = await supabase.from('team_members').update(update).eq('id', memberId).select('id').single()
  invalidateTeamDirectory()
  if (error) {
    saveState.value = 'error'
    // The seat cap trigger (PT402) explains itself.
    if (error.code === 'PT402') seatRefused.value = error.message
    else showToast(error.message, 'error', 8000)
    return false
  }
  saveState.value = 'saved'
  // Your own name, colour and role are read from the store everywhere.
  if (isMe.value) store.load()
  return true
}
// One column: written only when it differs from what is stored, and put back
// in the input when the write is refused.
async function saveField<K extends keyof Member>(key: K, value: Member[K], extra: TablesUpdate<'team_members'> = {}) {
  const f = form.value
  const before = saved.value
  if (!f || !before) return false
  f[key] = value
  if (JSON.stringify(before[key]) === JSON.stringify(value) && !Object.keys(extra).length) return true
  if (await writeMember({ [key]: value, ...extra })) {
    before[key] = value
    for (const [k, v] of Object.entries(extra)) {
      ;(before as any)[k] = v
      ;(f as any)[k] = v
    }
    return true
  }
  f[key] = before[key]
  return false
}

const nameMissing = computed(() => !!form.value && !form.value.full_name.trim())
function saveName() {
  if (!form.value || nameMissing.value) return
  saveField('full_name', form.value.full_name.trim())
}
const colorOpen = ref(false)

function setPractitioner(on: boolean) {
  // Taking someone off "sees patients" takes them off the booking page too.
  // Only then: the switch is hidden for anyone who is not a practitioner, and
  // booking requires is_practitioner as well, so a stored value nobody can
  // see is not this save's to rewrite.
  const extra: TablesUpdate<'team_members'> = !on && saved.value?.online_booking_enabled ? { online_booking_enabled: false } : {}
  saveField('is_practitioner', on, extra)
}

// --- Locations ----------------------------------------------------------------------------
// Active clinics only. A practitioner linked only to a clinic since archived
// has none: they vanish from every calendar and from booking.
const noClinic = computed(() => !!form.value && form.value.is_practitioner && !clinicIds.value.some((id) => activeClinics.value.some((c) => c.id === id)))
async function toggleClinic(id: string) {
  const on = !clinicIds.value.includes(id)
  // A practitioner cannot be left at no location: the box does not untick.
  if (!on && form.value?.is_practitioner && clinicIds.value.filter((c) => c !== id && activeClinics.value.some((x) => x.id === c)).length === 0) {
    showToast(t('Pick at least one clinic.', 'Elige al menos una sede.'), 'error')
    return
  }
  saveState.value = 'saving'
  const { error } = on
    ? await supabase.from('team_member_clinics').insert({ team_member_id: memberId, clinic_id: id })
    : await supabase.from('team_member_clinics').delete().eq('team_member_id', memberId).eq('clinic_id', id)
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error', 8000)
    return
  }
  // A link being removed takes its week with it.
  clinicIds.value = on ? [...clinicIds.value, id].sort() : clinicIds.value.filter((c) => c !== id)
  if (!on) clinicHours.value = { ...clinicHours.value, [id]: null }
  saveState.value = 'saved'
}

// --- Their hours --------------------------------------------------------------------------
// A week with no window on any day means the same as null -- the clinic's
// hours apply (hasBusinessHoursConfigured, and assert_booking_slot_open in
// SQL) -- so the two compare equal and a change is written as null.
function canonicalHours(hours: BusinessHours | null | undefined): BusinessHours | null {
  return hasBusinessHoursConfigured(hours) ? normalizeHours(hours) : null
}
// One tab per location they work at; with one, no tabs. At each, their hours
// come from (practitionerHoursAt, utils/businessHours.ts):
//
//   'clinic'  a week set for that location (team_member_clinics), which wins;
//   'global'  their own week (team_members.business_hours), their usual one;
//   'none'    neither: the location's opening hours.
//
// «Propio» edits whichever of the first two applies; «El de la sede» clears it.
const memberClinics = computed(() => activeClinics.value.filter((c) => clinicIds.value.includes(c.id)))
const multi = computed(() => memberClinics.value.length > 1)
const hoursTab = ref<string | null>(null)
const currentHoursClinic = computed(() => memberClinics.value.find((c) => c.id === hoursTab.value) ?? memberClinics.value[0] ?? null)
// "Propio" picked with nothing set yet: an empty week to fill in, written once
// a day is switched on (an empty week means the same as none).
const ownOpen = ref<Record<string, boolean>>({})
type Source = 'clinic' | 'global' | 'none'
function sourceAt(clinicId: string): Source {
  if (hasBusinessHoursConfigured(clinicHours.value[clinicId])) return 'clinic'
  if (hasBusinessHoursConfigured(form.value?.business_hours)) return 'global'
  if (ownOpen.value[clinicId]) return multi.value ? 'clinic' : 'global'
  return 'none'
}
function weekAt(clinicId: string): BusinessHours {
  return sourceAt(clinicId) === 'clinic' ? fullWeek(clinicHours.value[clinicId]) : fullWeek(form.value?.business_hours)
}
const hoursProblemsAt = computed(() => Object.fromEntries(memberClinics.value.map((c) => [c.id, hoursProblems(weekAt(c.id))])))
function tabLabel(c: { id: string; name: string }) {
  return sourceAt(c.id) === 'none' ? t(`${c.name} · the location's`, `${c.name} · el de la sede`) : t(`${c.name} · their own`, `${c.name} · propio`)
}

// A moment after the last edit, and only a week with nothing wrong in it.
const hoursTimers: Record<string, ReturnType<typeof setTimeout>> = {}
function onWeek(clinicId: string | null, week: BusinessHours) {
  if (!form.value) return
  // Editing keeps the week open even when its last day is switched off.
  ownOpen.value = { ...ownOpen.value, [clinicId ?? 'global']: true }
  const target: Source = clinicId ? sourceAt(clinicId) : 'global'
  const key = target === 'clinic' && clinicId ? clinicId : 'global'
  if (key === 'global') form.value.business_hours = week
  else clinicHours.value = { ...clinicHours.value, [key]: week }
  clearTimeout(hoursTimers[key])
  hoursTimers[key] = setTimeout(() => saveHours(key), 700)
}
async function saveHours(key: string) {
  delete hoursTimers[key]
  if (key === 'global') {
    if (!form.value || Object.keys(hoursProblems(fullWeek(form.value.business_hours))).length) return
    const hours = canonicalHours(form.value.business_hours)
    if (JSON.stringify(hours) === JSON.stringify(canonicalHours(saved.value?.business_hours))) return
    if (await writeMember({ business_hours: hours })) saved.value!.business_hours = hours
    return
  }
  const week = clinicHours.value[key]
  if (Object.keys(hoursProblems(fullWeek(week))).length) return
  const hours = canonicalHours(week)
  if (JSON.stringify(hours) === JSON.stringify(canonicalHours(savedClinicHours.value[key]))) return
  if (await writeClinicHours(key, hours)) savedClinicHours.value = { ...savedClinicHours.value, [key]: hours }
}
async function writeClinicHours(clinicId: string, hours: BusinessHours | null) {
  saveState.value = 'saving'
  const { error } = await supabase.from('team_member_clinics').update({ business_hours: hours }).eq('team_member_id', memberId).eq('clinic_id', clinicId).select('clinic_id').single()
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error', 8000)
    return false
  }
  saveState.value = 'saved'
  return true
}
onBeforeRouteLeave(() => {
  for (const key of Object.keys(hoursTimers)) {
    clearTimeout(hoursTimers[key])
    saveHours(key)
  }
})

function pickOwn(clinicId: string | null) {
  ownOpen.value = { ...ownOpen.value, [clinicId ?? 'global']: true }
}
// «El de la sede»: the week that applies here goes. When that is their usual
// week and they work elsewhere too, each other location that relied on it
// keeps exactly what it had, written as its own week first.
async function pickLocation(clinicId: string | null) {
  if (!form.value) return
  ownOpen.value = { ...ownOpen.value, [clinicId ?? 'global']: false }
  const source = clinicId ? sourceAt(clinicId) : hasBusinessHoursConfigured(form.value.business_hours) ? 'global' : 'none'
  if (source === 'none') return
  if (source === 'clinic' && clinicId) {
    clearTimeout(hoursTimers[clinicId])
    if (await writeClinicHours(clinicId, null)) {
      clinicHours.value = { ...clinicHours.value, [clinicId]: null }
      savedClinicHours.value = { ...savedClinicHours.value, [clinicId]: null }
    }
    return
  }
  clearTimeout(hoursTimers.global)
  if (multi.value) {
    const locations = memberClinics.value.map((c) => ({ clinic_id: c.id, business_hours: clinicHours.value[c.id] ?? null }))
    for (const c of memberClinics.value) {
      if (c.id === clinicId || hasBusinessHoursConfigured(clinicHours.value[c.id])) continue
      const keep = canonicalHours(practitionerHoursAt(c.id, c.business_hours, form.value.business_hours, locations))
      if (!keep) continue
      if (!(await writeClinicHours(c.id, keep))) return
      clinicHours.value = { ...clinicHours.value, [c.id]: keep }
      savedClinicHours.value = { ...savedClinicHours.value, [c.id]: keep }
    }
  }
  if (await writeMember({ business_hours: null })) {
    form.value.business_hours = null
    saved.value!.business_hours = null
  }
}
// Someone who does not see patients still has a shift (Registro de jornada >
// Turnos): their own week, with nothing to do with booking.
const shiftOpen = computed(() => !!form.value && (hasBusinessHoursConfigured(form.value.business_hours) || !!ownOpen.value.global))
// The other locations' weeks are taken out of one on «El de la sede».
function elsewhereNote(clinicId: string) {
  const names = memberClinics.value.filter((c) => c.id !== clinicId && hasBusinessHoursConfigured(clinicHours.value[c.id])).map((c) => c.name)
  if (!names.length) return ''
  return t(`Its opening hours, less the time they are at ${names.join(', ')}.`, `Su horario de apertura, menos las horas que está en ${names.join(', ')}.`)
}

// --- Photo --------------------------------------------------------------------------------
async function removePhoto() {
  const { error } = await supabase.from('team_members').update({ photo_storage_path: null }).eq('id', memberId)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  photoPath.value = null
  saveState.value = 'saved'
}
async function reloadPhoto() {
  const { data } = await supabase.from('team_members').select('photo_storage_path').eq('id', memberId).maybeSingle()
  photoPath.value = data?.photo_storage_path ?? null
  saveState.value = 'saved'
}

// --- Owner ----------------------------------------------------------------------------------
const ownerConfirm = ref(false)
const ownerBusy = ref(false)
async function setOwner() {
  ownerBusy.value = true
  try {
    await useStaffFetch(`/api/team-members/${memberId}/owner`, { method: 'POST', body: { isOwner: !isOwner.value } })
    isOwner.value = !isOwner.value
    showToast(isOwner.value ? t('Now an owner.', 'Ahora es propietario.') : t('No longer an owner.', 'Ya no es propietario.'))
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? e?.message ?? String(e), 'error', 8000)
  } finally {
    ownerBusy.value = false
    ownerConfirm.value = false
  }
}

// --- Security ----------------------------------------------------------------------------------
const resetPasswordOpen = ref(false)
const resetTwoFactorOpen = ref(false)
const securityBusy = ref(false)
async function sendPasswordReset() {
  securityBusy.value = true
  try {
    const res = await useStaffFetch<{ email: string }>(`/api/team-members/${memberId}/reset-password`, { method: 'POST' })
    showToast(t(`Password reset email sent to ${res.email}.`, `Correo de restablecimiento enviado a ${res.email}.`))
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not send password reset.', 'No se pudo enviar el restablecimiento de contraseña.'), 'error', 8000)
  } finally {
    securityBusy.value = false
    resetPasswordOpen.value = false
  }
}
async function resetTwoFactor() {
  securityBusy.value = true
  try {
    await useStaffFetch(`/api/team-members/${memberId}/reset-two-factor`, { method: 'POST' })
    twoFactor.value = false
    showToast(t('Two-factor reset.', 'Verificación en dos pasos restablecida.'))
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not reset two-factor.', 'No se pudo restablecer la verificación en dos pasos.'), 'error', 8000)
  } finally {
    securityBusy.value = false
    resetTwoFactorOpen.value = false
  }
}

// --- Deactivate / reactivate -------------------------------------------------------------------
const deactivateOpen = ref(false)
const reassignTo = ref<string>('')
const deactivating = ref(false)
async function deactivate() {
  deactivating.value = true
  try {
    await useStaffFetch(`/api/team-members/${memberId}/deactivate`, { method: 'POST', body: { reassignTo: reassignTo.value || null } })
    invalidateTeamDirectory()
    showToast(t(`${form.value?.full_name} deactivated.`, `${form.value?.full_name} desactivado.`))
    router.push('/settings/team')
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? e?.message ?? String(e), 'error', 8000)
  } finally {
    deactivating.value = false
    deactivateOpen.value = false
  }
}
async function reactivate() {
  try {
    await useStaffFetch(`/api/team-members/${memberId}/reactivate`, { method: 'POST' })
    invalidateTeamDirectory()
    deletedAt.value = null
    showToast(t('Active again.', 'Vuelve a estar activo.'))
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? e?.message ?? String(e), 'error', 8000)
  }
}

// --- Tabs ------------------------------------------------------------------------------
// The old page's anchors still land: #pacientes on Agenda, the rest on the first.
type Tab = 'perfil' | 'agenda'
const TABS = computed<{ id: Tab; label: string }[]>(() => [
  { id: 'perfil', label: t('Profile and access', 'Perfil y acceso') },
  { id: 'agenda', label: t('Schedule', 'Agenda') },
])
const tab = computed<Tab>(() => (route.hash === '#agenda' || route.hash === '#pacientes' ? 'agenda' : 'perfil'))
function openTab(id: string) {
  router.replace({ hash: id === 'perfil' ? '' : `#${id}` })
}
async function markAway() {
  if (tab.value !== 'perfil') openTab('perfil')
  await nextTick()
  absence.value?.startAdding()
}

const lastAccessLine = computed(() => {
  const last = lastSignInAt.value ? formatShortDate(lastSignInAt.value) : t('Never', 'Nunca')
  return createdAt.value ? t(`${last} · on the team since ${formatShortDate(createdAt.value)}`, `${last} · en el equipo desde el ${formatShortDate(createdAt.value)}`) : last
})
const overridesLine = computed(() =>
  overrides.value
    .map((o) => `${o.type!.name} ${o.duration_minutes ?? o.type!.duration_minutes} min · ${formatMoney(o.price_cents ?? o.type!.default_price_cents ?? 0)}${(o.places_per_slot ?? 1) > 1 ? ` · ${t(`${o.places_per_slot} at a time`, `${o.places_per_slot} a la vez`)}` : ''}`)
    .join('; '),
)

const inputClass = 'h-9 w-full rounded-ctl border bg-surface px-3 text-[14.5px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11'
const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const rowLabel = 'flex items-center gap-1 text-[14.5px] text-ink-900 sm:w-[260px] sm:shrink-0'
const h2 = 'flex items-center gap-1 pb-3 text-[16px] font-medium text-ink-900'
const segBtn = 'h-[30px] rounded-[7px] px-3.5 text-[14px] touch:h-11'
const segOn = 'bg-surface font-medium text-ink-900 shadow-card'
const linkIcon = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
</script>

<template>
  <div class="relative flex h-full flex-col">
    <UiPageHeader :title="t('Team', 'Equipo')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-32 sm:px-6 sm:pt-6">
        <UiEmptyState v-if="loaded && missing" class="min-w-0 flex-1 !items-start !justify-start !px-0 !py-0" :title="t('This person is not on your team.', 'Esta persona no está en tu equipo.')" data-cy="member-missing">
          <template #actions>
            <NuxtLink to="/settings/team" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11">{{ t('Back to the team', 'Volver al equipo') }}</NuxtLink>
          </template>
        </UiEmptyState>
        <div v-else-if="!form" class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-4" aria-hidden="true">
          <UiSkeleton class="h-24 w-full rounded-ctl" />
          <UiSkeleton class="h-64 w-full rounded-ctl" />
        </div>
        <main v-else-if="form && saved" class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-10" data-cy="member-page" :data-ready="loaded ? 'true' : undefined">
          <SettingsDetailHeader :back="{ to: '/settings/team', label: t('Team', 'Equipo'), cy: 'member-back' }" :title="saved.full_name || t('Untitled', 'Sin nombre')" title-cy="member-title" :tabs="TABS" :tab="tab" @tab="openTab">
            <template #lead>
              <!-- Only a picture here: the photo is changed in its row below. -->
              <span inert aria-hidden="true" class="shrink-0">
                <SettingsTeamMemberPhotoUpload :account-id="store.accountId!" :team-member-id="memberId" :photo-storage-path="photoPath" :initials="initials" :color="form.color" :size="44" />
              </span>
            </template>
            <template #meta>
              <span v-if="isMe">{{ t('You', 'Tú') }}</span>
              <span v-if="isOwner" data-cy="member-owner-chip">{{ isMe ? '· ' : '' }}{{ t('Owner', 'Propietario') }}</span>
              <span v-if="deletedAt" data-cy="member-deactivated-chip">{{ t('Deactivated', 'Desactivado') }}</span>
              <span v-if="away && !deletedAt" class="inline-flex items-center gap-[7px] text-ink-700" data-cy="member-away-chip">
                <span class="h-[7px] w-[7px] rounded-full bg-warning-accent" aria-hidden="true" />{{ absenceKindLabel(away.kind, t) }}
              </span>
              <!-- Their contract, leave, hours and pay: the file in Personal (owners only). -->
              <NuxtLink v-if="store.isOwner" :to="`/personal/${memberId}`" class="text-ink-900 underline decoration-line-control underline-offset-[3px]" data-cy="member-staff-file">{{ t('Staff file', 'Ficha en Personal') }}</NuxtLink>
            </template>
            <template v-if="!deletedAt && (store.isOwner || !isMe)" #actions>
              <UiMenu :label="t('More actions', 'Más acciones')" cy="member-more">
                <UiMenuItem v-if="store.isOwner" data-cy="member-absence-add" @select="markAway">{{ t('Mark as away', 'Poner en ausencia') }}</UiMenuItem>
                <UiMenuItem v-if="!isMe" data-cy="member-reset-password" :note="email ?? undefined" @select="resetPasswordOpen = true">{{ t('Send a password reset email', 'Enviar correo para cambiar la contraseña') }}</UiMenuItem>
                <UiMenuItem
                  v-if="!isMe"
                  data-cy="member-deactivate"
                  danger
                  :disabled="isOwner && !store.isOwner"
                  :note="t('For someone who has left. Everything they did is kept, and they can be reactivated.', 'Para quien ya no trabaja aquí. Todo lo que hizo se conserva, y se puede reactivar.')"
                  @select="deactivateOpen = true"
                >
                  {{ t(`Deactivate ${saved.full_name}`, `Desactivar a ${saved.full_name}`) }}
                </UiMenuItem>
              </UiMenu>
            </template>
          </SettingsDetailHeader>

          <p v-if="deletedAt" class="-mt-4 flex flex-wrap items-center gap-3 border-b border-line-row pb-4 text-[14px] text-ink-700">
            <span class="flex-1">{{ t(`Deactivated ${formatShortDate(deletedAt)}: cannot sign in and is off the calendar. Their appointments, notes and payments are kept.`, `Desactivado el ${formatShortDate(deletedAt)}: no puede entrar y no aparece en el calendario. Sus citas, notas y cobros se conservan.`) }}</span>
            <UiBtn data-cy="member-reactivate" @click="reactivate">{{ t('Reactivate', 'Reactivar') }}</UiBtn>
          </p>

          <!-- Perfil y acceso -->
          <template v-if="tab === 'perfil'">
            <section id="perfil" aria-labelledby="h-perfil">
              <h2 id="h-perfil" :class="h2">{{ t('Profile', 'Perfil') }}</h2>
              <div :class="row">
                <span :class="rowLabel">{{ t('Photo', 'Foto') }}</span>
                <span class="flex flex-1 items-center gap-3">
                  <SettingsTeamMemberPhotoUpload :account-id="store.accountId!" :team-member-id="memberId" :photo-storage-path="photoPath" :initials="initials" :color="form.color" :size="40" @uploaded="reloadPhoto" @failed="(m) => showToast(t(`Could not change the photo: ${m}`, `No se pudo cambiar la foto: ${m}`), 'error', 8000)" />
                  <span class="text-[13.5px] text-ink-500">{{ t('Click the photo to change it.', 'Pulsa la foto para cambiarla.') }}</span>
                  <UiBtn v-if="photoPath" variant="ghost" size="sm" data-cy="member-photo-remove" @click="removePhoto">{{ t('Remove photo', 'Quitar foto') }}</UiBtn>
                </span>
              </div>
              <label :class="row">
                <span :class="rowLabel">{{ t('Name', 'Nombre') }}<UiInfoTip :text="t('Shown on the calendar, to patients booking online, and on appointment messages.', 'Se ve en el calendario, al reservar online y en los mensajes de las citas.')" /></span>
                <span class="flex min-w-[220px] flex-1 flex-col gap-1">
                  <input v-model="form.full_name" data-cy="member-name" type="text" :class="[inputClass, 'max-w-[360px]', nameMissing ? 'border-danger-text' : 'border-line-control']" @change="saveName" />
                  <span v-if="nameMissing" class="text-[13px] text-danger-text">{{ t('A name is needed.', 'Hace falta un nombre.') }}</span>
                </span>
              </label>
              <div :class="row">
                <span :class="rowLabel">{{ t('Email', 'Correo') }}<UiInfoTip :text="t('Their sign-in. Only they can change it, from Account Settings.', 'Su acceso. Solo esa persona puede cambiarlo, desde Ajustes de la Cuenta.')" /></span>
                <span class="flex-1 text-[14.5px] text-ink-900" data-cy="member-email">{{ email ?? '—' }}</span>
              </div>
              <div :class="[row, 'border-b']">
                <span :class="rowLabel">{{ t('Colour on the calendar', 'Color en el calendario') }}</span>
                <span class="relative flex flex-1 items-center gap-3">
                  <span class="h-5 w-5 rounded-full" :style="{ backgroundColor: form.color }" aria-hidden="true" />
                  <span class="text-[14.5px] text-ink-900" data-cy="member-color-name">{{ colorName }}</span>
                  <UiBtn variant="ghost" size="sm" data-cy="member-color-change" :aria-expanded="colorOpen" @click="colorOpen = !colorOpen">{{ t('Change', 'Cambiar') }}</UiBtn>
                </span>
                <div v-if="colorOpen" class="w-full pb-2 sm:pl-[276px]">
                  <CalendarColorPicker :model-value="form.color" :label="t('Colour on the calendar', 'Color en el calendario')" swatch-cy="member-color" @update:model-value="saveField('color', $event)" />
                </div>
              </div>
            </section>

            <section id="acceso" aria-labelledby="h-acceso">
              <h2 id="h-acceso" :class="h2">{{ t('Access', 'Acceso') }}</h2>
              <div :class="row">
                <span :class="rowLabel">
                  {{ t('Role', 'Rol') }}
                  <UiInfoTip :text="isMe ? t('What they can see and do. You cannot change your own role; another admin can.', 'Qué puede ver y hacer. No puedes cambiar tu propio rol; otro administrador sí.') : t('What they can see and do.', 'Qué puede ver y hacer.')" />
                </span>
                <span class="flex flex-1 items-center gap-1">
                  <select :value="form.role_id" data-cy="member-role" :disabled="isMe" :class="[inputClass, 'max-w-[280px] border-line-control disabled:opacity-60']" @change="saveField('role_id', ($event.target as HTMLSelectElement).value || null)">
                    <option v-for="r in roles" :key="r.id" :value="r.id">{{ roleLabel(r.name) }}</option>
                  </select>
                  <NuxtLink v-if="form.role_id" :to="`/settings/roles/${form.role_id}`" :class="linkIcon" :aria-label="t('See its permissions', 'Ver sus permisos')" :title="t('See its permissions', 'Ver sus permisos')" data-cy="member-role-open">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7" /><path d="M8 7h9v9" /></svg>
                  </NuxtLink>
                </span>
              </div>
              <div :class="row">
                <span :class="rowLabel">{{ t('Owner', 'Propietario') }}<UiInfoTip :text="t('Owners can do everything whatever their role, manage the subscription, and make others owners. There is always at least one.', 'Los propietarios pueden hacerlo todo sea cual sea su rol, gestionan la suscripción y nombran a otros propietarios. Siempre hay al menos uno.')" /></span>
                <span class="flex flex-1 items-center gap-3">
                  <UiSwitch data-cy="member-owner" tone="ink" :model-value="isOwner" :disabled="!store.isOwner || ownerBusy || !!deletedAt" :aria-label="t('Owner', 'Propietario')" @update:model-value="ownerConfirm = true" />
                  <span v-if="!store.isOwner" class="text-[13.5px] text-ink-500" data-cy="member-owner-only">{{ t('Only an owner can change this.', 'Solo un propietario puede cambiarlo.') }}</span>
                </span>
              </div>
              <div :class="row">
                <span :class="rowLabel">{{ t('Two-factor authentication', 'Verificación en dos pasos') }}</span>
                <span class="flex flex-1 flex-wrap items-center gap-3">
                  <span class="inline-flex items-center gap-[7px] text-[14.5px] text-ink-900" data-cy="member-2fa">
                    <span class="h-[7px] w-[7px] rounded-full" :class="twoFactor ? 'bg-success-accent' : 'bg-warning-accent'" aria-hidden="true" />
                    {{ twoFactor ? t('Set up', 'Configurada') : t('Not set up', 'Sin configurar') }}
                  </span>
                  <UiBtn v-if="twoFactor && !isMe && (!isOwner || store.isOwner)" variant="ghost" size="sm" data-cy="member-reset-2fa" @click="resetTwoFactorOpen = true">{{ t('Reset two-factor', 'Restablecer') }}</UiBtn>
                  <NuxtLink v-if="isMe" to="/account" class="text-[13.5px] text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Account Settings', 'Ajustes de la Cuenta') }}</NuxtLink>
                </span>
              </div>
              <div :class="[row, 'border-b']">
                <span :class="rowLabel">{{ t('Last signed in', 'Último acceso') }}</span>
                <span class="flex-1 text-[14.5px] text-ink-900" data-cy="member-last-sign-in">{{ lastAccessLine }}</span>
              </div>
            </section>

            <section v-if="!deletedAt" id="ausencia" :aria-label="t('Away', 'Ausencia')">
              <SettingsMemberAbsence ref="absence" compact :member-id="memberId" :name="saved.full_name" :is-practitioner="form.is_practitioner" @changed="away = $event" />
            </section>
          </template>

          <!-- Agenda -->
          <template v-else>
            <section id="pacientes" aria-labelledby="h-agenda">
              <h2 id="h-agenda" :class="h2">{{ t('On the calendar', 'En la agenda') }}</h2>
              <div :class="row">
                <span :class="rowLabel">{{ t('Sees patients', 'Atiende pacientes') }}<UiInfoTip :text="t('Shows in the calendar as a practitioner and takes a practitioner seat on your plan. Reception and admin staff do not.', 'Aparece en el calendario como profesional y ocupa una plaza de profesional en tu plan. Recepción y administración no.')" /></span>
                <UiSwitch :model-value="form.is_practitioner" tone="ink" data-cy="member-practitioner" :aria-label="t('Sees patients', 'Atiende pacientes')" @update:model-value="setPractitioner" />
                <p v-if="seatRefused" class="w-full text-[13.5px] text-warning-text" data-cy="member-seat-refused">
                  {{ seatRefused }}
                  <NuxtLink to="/subscription" class="underline">{{ t('Add a seat', 'Añadir una plaza') }}</NuxtLink>
                </p>
              </div>
              <template v-if="form.is_practitioner">
                <div :class="row">
                  <span :class="rowLabel">{{ t('Bookable online', 'Se puede reservar online') }}<UiInfoTip :text="t('Patients can pick them on your booking page.', 'Los pacientes pueden elegirle en tu página de reservas.')" /></span>
                  <span v-if="deletedAt" class="flex-1 text-[13.5px] text-ink-500" data-cy="member-online-departed">{{ t('Not while they are deactivated: nobody who has left is offered for booking. Reactivate them first.', 'No mientras esté desactivado: a quien ya no está no se le ofrece para reservar. Reactívalo primero.') }}</span>
                  <UiSwitch v-else :model-value="form.online_booking_enabled" tone="ink" data-cy="member-online" :aria-label="t('Bookable online', 'Se puede reservar online')" @update:model-value="saveField('online_booking_enabled', $event)" />
                </div>
                <div v-if="activeClinics.length > 1 || noClinic" :class="[row, '!items-start py-3']">
                  <span :class="rowLabel">{{ t('Clinics', 'Sedes') }}<UiInfoTip :text="t('They can work at several, each with its own hours.', 'Puede trabajar en varias; en cada una con su horario.')" /></span>
                  <span class="flex flex-1 flex-col gap-2">
                    <label v-for="c in activeClinics" :key="c.id" data-cy="member-clinic" class="inline-flex items-center gap-2.5 text-[14.5px] text-ink-900">
                      <input type="checkbox" class="h-[18px] w-[18px] accent-ink-900" :checked="clinicIds.includes(c.id)" @change="toggleClinic(c.id)" />{{ c.name }}
                    </label>
                    <span v-if="noClinic" class="text-[13px] text-danger-text">{{ t('Pick at least one clinic.', 'Elige al menos una sede.') }}</span>
                  </span>
                </div>
                <label :class="[row, 'border-b']">
                  <span :class="rowLabel">
                    {{ t('Visits at once, in total', 'Citas a la vez, en total') }}
                    <UiInfoTip :text="t('How much fits at the same time, adding up every type. Each type says how much it takes: with 5, and a first visit taking 3, a first visit fits beside two adjustments but not beside another first visit. Online booking and the AI receptionist offer those times. The desk can always book on top.', 'Cuánto cabe al mismo tiempo, sumando todos los tipos. Cada tipo dice cuánto ocupa: con 5, y una primera visita que ocupa 3, cabe una primera visita con dos ajustes, pero no con otra primera visita. La reserva online y la recepcionista IA ofrecen esas horas. Recepción siempre puede poner citas encima.')" />
                  </span>
                  <select :value="form.appointments_at_once ?? ''" data-cy="member-appointments-at-once" :class="[inputClass, '!w-auto border-line-control']" @change="saveField('appointments_at_once', Number(($event.target as HTMLSelectElement).value) || null)">
                    <option value="">{{ t('No capacity set', 'Sin cupo') }}</option>
                    <option v-for="n in 25" :key="n" :value="n">{{ n }}</option>
                  </select>
                </label>
                <label :class="[row, 'border-b']">
                  <span :class="rowLabel">
                    {{ t('First visit at the end of another visit', 'Primera visita al final de otra cita') }}
                    <UiInfoTip :text="t('First visits and first-visit offers (as the appointment type’s “Which visit it is” says) can start in the last minutes of any other visit of theirs. Online booking and the AI receptionist offer those times too.', 'Las primeras visitas y las ofertas de primera visita (según «Qué visita es» del tipo de cita) pueden empezar en los últimos minutos de cualquier otra cita suya. La reserva online y la recepcionista IA también ofrecen esas horas.')" />
                  </span>
                  <select :value="form.first_visit_overlap_minutes" data-cy="member-first-visit-overlap" :class="[inputClass, '!w-auto border-line-control']" @change="saveField('first_visit_overlap_minutes', Number(($event.target as HTMLSelectElement).value))">
                    <option :value="0">{{ t('Never', 'Nunca') }}</option>
                    <option v-for="m in [5, 10, 15, 20, 30]" :key="m" :value="m">{{ t(`Last ${m} min`, `Últimos ${m} min`) }}</option>
                  </select>
                </label>
              </template>
            </section>

            <!-- Su horario: a tab per location when there is more than one. -->
            <section v-if="form.is_practitioner" id="horario" aria-labelledby="h-horario" data-cy="member-hours">
              <h2 id="h-horario" :class="h2">
                {{ t('Their hours', 'Su horario') }}
                <UiInfoTip :text="t('At each location, the location’s opening hours or their own. Online booking only offers them at a location during their hours there.', 'En cada sede, el de la sede o uno propio. La reserva online solo le ofrece en una sede las horas de su horario allí.')" />
              </h2>
              <nav v-if="multi" :aria-label="t('Clinics', 'Sedes')" class="mb-1 flex gap-6 overflow-x-auto" data-cy="member-location-hours">
                <button
                  v-for="c in memberClinics"
                  :key="c.id"
                  type="button"
                  data-cy="member-location"
                  :aria-current="currentHoursClinic?.id === c.id ? 'true' : undefined"
                  class="whitespace-nowrap border-b-2 pb-2 text-[14px]"
                  :class="currentHoursClinic?.id === c.id ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900'"
                  @click="hoursTab = c.id"
                >
                  {{ tabLabel(c) }}
                </button>
              </nav>
              <template v-if="currentHoursClinic">
                <div :class="row">
                  <span v-glide role="radiogroup" :aria-label="t('Which hours', 'Qué horario')" class="inline-flex rounded-[9px] bg-chip-bg p-[3px]">
                    <button type="button" role="radio" :aria-checked="sourceAt(currentHoursClinic.id) === 'none'" :class="[segBtn, sourceAt(currentHoursClinic.id) === 'none' ? segOn : 'text-ink-500']" data-cy="member-hours-clear" @click="pickLocation(currentHoursClinic.id)">
                      {{ t("The location's", 'El de la sede') }}
                    </button>
                    <button type="button" role="radio" :aria-checked="sourceAt(currentHoursClinic.id) !== 'none'" :class="[segBtn, sourceAt(currentHoursClinic.id) !== 'none' ? segOn : 'text-ink-500']" data-cy="member-hours-set" @click="pickOwn(currentHoursClinic.id)">
                      {{ t('Their own', 'Propio') }}
                    </button>
                  </span>
                  <span v-if="sourceAt(currentHoursClinic.id) === 'global' && multi" class="text-[13.5px] text-ink-500">{{ t('Their usual week: it applies at every location without one of its own.', 'Su semana habitual: vale en cada sede que no tenga una propia.') }}</span>
                </div>
                <p v-if="sourceAt(currentHoursClinic.id) === 'none'" class="border-t border-line-row py-3 text-[14px] text-ink-500" data-cy="member-hours-none">
                  {{ elsewhereNote(currentHoursClinic.id) || t("They can be booked whenever the location is open. Set their own only if they work less than that.", 'Se le puede reservar siempre que la sede esté abierta. Pon uno propio solo si trabaja menos que eso.') }}
                </p>
                <SettingsWeekHours
                  v-else
                  :model-value="weekAt(currentHoursClinic.id)"
                  :problems="hoursProblemsAt[currentHoursClinic.id] ?? {}"
                  :empty-note="multi ? t('No days set yet: until one is, their usual hours apply here.', 'Aún sin días: hasta que marques alguno, aquí vale su horario habitual.') : t('No days set yet: until one is, they can be booked whenever the clinic is open.', 'Aún sin días: hasta que marques alguno, se le puede reservar siempre que la sede esté abierta.')"
                  @update:model-value="onWeek(currentHoursClinic.id, $event)"
                />
              </template>
              <p v-else class="border-t border-line-row py-3 text-[14px] text-ink-500">{{ t('Pick at least one clinic.', 'Elige al menos una sede.') }}</p>
            </section>

            <!-- Someone who is not booked still has a shift (Registro de jornada >
                 Turnos): the same weekly hours, with nothing to do with booking. -->
            <section v-else id="turno" aria-labelledby="h-turno" data-cy="member-shift">
              <h2 id="h-turno" :class="h2">
                {{ t('Their shift', 'Su turno') }}
                <UiInfoTip :text="t('Shown on the Turnos tab of the staff time record, and compared with their clocking.', 'Se ve en la pestaña Turnos del registro de jornada y se compara con su fichaje.')" />
              </h2>
              <div :class="row">
                <span v-glide role="radiogroup" :aria-label="t('Their shift', 'Su turno')" class="inline-flex rounded-[9px] bg-chip-bg p-[3px]">
                  <button type="button" role="radio" :aria-checked="!shiftOpen" :class="[segBtn, !shiftOpen ? segOn : 'text-ink-500']" @click="pickLocation(null)">{{ t('No shift', 'Sin turno') }}</button>
                  <button type="button" role="radio" :aria-checked="shiftOpen" :class="[segBtn, shiftOpen ? segOn : 'text-ink-500']" data-cy="member-shift-set" @click="pickOwn(null)">{{ t('Set their shift', 'Poner su turno') }}</button>
                </span>
              </div>
              <SettingsWeekHours v-if="shiftOpen" :model-value="fullWeek(form.business_hours)" :problems="hoursProblems(fullWeek(form.business_hours))" :empty-note="t('No days set yet.', 'Aún sin días.')" @update:model-value="onWeek(null, $event)" />
              <p v-else class="border-y border-line-row py-3 text-[14px] text-ink-500">{{ t('No shift set: the Turnos tab shows nothing planned for them, and their clocking is not compared with anything.', 'Sin turno: la pestaña Turnos no muestra nada previsto para esta persona, ni compara su fichaje con nada.') }}</p>
            </section>

            <section v-if="form.is_practitioner" aria-labelledby="h-excepciones">
              <h2 id="h-excepciones" class="sr-only">{{ t('Days with different hours', 'Días con horario especial') }}</h2>
              <SettingsMemberDayHours v-if="!deletedAt" :member-id="memberId" :name="saved.full_name" />
              <div :class="[row, 'border-b']" data-cy="member-overrides">
                <span :class="rowLabel">{{ t('Their own durations and prices', 'Sus duraciones y precios propios') }}<UiInfoTip :text="t('Edited on each appointment type, under «By practitioner».', 'Se editan en cada tipo de cita, en «Por profesional».')" /></span>
                <span class="min-w-0 flex-1 text-[14px]" :class="overrides.length ? 'text-ink-900' : 'text-ink-500'">{{ overrides.length ? overridesLine : t('None: they use every appointment type as it is.', 'Ninguno: usa cada tipo de cita tal cual.') }}</span>
                <NuxtLink
                  :to="overrides.length === 1 ? `/settings/appointment-types/${overrides[0]!.type!.id}#profesionales` : '/settings/appointment-types'"
                  class="text-[13.5px] text-ink-900 underline decoration-line-control underline-offset-[3px]"
                  data-cy="member-overrides-edit"
                >{{ t('Edit in Appointment types', 'Editar en Tipos de cita') }}</NuxtLink>
              </div>
            </section>
          </template>
        </main>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />

    <UiConfirmDialog
      v-if="ownerConfirm && form"
      :title="isOwner ? t(`Remove ${form.full_name} as owner?`, `¿Quitar a ${form.full_name} como propietario?`) : t(`Make ${form.full_name} an owner?`, `¿Hacer propietario a ${form.full_name}?`)"
      :confirm-label="isOwner ? t('Remove owner', 'Quitar') : t('Make owner', 'Hacer propietario')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="ownerBusy"
      @confirm="setOwner"
      @cancel="ownerConfirm = false"
    >
      <p class="text-[14px] text-ink-500">{{ isOwner ? t('They keep their role and its permissions, but no longer manage the subscription or other owners.', 'Mantiene su rol y sus permisos, pero deja de gestionar la suscripción y los propietarios.') : t('They will be able to do everything, including the subscription, billing and removing you as owner.', 'Podrá hacerlo todo, incluida la suscripción, la facturación y quitarte a ti como propietario.') }}</p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="resetPasswordOpen && form"
      :title="t(`Send a password reset email to ${form.full_name}?`, `¿Enviar un email de restablecimiento a ${form.full_name}?`)"
      :confirm-label="t('Send', 'Enviar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="securityBusy"
      @confirm="sendPasswordReset"
      @cancel="resetPasswordOpen = false"
    >
      <p class="text-[14px] text-ink-500">{{ t(`It goes to ${email ?? 'their sign-in email'}. Their current password keeps working until they set a new one.`, `Llega a ${email ?? 'su email de acceso'}. Su contraseña actual sigue funcionando hasta que cree una nueva.`) }}</p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="resetTwoFactorOpen && form"
      tone="danger"
      :title="t(`Reset two-factor for ${form.full_name}?`, `¿Restablecer la verificación en dos pasos de ${form.full_name}?`)"
      :confirm-label="t('Reset', 'Restablecer')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="securityBusy"
      @confirm="resetTwoFactor"
      @cancel="resetTwoFactorOpen = false"
    >
      <p class="text-[14px] text-ink-500">
        {{
          requireTwoFactor
            ? t('Their authenticator app stops working for QuiroFlow, and they will set up a new one the next time they sign in.', 'Su app de autenticación dejará de funcionar para QuiroFlow y configurará una nueva la próxima vez que inicie sesión.')
            : t('Their authenticator app stops working for QuiroFlow and they will sign in with just their password until they set it up again.', 'Su app de autenticación dejará de funcionar para QuiroFlow e iniciará sesión solo con su contraseña hasta que la vuelva a configurar.')
        }}
      </p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="deactivateOpen && form"
      tone="danger"
      :title="t(`Deactivate ${form.full_name}?`, `¿Desactivar a ${form.full_name}?`)"
      :confirm-label="t('Deactivate', 'Desactivar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deactivating"
      @confirm="deactivate"
      @cancel="deactivateOpen = false"
    >
      <div class="flex flex-col gap-3" data-cy="member-deactivate-dialog">
        <p class="text-[14px] text-ink-500">{{ t('For someone who has left. They can no longer sign in and leave the calendar, their seat is freed, and everything they did — appointments, notes, payments — is kept under their name. You can reactivate them later.', 'Para quien ya no trabaja aquí. No podrá entrar, deja el calendario y libera su plaza; todo lo que hizo (citas, notas, cobros) se conserva a su nombre. Puedes reactivarle más adelante.') }}</p>
        <template v-if="futureCount > 0">
          <p class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] text-warning-text" data-cy="member-deactivate-future">
            <strong>{{ t(`${futureCount} appointments from now on are theirs.`, `Tiene ${futureCount} citas de aquí en adelante.`) }}</strong>
            {{ t('Pass them to someone else, or leave them to move one by one.', 'Pásalas a otra persona, o déjalas para moverlas una a una.') }}
          </p>
          <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
            {{ t('Pass their appointments to', 'Pasar sus citas a') }}
            <select v-model="reassignTo" data-cy="member-reassign" :class="[inputClass, 'border-line-control']">
              <option value="">{{ t('Nobody — I will move them myself', 'Nadie: las moveré yo') }}</option>
              <option v-for="o in others.filter((x) => x.is_practitioner)" :key="o.id" :value="o.id">{{ o.full_name }}</option>
            </select>
          </label>
        </template>
      </div>
    </UiConfirmDialog>
  </div>
</template>
