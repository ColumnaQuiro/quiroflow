<script setup lang="ts">
import { hasBusinessHoursConfigured, type BusinessHours } from '~/utils/businessHours'
import { fullWeek, hoursProblems, normalizeHours } from '~/utils/clinicHours'
import { formatEur } from '~/utils/billing'
import { absenceKindLabel } from '~/utils/staffShifts'

// One person on the team, everything about them on one page. What used to be
// inline toggles in a table (practitioner, online booking, hours) plus what
// had no place at all: their role, their clinics, their colour for someone
// else, owner, and deactivating someone who has left.
//
// One Guardar for the profile, access and patients sections. Owner,
// security and deactivating act at once, each behind its own confirmation,
// because each is a decision on its own rather than part of an edit.

const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { formatShortDate } = useDates()
const { showToast } = useToast()
const memberId = route.params.id as string

interface Form {
  full_name: string
  color: string
  role_id: string | null
  is_practitioner: boolean
  online_booking_enabled: boolean
  // A first visit may start in the last this-many minutes of another visit
  // of theirs (team_members.first_visit_overlap_minutes); 0 never.
  first_visit_overlap_minutes: number
  clinic_ids: string[]
  // As stored: null is "no hours of their own", and stays null until someone
  // sets some. Normalising it on load made every save write a week back.
  business_hours: BusinessHours | null
  // Their week at one location, by clinic id (team_member_clinics.business_hours).
  // Missing or null: their usual hours there.
  clinic_hours: Record<string, BusinessHours | null>
}
interface Override {
  id: string
  duration_minutes: number | null
  price_cents: number | null
  type: { id: string; name: string; duration_minutes: number; default_price_cents: number } | null
}

const loaded = ref(false)
const missing = ref(false)
const form = ref<Form | null>(null)
const original = ref('')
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
    supabase.from('team_members').select('id, full_name, color, role_id, is_practitioner, online_booking_enabled, first_visit_overlap_minutes, business_hours, is_owner, deleted_at, created_at, photo_storage_path').eq('id', memberId).maybeSingle(),
    supabase.from('team_member_clinics').select('clinic_id, business_hours').eq('team_member_id', memberId),
    supabase.from('account_roles').select('id, name').order('is_system', { ascending: false }).order('name'),
    supabase.from('team_members').select('id, full_name, is_practitioner').eq('account_id', accountId).is('deleted_at', null).neq('id', memberId).order('full_name'),
    supabase.from('appointment_type_overrides').select('id, duration_minutes, price_cents, type:appointment_types(id, name, duration_minutes, default_price_cents)').eq('team_member_id', memberId),
    supabase.rpc('team_two_factor_status', { p_account_id: accountId }),
    supabase.from('accounts').select('require_two_factor').eq('id', accountId).maybeSingle(),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('practitioner_id', memberId).is('deleted_at', null).neq('status', 'cancelled').gte('starts_at', new Date().toISOString()),
  ])
  loaded.value = true
  if (!m.data) {
    missing.value = true
    return
  }
  const f: Form = {
    full_name: m.data.full_name,
    color: m.data.color,
    role_id: m.data.role_id,
    is_practitioner: m.data.is_practitioner,
    online_booking_enabled: m.data.online_booking_enabled,
    first_visit_overlap_minutes: m.data.first_visit_overlap_minutes ?? 0,
    clinic_ids: (links.data ?? []).map((l) => l.clinic_id).sort(),
    business_hours: m.data.business_hours as BusinessHours | null,
    clinic_hours: Object.fromEntries((links.data ?? []).map((l) => [l.clinic_id, l.business_hours as BusinessHours | null])),
  }
  form.value = f
  original.value = JSON.stringify(f)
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
const initials = computed(() => (form.value?.full_name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '·')
const activeClinics = computed(() => store.clinics)
const hasOwnHours = computed(() => !!form.value && hasBusinessHoursConfigured(form.value.business_hours))
// What the Ausencia section reports as running today, for the header chip.
const away = ref<{ kind: string; endsOn: string } | null>(null)
const SECTIONS = computed(() => [
  { id: 'perfil', label: t('Profile', 'Perfil') },
  { id: 'acceso', label: t('Access', 'Acceso') },
  { id: 'pacientes', label: t('Sees patients', 'Atiende pacientes') },
  ...(deletedAt.value ? [] : [{ id: 'ausencia', label: t('Away', 'Ausencia') }]),
  { id: 'seguridad', label: t('Security', 'Seguridad') },
  ...(isMe.value || deletedAt.value ? [] : [{ id: 'desactivar', label: t('Deactivate', 'Desactivar') }]),
])

// --- Editing -----------------------------------------------------------------------------
// A week with no window on any day means the same as null -- the clinic's
// hours apply (hasBusinessHoursConfigured, and assert_booking_slot_open in
// SQL) -- so the two compare equal and a change is written as null.
function canonicalHours(hours: BusinessHours | null): BusinessHours | null {
  return hasBusinessHoursConfigured(hours) ? normalizeHours(hours) : null
}
// What Save writes to team_members: only the columns this edit changed,
// compared against the row as it was loaded. Sending the whole form rewrote
// columns nobody touched -- renaming a Front Desk member switched off their
// online booking and replaced their null hours with an empty week.
const changes = computed(() => {
  const out: Partial<Omit<Form, 'clinic_ids' | 'clinic_hours'>> = {}
  if (!form.value) return out
  const f = form.value
  const before = JSON.parse(original.value) as Form
  if (f.full_name !== before.full_name) out.full_name = f.full_name.trim()
  if (f.color !== before.color) out.color = f.color
  if (f.role_id !== before.role_id) out.role_id = f.role_id
  if (f.is_practitioner !== before.is_practitioner) out.is_practitioner = f.is_practitioner
  // Taking someone off "sees patients" takes them off the booking page too.
  // Only then: the switch is hidden for anyone who is not a practitioner, and
  // booking requires is_practitioner as well, so a stored value nobody can
  // see is not this save's to rewrite.
  const online = before.is_practitioner && !f.is_practitioner ? false : f.online_booking_enabled
  if (online !== before.online_booking_enabled) out.online_booking_enabled = online
  if (f.first_visit_overlap_minutes !== before.first_visit_overlap_minutes) out.first_visit_overlap_minutes = f.first_visit_overlap_minutes
  const hours = canonicalHours(f.business_hours)
  if (JSON.stringify(hours) !== JSON.stringify(canonicalHours(before.business_hours))) out.business_hours = hours
  return out
})
const clinicChanges = computed(() => {
  if (!form.value) return { added: [], removed: [] }
  const ids = form.value.clinic_ids
  const before = (JSON.parse(original.value) as Form).clinic_ids
  return { added: ids.filter((c) => !before.includes(c)), removed: before.filter((c) => !ids.includes(c)) }
})
// A week per location, for somebody who works at more than one: the gym on
// Tuesday and Thursday evenings, the clinic the rest of the week. Booking
// reads it through practitionerHoursAt and assert_booking_slot_open.
const memberClinics = computed(() => activeClinics.value.filter((c) => form.value?.clinic_ids.includes(c.id)))
const locationOpen = ref<Record<string, boolean>>({})
function locationHoursSet(clinicId: string) {
  return hasBusinessHoursConfigured(form.value?.clinic_hours[clinicId])
}
function clearLocationHours(clinicId: string) {
  if (form.value) form.value.clinic_hours = { ...form.value.clinic_hours, [clinicId]: null }
  locationOpen.value = { ...locationOpen.value, [clinicId]: false }
}
function setLocationHours(clinicId: string, hours: BusinessHours) {
  if (form.value) form.value.clinic_hours = { ...form.value.clinic_hours, [clinicId]: hours }
}
const locationProblems = computed(() =>
  Object.fromEntries(memberClinics.value.map((c) => [c.id, hoursProblems(normalizeHours(form.value?.clinic_hours[c.id]))])),
)
// The links they keep whose week changed. A link being added carries its week
// in the insert, and one being removed takes its week with it.
const locationHoursChanges = computed(() => {
  if (!form.value) return []
  const before = JSON.parse(original.value) as Form
  return form.value.clinic_ids
    .filter((id) => before.clinic_ids.includes(id))
    .map((id) => ({ clinic_id: id, hours: canonicalHours(form.value!.clinic_hours[id] ?? null), was: canonicalHours(before.clinic_hours[id] ?? null) }))
    .filter((c) => JSON.stringify(c.hours) !== JSON.stringify(c.was))
})
const dirty = computed(() => Object.keys(changes.value).length > 0 || clinicChanges.value.added.length > 0 || clinicChanges.value.removed.length > 0 || locationHoursChanges.value.length > 0)
// The editor always works on a full week; form.business_hours only becomes
// one when it emits a change.
const editorHours = computed(() => fullWeek(form.value?.business_hours))
const problems = computed(() => (form.value ? hoursProblems(editorHours.value) : {}))
const nameMissing = computed(() => !!form.value && !form.value.full_name.trim())
// Active clinics only. A practitioner linked only to a clinic since archived
// has none: they vanish from every calendar and from booking, and counting the
// archived link let Save pass with the problem still there.
const noClinic = computed(() => !!form.value && form.value.is_practitioner && !form.value.clinic_ids.some((id) => activeClinics.value.some((c) => c.id === id)))
const canSave = computed(() => !nameMissing.value && !noClinic.value && Object.keys(problems.value).length === 0 && Object.values(locationProblems.value).every((p) => Object.keys(p).length === 0))

function toggleClinic(id: string) {
  if (!form.value) return
  const ids = form.value.clinic_ids
  form.value.clinic_ids = (ids.includes(id) ? ids.filter((c) => c !== id) : [...ids, id]).sort()
}
// With no hours of their own the week is not shown: seven days reading
// "Closed" would say the opposite of what an empty week means (bookable
// whenever the clinic is open). It opens when someone sets their own.
const ownHoursOpen = ref(false)
function clearHours() {
  if (form.value) form.value.business_hours = null
  ownHoursOpen.value = false
}

const saving = ref(false)
const tried = ref(false)
const seatRefused = ref('')
async function save() {
  if (!form.value) return
  tried.value = true
  if (!canSave.value) {
    showToast(t('Some fields need fixing before this can be saved.', 'Hay campos por corregir antes de guardar.'), 'error')
    return
  }
  saving.value = true
  seatRefused.value = ''
  const f = form.value
  const values = changes.value
  const { added, removed } = clinicChanges.value
  if (Object.keys(values).length) {
    // .select().single() so a write RLS refuses errors instead of "succeeding"
    // on zero rows. Someone who has left is never bookable online: the
    // database holds that (team_member_leaving_stops_online_booking).
    const { error } = await supabase.from('team_members').update(values).eq('id', memberId).select('id').single()
    invalidateTeamDirectory()
    if (error) {
      saving.value = false
      // The seat cap trigger (PT402) explains itself.
      if (error.code === 'PT402') seatRefused.value = error.message
      else showToast(error.message, 'error', 8000)
      return
    }
  }
  if (added.length) {
    const { error: e } = await supabase.from('team_member_clinics').insert(added.map((clinic_id) => ({ team_member_id: memberId, clinic_id, business_hours: canonicalHours(f.clinic_hours[clinic_id] ?? null) })))
    if (e) {
      saving.value = false
      showToast(e.message, 'error', 8000)
      return
    }
  }
  if (removed.length) {
    const { error: e } = await supabase.from('team_member_clinics').delete().eq('team_member_id', memberId).in('clinic_id', removed)
    if (e) {
      saving.value = false
      showToast(e.message, 'error', 8000)
      return
    }
  }
  for (const change of locationHoursChanges.value) {
    const { error: e } = await supabase.from('team_member_clinics').update({ business_hours: change.hours }).eq('team_member_id', memberId).eq('clinic_id', change.clinic_id).select('clinic_id').single()
    if (e) {
      saving.value = false
      showToast(e.message, 'error', 8000)
      return
    }
  }
  saving.value = false
  tried.value = false
  Object.assign(f, values)
  original.value = JSON.stringify(f)
  // Your own name, colour and role are read from the store everywhere.
  if (isMe.value) await store.load()
  showToast(t('Saved', 'Guardado'))
}
function discard() {
  form.value = JSON.parse(original.value)
  ownHoursOpen.value = false
  locationOpen.value = {}
  tried.value = false
  seatRefused.value = ''
}

// --- Photo --------------------------------------------------------------------------------
async function removePhoto() {
  const { error } = await supabase.from('team_members').update({ photo_storage_path: null }).eq('id', memberId)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  photoPath.value = null
}
async function reloadPhoto() {
  const { data } = await supabase.from('team_members').select('photo_storage_path').eq('id', memberId).maybeSingle()
  photoPath.value = data?.photo_storage_path ?? null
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
    original.value = JSON.stringify(form.value)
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

// --- Leaving with unsaved changes --------------------------------------------------------------
const pendingLeave = ref<string | null>(null)
const leaveOpen = ref(false)
onBeforeRouteLeave((to) => {
  if (!dirty.value || pendingLeave.value === to.fullPath) return true
  pendingLeave.value = to.fullPath
  leaveOpen.value = true
  return false
})
function leaveAnyway() {
  const to = pendingLeave.value
  leaveOpen.value = false
  if (to) router.push(to)
}
function stayHere() {
  leaveOpen.value = false
  pendingLeave.value = null
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

const inputClass = 'h-9 touch:h-11 rounded-ctl border bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
const hint = 'text-[12.5px] font-normal leading-snug text-ink-muted'
const card = 'flex scroll-mt-4 flex-col gap-4 rounded-card border border-line bg-surface p-6'
</script>

<template>
  <div class="relative flex h-full flex-col">
    <header class="flex shrink-0 flex-col gap-1.5 border-b border-line bg-surface px-4 py-3 sm:px-6">
      <nav :aria-label="t('Breadcrumb', 'Ruta')" class="flex items-center gap-1.5 text-[13px] text-ink-muted">
        <NuxtLink to="/settings" class="hover:underline">{{ t('Settings', 'Ajustes') }}</NuxtLink>
        <span aria-hidden="true">›</span>
        <NuxtLink to="/settings/team" class="font-normal text-brand-text hover:underline" data-cy="member-back">{{ t('Team', 'Equipo') }}</NuxtLink>
      </nav>
      <div v-if="form" class="flex flex-wrap items-center gap-3">
        <span class="flex h-10 w-10 items-center justify-center rounded-full text-[14px] font-semibold text-white" :style="{ backgroundColor: form.color }">{{ initials }}</span>
        <h1 class="text-[18px] font-semibold tracking-tightTitle text-ink-900" data-cy="member-title">{{ form.full_name || t('Untitled', 'Sin nombre') }}</h1>
        <UiPill tone="neutral" v-if="isMe">{{ t('You', 'Tú') }}</UiPill>
        <UiPill tone="brand" v-if="isOwner" data-cy="member-owner-chip">{{ t('Owner', 'Propietario') }}</UiPill>
        <UiPill tone="neutral" v-if="deletedAt" data-cy="member-deactivated-chip">{{ t('Deactivated', 'Desactivado') }}</UiPill>
        <UiPill tone="warning" v-if="away && !deletedAt" data-cy="member-away-chip">{{ absenceKindLabel(away.kind, t) }}</UiPill>
        <!-- Their contract, leave, hours and pay: the file in Personal (owners only). -->
        <NuxtLink v-if="store.isOwner" :to="`/personal/${memberId}`" class="ml-auto text-[13px] font-normal text-brand-text hover:underline" data-cy="member-staff-file">{{ t('Staff file →', 'Ficha en Personal →') }}</NuxtLink>
      </div>
    </header>

    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-32 sm:px-6 sm:pt-6">
        <SettingsNav />
        <UiEmptyState v-if="loaded && missing" class="min-w-0 flex-1 !items-start !justify-start !px-0 !py-0" :title="t('This person is not on your team.', 'Esta persona no está en tu equipo.')" data-cy="member-missing">
          <template #actions>
            <NuxtLink to="/settings/team" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11">{{ t('Back to the team', 'Volver al equipo') }}</NuxtLink>
          </template>
        </UiEmptyState>
        <div v-else-if="!form" class="flex min-w-0 max-w-[720px] flex-1 flex-col gap-4" aria-hidden="true">
          <UiSkeleton class="h-48 w-full rounded-card" />
          <UiSkeleton class="h-32 w-full rounded-card" />
          <UiSkeleton class="h-32 w-full rounded-card" />
        </div>
        <!-- The page's own sections beside it on a wide screen; the settings tabs sit above both. -->
        <div v-else-if="form" class="flex min-w-0 gap-8">
          <nav :aria-label="t('Sections', 'Secciones')" class="sticky top-0 hidden w-[180px] shrink-0 flex-col gap-0.5 self-start 2xl:flex">
            <a v-for="s in SECTIONS" :key="s.id" :href="`#${s.id}`" class="flex min-h-10 items-center rounded-ctlSm px-3 text-[14px] text-ink-700 hover:bg-surface-subtle">{{ s.label }}</a>
          </nav>

          <main class="flex min-w-0 max-w-[720px] flex-1 flex-col gap-6" data-cy="member-page" :data-ready="loaded ? 'true' : undefined">
            <p v-if="deletedAt" class="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface-subtle px-4 py-3 text-[14px] text-ink-700">
              <span class="flex-1">{{ t(`Deactivated ${formatShortDate(deletedAt)}: cannot sign in and is off the calendar. Their appointments, notes and payments are kept.`, `Desactivado el ${formatShortDate(deletedAt)}: no puede entrar y no aparece en el calendario. Sus citas, notas y cobros se conservan.`) }}</span>
              <UiBtn data-cy="member-reactivate" @click="reactivate">{{ t('Reactivate', 'Reactivar') }}</UiBtn>
            </p>

            <!-- Perfil -->
            <section id="perfil" aria-labelledby="h-perfil" :class="card">
              <h2 id="h-perfil" class="text-[16px] font-semibold text-ink-900">{{ t('Profile', 'Perfil') }}</h2>
              <div class="flex items-center gap-4">
                <SettingsTeamMemberPhotoUpload :account-id="store.accountId!" :team-member-id="memberId" :photo-storage-path="photoPath" :initials="initials" :color="form.color" :size="64" @uploaded="reloadPhoto" @failed="(m) => showToast(t(`Could not change the photo: ${m}`, `No se pudo cambiar la foto: ${m}`), 'error', 8000)" />
                <div class="flex flex-col gap-1">
                  <span class="text-[13.5px] text-ink-700">{{ t('Click the photo to change it.', 'Pulsa la foto para cambiarla.') }}</span>
                  <button v-if="photoPath" type="button" data-cy="member-photo-remove" class="self-start text-[13.5px] font-normal text-brand-text hover:underline" @click="removePhoto">{{ t('Remove photo', 'Quitar foto') }}</button>
                </div>
              </div>
              <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                {{ t('Name', 'Nombre') }}
                <input v-model="form.full_name" data-cy="member-name" type="text" :class="[inputClass, tried && nameMissing ? 'border-danger-text' : 'border-line-control']" />
                <span v-if="tried && nameMissing" class="text-[12.5px] font-normal text-danger-text">{{ t('A name is needed.', 'Hace falta un nombre.') }}</span>
                <span :class="hint">{{ t('Shown on the calendar, to patients booking online, and on appointment messages.', 'Se ve en el calendario, al reservar online y en los mensajes de las citas.') }}</span>
              </label>
              <div class="flex flex-col gap-1.5">
                <span class="text-[13px] font-normal text-ink-700">{{ t('Email', 'Email') }}</span>
                <span class="text-[15px] text-ink-900" data-cy="member-email">{{ email ?? '—' }}</span>
                <span :class="hint">{{ t('Their sign-in. Only they can change it, from Account Settings.', 'Su acceso. Solo esa persona puede cambiarlo, desde Ajustes de la Cuenta.') }}</span>
              </div>
              <fieldset class="flex flex-col gap-2">
                <legend class="mb-2 text-[13px] font-semibold text-ink-700">{{ t('Colour on the calendar', 'Color en el calendario') }}</legend>
                <CalendarColorPicker v-model="form.color" :label="t('Colour on the calendar', 'Color en el calendario')" swatch-cy="member-color" />
              </fieldset>
            </section>

            <!-- Acceso -->
            <section id="acceso" aria-labelledby="h-acceso" :class="card">
              <h2 id="h-acceso" class="text-[16px] font-semibold text-ink-900">{{ t('Access', 'Acceso') }}</h2>
              <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                {{ t('Role', 'Rol') }}
                <select v-model="form.role_id" data-cy="member-role" :disabled="isMe" :class="[inputClass, 'border-line-control disabled:opacity-60']">
                  <option v-for="r in roles" :key="r.id" :value="r.id">{{ roleLabel(r.name) }}</option>
                </select>
                <span :class="hint">
                  <template v-if="isMe">{{ t('You cannot change your own role; another admin can.', 'No puedes cambiar tu propio rol; otro administrador sí.') }}</template>
                  <template v-else>{{ t('What they can see and do.', 'Qué puede ver y hacer.') }}</template>
                  <NuxtLink to="/settings/roles" class="font-normal text-brand-text hover:underline">{{ t('See permissions', 'Ver permisos') }}</NuxtLink>
                </span>
              </label>
              <div class="flex items-start gap-3.5 border-t border-line-row pt-4">
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <span class="text-[14.5px] font-normal text-ink-900">{{ t('Owner', 'Propietario') }}</span>
                  <span :class="hint">{{ t('Owners can do everything whatever their role, manage the subscription, and make others owners. There is always at least one.', 'Los propietarios pueden hacerlo todo sea cual sea su rol, gestionan la suscripción y nombran a otros propietarios. Siempre hay al menos uno.') }}</span>
                  <span v-if="!store.isOwner" :class="hint" data-cy="member-owner-only">{{ t('Only an owner can change this.', 'Solo un propietario puede cambiarlo.') }}</span>
                </div>
                <SettingsToggle data-cy="member-owner" :model-value="isOwner" :disabled="!store.isOwner || ownerBusy || !!deletedAt" :aria-label="t('Owner', 'Propietario')" @update:model-value="ownerConfirm = true" />
              </div>
              <dl class="grid grid-cols-2 gap-3 border-t border-line-row pt-4 text-[13.5px]">
                <div>
                  <dt class="text-ink-muted">{{ t('Last signed in', 'Último acceso') }}</dt>
                  <dd class="font-normal text-ink-900" data-cy="member-last-sign-in">{{ lastSignInAt ? formatShortDate(lastSignInAt) : t('Never', 'Nunca') }}</dd>
                </div>
                <div>
                  <dt class="text-ink-muted">{{ t('On the team since', 'En el equipo desde') }}</dt>
                  <dd class="font-normal text-ink-900">{{ createdAt ? formatShortDate(createdAt) : '—' }}</dd>
                </div>
              </dl>
            </section>

            <!-- Atiende pacientes -->
            <section id="pacientes" aria-labelledby="h-pacientes" :class="card">
              <div class="flex items-start gap-3.5">
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <h2 id="h-pacientes" class="text-[16px] font-semibold text-ink-900">{{ t('Sees patients', 'Atiende pacientes') }}</h2>
                  <span :class="hint">{{ t('Shows in the calendar as a practitioner and takes a practitioner seat on your plan. Reception and admin staff do not.', 'Aparece en el calendario como profesional y ocupa una plaza de profesional en tu plan. Recepción y administración no.') }}</span>
                </div>
                <SettingsToggle v-model="form.is_practitioner" data-cy="member-practitioner" :aria-label="t('Sees patients', 'Atiende pacientes')" />
              </div>
              <p v-if="seatRefused" class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] text-warning-text" data-cy="member-seat-refused">
                {{ seatRefused }}
                <NuxtLink to="/subscription" class="font-semibold underline">{{ t('Add a seat', 'Añadir una plaza') }}</NuxtLink>
              </p>
              <template v-if="form.is_practitioner">
                <div class="flex items-start gap-3.5 border-t border-line-row pt-4">
                  <div class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="text-[14.5px] font-normal text-ink-900">{{ t('Bookable online', 'Se puede reservar online') }}</span>
                    <span v-if="deletedAt" :class="hint" data-cy="member-online-departed">{{ t('Not while they are deactivated: nobody who has left is offered for booking. Reactivate them first.', 'No mientras esté desactivado: a quien ya no está no se le ofrece para reservar. Reactívalo primero.') }}</span>
                    <span v-else :class="hint">{{ t('Patients can pick them on your booking page.', 'Los pacientes pueden elegirle en tu página de reservas.') }}</span>
                  </div>
                  <SettingsToggle v-if="!deletedAt" v-model="form.online_booking_enabled" data-cy="member-online" :aria-label="t('Bookable online', 'Se puede reservar online')" />
                </div>
                <label class="flex items-start gap-3.5 border-t border-line-row pt-4">
                  <span class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="text-[14.5px] font-normal text-ink-900">{{ t('First visit at the end of another visit', 'Primera visita al final de otra cita') }}</span>
                    <span :class="hint">{{ t('A first visit with them can start in the last minutes of any other visit of theirs. Online booking and the AI receptionist offer those times too.', 'Una primera visita con este profesional puede empezar en los últimos minutos de cualquier otra cita suya. La reserva online y la recepcionista IA también ofrecen esas horas.') }}</span>
                  </span>
                  <select v-model.number="form.first_visit_overlap_minutes" data-cy="member-first-visit-overlap" :class="[inputClass, 'w-auto border-line-control']">
                    <option :value="0">{{ t('Never', 'Nunca') }}</option>
                    <option v-for="m in [5, 10, 15, 20, 30]" :key="m" :value="m">{{ t(`Last ${m} min`, `Últimos ${m} min`) }}</option>
                  </select>
                </label>
                <div v-if="activeClinics.length > 1 || noClinic" class="flex flex-col gap-2 border-t border-line-row pt-4">
                  <span class="text-[14.5px] font-normal text-ink-900">{{ t('Clinics', 'Sedes') }}</span>
                  <div class="flex flex-wrap gap-2">
                    <label v-for="c in activeClinics" :key="c.id" data-cy="member-clinic" class="flex h-9 touch:h-11 items-center gap-2.5 rounded-ctl border px-3.5 text-[14px] font-normal" :class="form.clinic_ids.includes(c.id) ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control text-ink-700'">
                      <input type="checkbox" class="h-[18px] w-[18px]" :checked="form.clinic_ids.includes(c.id)" @change="toggleClinic(c.id)" />{{ c.name }}
                    </label>
                  </div>
                  <span v-if="noClinic" class="text-[12.5px] font-normal text-danger-text">{{ t('Pick at least one clinic.', 'Elige al menos una sede.') }}</span>
                </div>
                <div class="flex flex-col gap-3 border-t border-line-row pt-4">
                  <div class="flex items-center gap-3">
                    <span class="flex-1 text-[14.5px] font-normal text-ink-900">{{ t('Their hours', 'Su horario') }}</span>
                    <button v-if="hasOwnHours || ownHoursOpen" type="button" data-cy="member-hours-clear" class="h-9 touch:h-11 rounded-ctl px-3 text-[13.5px] font-normal text-brand-text hover:bg-surface-subtle" @click="clearHours">{{ t("Use the clinic's hours", 'Usar el de la sede') }}</button>
                  </div>
                  <SettingsClinicHoursEditor
                    v-if="hasOwnHours || ownHoursOpen"
                    :model-value="editorHours"
                    :problems="problems"
                    @update:model-value="form.business_hours = $event"
                    :empty-note="t('No days set yet: until one is, they can be booked whenever the clinic is open.', 'Aún sin días: hasta que marques alguno, se le puede reservar siempre que la sede esté abierta.')"
                  />
                  <div v-else class="flex flex-wrap items-center gap-3 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3" data-cy="member-hours-none">
                    <span class="min-w-[220px] flex-1 text-[13.5px] leading-snug text-ink-700">{{ t("No hours of their own: they can be booked whenever their clinic is open. Set their own only if they work less than that.", 'Sin horario propio: se le puede reservar siempre que su sede esté abierta. Pon uno propio solo si trabaja menos que eso.') }}</span>
                    <UiBtn data-cy="member-hours-set" @click="ownHoursOpen = true">{{ t('Set their own hours', 'Poner horario propio') }}</UiBtn>
                  </div>
                </div>
                <div v-if="memberClinics.length > 1" class="flex flex-col gap-3 border-t border-line-row pt-4" data-cy="member-location-hours">
                  <div class="flex flex-col gap-1">
                    <span class="text-[14.5px] font-normal text-ink-900">{{ t('Hours at each clinic', 'Horario en cada sede') }}</span>
                    <span :class="hint">{{ t('Only if they are at one of them on set days. Fill in that one alone: at their other clinics they stop being offered at those times.', 'Solo si en alguna está unos días concretos. Basta con rellenar esa: en sus otras sedes deja de ofrecerse a esas horas.') }}</span>
                  </div>
                  <div v-for="c in memberClinics" :key="c.id" class="flex flex-col gap-3 rounded-ctl border border-line px-3.5 py-3" data-cy="member-location">
                    <div class="flex flex-wrap items-center gap-3">
                      <span class="min-w-0 flex-1 text-[14px] font-normal text-ink-900">{{ c.name }}</span>
                      <button v-if="locationHoursSet(c.id) || locationOpen[c.id]" type="button" data-cy="member-location-clear" class="h-9 touch:h-11 rounded-ctl px-3 text-[13.5px] font-normal text-brand-text hover:bg-surface-subtle" @click="clearLocationHours(c.id)">{{ t('Use their usual hours', 'Usar su horario habitual') }}</button>
                      <template v-else>
                        <span class="text-[13.5px] text-ink-700">{{ t('Their usual hours', 'Su horario habitual') }}</span>
                        <UiBtn data-cy="member-location-set" @click="locationOpen = { ...locationOpen, [c.id]: true }">{{ t('Set hours here', 'Poner horario aquí') }}</UiBtn>
                      </template>
                    </div>
                    <SettingsClinicHoursEditor
                      v-if="locationHoursSet(c.id) || locationOpen[c.id]"
                      :model-value="fullWeek(form.clinic_hours[c.id])"
                      :problems="locationProblems[c.id] ?? {}"
                      :empty-note="t('No days set yet: until one is, their usual hours apply here.', 'Aún sin días: hasta que marques alguno, aquí vale su horario habitual.')"
                      @update:model-value="setLocationHours(c.id, $event)"
                    />
                  </div>
                </div>
                <SettingsMemberDayHours v-if="!deletedAt" :member-id="memberId" :name="form.full_name" class="border-t border-line-row pt-4" />
                <div class="flex flex-col gap-2 border-t border-line-row pt-4" data-cy="member-overrides">
                  <span class="text-[14.5px] font-normal text-ink-900">{{ t('Their own durations and prices', 'Sus duraciones y precios propios') }}</span>
                  <p v-if="overrides.length === 0" :class="hint">{{ t('None: they use every appointment type as it is.', 'Ninguno: usa cada tipo de cita tal cual.') }}</p>
                  <ul v-else class="flex flex-col">
                    <li v-for="o in overrides" :key="o.id" class="flex flex-wrap items-center gap-2 border-t border-line-row py-2 text-[14px] first:border-t-0">
                      <NuxtLink :to="`/settings/appointment-types/${o.type!.id}#profesionales`" class="flex-1 font-normal text-ink-900 hover:underline">{{ o.type!.name }}</NuxtLink>
                      <span class="text-ink-700">{{ o.duration_minutes ?? o.type!.duration_minutes }} min</span>
                      <span class="text-ink-700">{{ formatEur(o.price_cents ?? o.type!.default_price_cents ?? 0) }}</span>
                    </li>
                  </ul>
                  <span :class="hint">
                    {{ t('Edited on each appointment type.', 'Se editan en cada tipo de cita.') }}
                    <NuxtLink to="/settings/appointment-types" class="font-normal text-brand-text hover:underline">{{ t('Appointment types', 'Tipos de cita') }}</NuxtLink>
                  </span>
                </div>
              </template>
              <!-- Someone who is not booked still has a shift (Registro de jornada >
                   Turnos): the same weekly hours, with nothing to do with booking. -->
              <div v-else class="flex flex-col gap-3 border-t border-line-row pt-4" data-cy="member-shift">
                <div class="flex items-center gap-3">
                  <span class="flex-1 text-[14.5px] font-normal text-ink-900">{{ t('Their shift', 'Su turno') }}</span>
                  <button v-if="hasOwnHours || ownHoursOpen" type="button" class="h-9 touch:h-11 rounded-ctl px-3 text-[13.5px] font-normal text-brand-text hover:bg-surface-subtle" @click="clearHours">{{ t('No shift', 'Sin turno') }}</button>
                </div>
                <SettingsClinicHoursEditor
                  v-if="hasOwnHours || ownHoursOpen"
                  :model-value="editorHours"
                  :problems="problems"
                  @update:model-value="form.business_hours = $event"
                  :empty-note="t('No days set yet.', 'Aún sin días.')"
                />
                <div v-else class="flex flex-wrap items-center gap-3 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3">
                  <span class="min-w-[220px] flex-1 text-[13.5px] leading-snug text-ink-700">{{ t('No shift set: the Turnos tab shows nothing planned for them, and their clocking is not compared with anything.', 'Sin turno: la pestaña Turnos no muestra nada previsto para esta persona, ni compara su fichaje con nada.') }}</span>
                  <UiBtn data-cy="member-shift-set" @click="ownHoursOpen = true">{{ t('Set their shift', 'Poner su turno') }}</UiBtn>
                </div>
              </div>
            </section>

            <!-- Ausencia -->
            <section v-if="!deletedAt" id="ausencia" aria-labelledby="h-ausencia" :class="card">
              <h2 id="h-ausencia" class="text-[16px] font-semibold text-ink-900">{{ t('Away', 'Ausencia') }}</h2>
              <SettingsMemberAbsence :member-id="memberId" :name="form.full_name" :is-practitioner="form.is_practitioner" @changed="away = $event" />
            </section>

            <!-- Seguridad -->
            <section id="seguridad" aria-labelledby="h-seguridad" :class="card">
              <h2 id="h-seguridad" class="text-[16px] font-semibold text-ink-900">{{ t('Security', 'Seguridad') }}</h2>
              <div class="flex flex-wrap items-center gap-3">
                <span class="flex-1 text-[14px] text-ink-700">
                  {{ t('Two-factor authentication', 'Verificación en dos pasos') }}:
                  <strong data-cy="member-2fa" :class="twoFactor ? 'text-success-text' : 'text-warning-text'">{{ twoFactor ? t('set up', 'configurada') : t('not set up', 'sin configurar') }}</strong>
                </span>
                <UiBtn v-if="twoFactor && !isMe && (!isOwner || store.isOwner)" data-cy="member-reset-2fa" @click="resetTwoFactorOpen = true">{{ t('Reset two-factor', 'Restablecer') }}</UiBtn>
              </div>
              <p v-if="isMe" :class="hint">{{ t('Your own password and two-factor are in', 'Tu contraseña y tu verificación están en') }} <NuxtLink to="/account" class="font-normal text-brand-text hover:underline">{{ t('Account Settings', 'Ajustes de la Cuenta') }}</NuxtLink>.</p>
              <div v-else class="flex flex-wrap items-center gap-3 border-t border-line-row pt-4">
                <span class="flex-1 text-[14px] text-ink-700">{{ t('Forgot their password? Send them an email to set a new one.', '¿Ha olvidado la contraseña? Envíale un email para crear una nueva.') }}</span>
                <UiBtn data-cy="member-reset-password" :disabled="!!deletedAt" @click="resetPasswordOpen = true">{{ t('Send reset email', 'Enviar email') }}</UiBtn>
              </div>
            </section>

            <!-- Desactivar -->
            <section v-if="!isMe && !deletedAt" id="desactivar" aria-labelledby="h-desactivar" :class="card">
              <h2 id="h-desactivar" class="text-[16px] font-semibold text-ink-900">{{ t('Deactivate', 'Desactivar') }}</h2>
              <p class="text-[14px] text-ink-700">{{ t('For someone who has left. They can no longer sign in and leave the calendar, their seat is freed, and everything they did — appointments, notes, payments — is kept under their name. You can reactivate them later.', 'Para quien ya no trabaja aquí. No podrá entrar, deja el calendario y libera su plaza; todo lo que hizo (citas, notas, cobros) se conserva a su nombre. Puedes reactivarle más adelante.') }}</p>
              <button type="button" data-cy="member-deactivate" :disabled="isOwner && !store.isOwner" class="h-9 touch:h-11 self-start rounded-ctl border border-danger-border bg-surface px-4 text-[14px] font-normal text-danger-text hover:bg-danger-bg disabled:opacity-50" @click="deactivateOpen = true">{{ t(`Deactivate ${form.full_name}`, `Desactivar a ${form.full_name}`) }}</button>
            </section>
          </main>
        </div>
      </div>
    </div>

    <div
      v-if="dirty"
      role="region"
      :aria-label="t('Unsaved changes', 'Cambios sin guardar')"
      data-cy="member-save-bar"
      class="absolute bottom-6 left-1/2 flex w-[min(720px,calc(100%-32px))] -translate-x-1/2 items-center gap-2.5 rounded-card bg-ink-900 py-3 pl-5 pr-3 text-surface-page shadow-popover"
    >
      <span class="flex-1 text-[14px] font-normal">{{ t('Unsaved changes', 'Cambios sin guardar') }}</span>
      <button type="button" data-cy="member-discard" class="h-9 touch:h-11 rounded-ctl border border-surface-page/30 px-3.5 text-[14px] font-normal" @click="discard">{{ t('Discard', 'Descartar') }}</button>
      <UiBtn variant="primary" data-cy="member-save" :disabled="saving" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios') }}</UiBtn>
    </div>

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
        <p class="text-[14px] text-ink-500">{{ t('They are signed out and cannot sign in again. Everything they did is kept.', 'Se cierra su sesión y no podrá volver a entrar. Todo lo que hizo se conserva.') }}</p>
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
    <UiConfirmDialog
      v-if="leaveOpen"
      :title="t('Leave without saving?', '¿Salir sin guardar?')"
      :confirm-label="t('Leave', 'Salir')"
      :cancel-label="t('Stay', 'Quedarme')"
      @confirm="leaveAnyway"
      @cancel="stayHere"
    >
      <p class="text-[14px] text-ink-500">{{ t('Your changes to this person will be lost.', 'Se perderán los cambios en esta persona.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
