<script setup lang="ts">
import type { UiLanguage } from '~/utils/uiLanguage'
import { hasBusinessHoursConfigured, practitionerHoursAt, type BusinessHours, type LocationHours } from '~/utils/businessHours'
import { CALENDAR_PALETTE, isPaletteColor } from '~/utils/calendarPalette'
import { formatTime } from '~/utils/billing'

// "Mi cuenta": the signed-in person's own page. «Lujo y simplicidad», canvas
// «Ajustes 11» (19 Dec 2026), proposal B: three tabs of hairline rows, the
// name on the left and the value beside it, help in an «i».
//
//   Tú                 photo, name, login email, role and clinics; Tu agenda
//                      (practitioners only: calendar colour, hours, online
//                      booking); Preferencias (language, weekly summary)
//   Seguridad          password, two-step login, sessions -- and, at the
//                      end, removing your own access
//   Asistentes de IA   the assistants connected to QuiroFlow, for a role
//                      allowed to connect them
//
// Everything saves as it changes, like the rest of Ajustes: the name when the
// box is left, the colour and the language when chosen. The password is
// changed in a dialog, two-step login is set up in a side panel, and the two
// consequential actions ask in an in-app dialog rather than window.confirm().
//
// The theme is not here: the switch beside the account menu in the top bar
// sets it (and saves it -- see AppThemeToggle).

const supabase = useSupabaseClient()
const authPasswordError = useAuthPasswordError()
const user = useSupabaseUser()
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const { can } = usePermission()
const { preference: langPreference, setPreference: setLangPreference } = useLang()
const t = useT()
const { formatLongDate, formatShortDate } = useDates()
const { showToast } = useToast()
const twoFactor = useTwoFactor()

// --- Tabs, kept in the address so a link can open Seguridad ------------------
type Tab = 'you' | 'security' | 'assistants'
const tabs = computed(() => [
  { key: 'you' as Tab, label: t('You', 'Tú') },
  { key: 'security' as Tab, label: t('Security', 'Seguridad') },
  // Hidden from a role that cannot connect one: nothing there to use.
  ...(can('ai_assistants') ? [{ key: 'assistants' as Tab, label: t('AI assistants', 'Asistentes de IA') }] : []),
])
const tab = computed<Tab>(() => {
  const asked = route.query.tab
  return tabs.value.some((x) => x.key === asked) ? (asked as Tab) : 'you'
})
function chooseTab(key: Tab) {
  router.replace({ query: { ...route.query, tab: key === 'you' ? undefined : key } })
}

// --- Saved as it changes ----------------------------------------------------------
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
async function saveMine(patch: { full_name?: string; color?: string; language_preference?: string }): Promise<boolean> {
  if (!store.teamMember) return false
  saveState.value = 'saving'
  const { error } = await supabase.from('team_members').update(patch).eq('id', store.teamMember.id)
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    return false
  }
  if (patch.full_name !== undefined || patch.color !== undefined) invalidateTeamDirectory()
  saveState.value = 'saved'
  return true
}

// The owner's weekly summary (server/utils/weeklyDigest.ts): their own
// staff_push_preferences row, which the app's Avisos also writes. Only this
// one column, so the push choices made in the app are left alone.
const weeklyDigest = ref(true)
const digestLoading = ref(true)
async function loadDigest() {
  if (!store.teamMember?.id) return
  const { data } = await supabase.from('staff_push_preferences').select('weekly_digest').eq('team_member_id', store.teamMember.id).maybeSingle()
  weeklyDigest.value = (data as { weekly_digest: boolean } | null)?.weekly_digest ?? true
  digestLoading.value = false
}
watch(() => store.teamMember?.id, loadDigest, { immediate: true })
async function toggleDigest() {
  if (!store.teamMember?.id || !store.accountId) return
  const next = !weeklyDigest.value
  weeklyDigest.value = next
  saveState.value = 'saving'
  const id = store.teamMember.id
  const { data: existing } = await supabase.from('staff_push_preferences').select('team_member_id').eq('team_member_id', id).maybeSingle()
  const { error } = existing
    ? await supabase.from('staff_push_preferences').update({ weekly_digest: next, updated_at: new Date().toISOString() }).eq('team_member_id', id)
    : await supabase.from('staff_push_preferences').insert({ team_member_id: id, account_id: store.accountId, weekly_digest: next })
  if (error) {
    weeklyDigest.value = !next
    saveState.value = 'error'
    showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    return
  }
  saveState.value = 'saved'
}

// --- What the store does not carry, loaded for this page -----------------------
interface Me {
  is_practitioner: boolean
  online_booking_enabled: boolean
  business_hours: BusinessHours | null
  role_id: string | null
}
const me = ref<Me | null>(null)
const roleName = ref<string | null>(null)
const myClinicIds = ref<string[]>([])
// Their week at each clinic, where one has been set (team_member_clinics.business_hours).
const myLocations = ref<LocationHours[]>([])
const ownerCount = ref<number | null>(null)
const twoFactorSince = ref<string | null>(null)
const twoFactorEnabled = ref<boolean | null>(null)

async function loadMe() {
  const tm = store.teamMember
  if (!tm) return
  const [{ data: row }, { data: memberClinics }, owners] = await Promise.all([
    supabase.from('team_members').select('is_practitioner, online_booking_enabled, business_hours, role_id').eq('id', tm.id).maybeSingle(),
    supabase.from('team_member_clinics').select('clinic_id, business_hours').eq('team_member_id', tm.id),
    tm.is_owner
      ? supabase.from('team_members').select('id', { count: 'exact', head: true }).eq('account_id', tm.account_id).eq('is_owner', true).is('deleted_at', null)
      : Promise.resolve({ count: null }),
  ])
  me.value = row ? { ...row, business_hours: (row.business_hours as BusinessHours | null) ?? null } : null
  myClinicIds.value = (memberClinics ?? []).map((c) => c.clinic_id)
  myLocations.value = (memberClinics ?? []).map((c) => ({ clinic_id: c.clinic_id, business_hours: (c.business_hours as BusinessHours | null) ?? null }))
  ownerCount.value = owners.count ?? null
  if (row?.role_id) {
    const { data: role } = await supabase.from('account_roles').select('name').eq('id', row.role_id).maybeSingle()
    roleName.value = role?.name ?? null
  }
}

// Set once the page has mounted and loaded what it shows: until then the
// server-rendered markup is on screen but not yet interactive.
const ready = ref(false)
// useSupabaseUser() gives the session's token claims, which carry the email
// but not last_sign_in_at -- that comes from the auth user itself.
const lastSignInAt = ref<string | null>(null)

onMounted(async () => {
  await Promise.all([
    loadMe(),
    twoFactor.isEnabled().then((on) => (twoFactorEnabled.value = on)),
    twoFactor.enabledSince().then((at) => (twoFactorSince.value = at)),
    supabase.auth.getUser().then(({ data }) => (lastSignInAt.value = data.user?.last_sign_in_at ?? null)),
  ])
  ready.value = true
})
watch(
  () => store.teamMember?.id,
  (id, prev) => {
    if (id && id !== prev) loadMe()
  },
)

const isPractitioner = computed(() => !!me.value?.is_practitioner)

// Custom roles have their own names; the three built-in ones read as the
// account menu reads them.
const roleLabel = computed(() => {
  if (roleName.value) return displayRoleName(roleName.value, t)
  const tm = store.teamMember
  if (tm?.is_owner) return t('Owner', 'Propietario')
  if (tm?.role === 'front_desk') return t('Front Desk', 'Recepción')
  return t('Practitioner', 'Profesional')
})
// Clinics this person is assigned to. Nobody assigned to a specific clinic
// works across all of them, which is what the calendar assumes too.
const clinicNames = computed(() => {
  const mine = store.clinics.filter((c) => myClinicIds.value.includes(c.id))
  return (mine.length ? mine : store.clinics).map((c) => c.name)
})

// --- Tú: name and photo -----------------------------------------------------------
const fullName = ref('')
const color = ref('')
watch(
  () => store.teamMember,
  (tm) => {
    if (!tm) return
    fullName.value = tm.full_name
    color.value = tm.color
  },
  { immediate: true },
)

async function saveName() {
  const tm = store.teamMember
  if (!tm) return
  const name = fullName.value.trim()
  if (name === tm.full_name) return
  if (!name) {
    showToast(t('Your name cannot be empty.', 'Tu nombre no puede quedar vacío.'), 'error')
    fullName.value = tm.full_name
    return
  }
  if (await saveMine({ full_name: name })) {
    tm.full_name = name
    fullName.value = name
  } else {
    fullName.value = tm.full_name
  }
}

const initials = computed(
  () =>
    fullName.value
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?',
)
const photo = ref<{ pick: () => void } | null>(null)

// --- Tu agenda: colour, hours, online booking -------------------------------------
// The colour is a dropdown with its dot; the palette opens under it. A preset
// saves and closes; the system picker of «Personalizado» sends a colour per
// drag, so those wait for it to settle.
const colorOpen = ref(false)
const colorRoot = ref<HTMLElement | null>(null)
const colorName = computed(() => {
  const c = CALENDAR_PALETTE.find((p) => p.hex.toLowerCase() === color.value.toLowerCase())
  return c ? t(c.en, c.es) : t('Custom', 'Personalizado')
})
let colorTimer: ReturnType<typeof setTimeout> | undefined
function chooseColor(value: string) {
  color.value = value
  clearTimeout(colorTimer)
  if (isPaletteColor(value)) {
    colorOpen.value = false
    void saveColor()
  } else {
    colorTimer = setTimeout(saveColor, 500)
  }
}
async function saveColor() {
  const tm = store.teamMember
  if (!tm || color.value === tm.color) return
  const value = color.value
  if (await saveMine({ color: value })) tm.color = value
  else color.value = tm.color
}
function onColorPointer(event: PointerEvent) {
  if (colorOpen.value && !colorRoot.value?.contains(event.target as Node)) colorOpen.value = false
}
function onColorKey(event: KeyboardEvent) {
  if (colorOpen.value && event.key === 'Escape') colorOpen.value = false
}
onMounted(() => {
  document.addEventListener('pointerdown', onColorPointer)
  document.addEventListener('keydown', onColorKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onColorPointer)
  document.removeEventListener('keydown', onColorKey)
  clearTimeout(colorTimer)
  void saveColor()
})

// Working hours in one line. This person's own when an owner has set them;
// otherwise they follow the clinic's, as the calendar does
// (practitionerWindowsForDay).
const lowercaseDays = computed(() => langPreference.value === 'es' || langPreference.value === 'pt')
const ownHours = computed(() => hasBusinessHoursConfigured(me.value?.business_hours))
const hoursSource = computed<BusinessHours | null>(() => (ownHours.value ? (me.value?.business_hours ?? null) : (store.currentClinic?.business_hours ?? null)))
const hoursWords = computed(() => weekHoursInWords(hoursSource.value, t, lowercaseDays.value))
// Somebody at more than one clinic with a week set for any of them works
// different hours at each: one line per clinic, read the way booking and the
// calendar read it (practitionerHoursAt). Everybody else sees the one week.
const hoursPerClinic = computed(() => {
  const mine = store.clinics.filter((c) => myClinicIds.value.includes(c.id))
  if (mine.length < 2 || !myLocations.value.some((l) => hasBusinessHoursConfigured(l.business_hours))) return []
  return mine.map((c) => ({
    id: c.id,
    name: c.name,
    words: weekHoursInWords(practitionerHoursAt(c.id, c.business_hours as BusinessHours | null, me.value?.business_hours, myLocations.value), t, lowercaseDays.value),
  }))
})

// --- Preferencias: language applies at once ------------------------------------
const LANGUAGES = UI_LANGUAGES
async function chooseLanguage(value: UiLanguage) {
  if (!store.teamMember || langPreference.value === value) return
  const previous = langPreference.value
  setLangPreference(value)
  // The page switched language at once; a refused save switched it back on
  // the next load without a word.
  if (!(await saveMine({ language_preference: value }))) {
    setLangPreference(previous)
    return
  }
  store.teamMember.language_preference = value
}

// --- Seguridad --------------------------------------------------------------
const lastSignIn = computed(() => {
  const at = lastSignInAt.value
  if (!at) return null
  const d = new Date(at)
  const time = formatTime(d)
  return d.toDateString() === new Date().toDateString()
    ? t(`Last sign-in today, ${time}`, `Último inicio de sesión hoy, ${time}`)
    : t(`Last sign-in ${formatShortDate(d)}, ${time}`, `Último inicio de sesión el ${formatShortDate(d)}, ${time}`)
})

// The password: «Cambiar» opens a dialog with the two fields.
const passwordOpen = ref(false)
const newPassword = ref('')
const confirmPassword = ref('')
const savingPassword = ref(false)
const passwordsMatch = computed(() => newPassword.value.length > 0 && newPassword.value === confirmPassword.value)
function closePassword() {
  passwordOpen.value = false
  newPassword.value = ''
  confirmPassword.value = ''
}
async function changePassword() {
  if (newPassword.value.length < 8) {
    showToast(t('Password must be at least 8 characters.', 'La contraseña debe tener al menos 8 caracteres.'), 'error')
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    showToast(t('Passwords do not match.', 'Las contraseñas no coinciden.'), 'error')
    return
  }
  savingPassword.value = true
  const { error } = await supabase.auth.updateUser({ password: newPassword.value })
  savingPassword.value = false
  if (error) {
    showToast(authPasswordError(error), 'error')
    return
  }
  closePassword()
  showToast(t('Password updated.', 'Contraseña actualizada.'))
}

// Two-step login. Each person sets it up on their own login, in a side panel;
// a clinic can also require it of everyone (Settings > Team), in which case
// it stays on here.
const settingUpTwoFactor = ref(false)
const confirmingTwoFactorOff = ref(false)
const removingTwoFactor = ref(false)
async function onTwoFactorEnabled() {
  settingUpTwoFactor.value = false
  twoFactorEnabled.value = true
  twoFactorSince.value = await twoFactor.enabledSince()
  showToast(t('Two-factor authentication is on.', 'La verificación en dos pasos está activada.'))
}
async function removeTwoFactor() {
  removingTwoFactor.value = true
  const failure = await twoFactor.remove()
  removingTwoFactor.value = false
  confirmingTwoFactorOff.value = false
  if (failure) {
    showToast(failure, 'error')
    return
  }
  twoFactorEnabled.value = false
  twoFactorSince.value = null
  showToast(t('Two-factor authentication is off.', 'La verificación en dos pasos está desactivada.'))
}

// "Left it signed in on the front-desk iPad": every session but this one.
const signingOutOthers = ref(false)
const signedOutOthers = ref(false)
async function signOutOthers() {
  signingOutOthers.value = true
  const { error } = await supabase.auth.signOut({ scope: 'others' })
  signingOutOthers.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  signedOutOthers.value = true
  showToast(t('Signed out of your other devices.', 'Sesión cerrada en tus otros dispositivos.'))
}

// --- Removing your own access ---------------------------------------------------
// The server refuses the last owner (/api/account/delete). The page knows that
// before the click, so it says so instead of failing after a confirmation.
const soleOwner = computed(() => !!store.teamMember?.is_owner && ownerCount.value !== null && ownerCount.value <= 1)
const confirmingDelete = ref(false)
const { forgetCurrent: forgetCurrentLogin } = useSavedLogins()
const deletingAccount = ref(false)
async function deleteAccount() {
  deletingAccount.value = true
  try {
    await $fetch('/api/account/delete', { method: 'POST' })
  } catch (err: any) {
    deletingAccount.value = false
    confirmingDelete.value = false
    showToast(err?.data?.statusMessage ?? t('Could not remove your access.', 'No se pudo eliminar tu acceso.'), 'error')
    return
  }
  // Off this browser's kept accounts too (composables/useSavedLogins.ts).
  await forgetCurrentLogin()
  await supabase.auth.signOut({ scope: 'local' })
  // Same as the account menu's Sign out: the claims can outlive the session,
  // and the store would otherwise still hold the access just removed.
  user.value = null
  store.reset()
  await navigateTo('/login')
}

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const group = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
const hint = 'text-[14px] text-ink-500'
const value = 'min-w-0 flex-1 text-[14.5px] text-ink-900'
const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900'
const quietBtn = 'inline-flex h-[34px] shrink-0 items-center rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:cursor-not-allowed disabled:hover:bg-transparent touch:h-11'
const chevron = 'pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted'
</script>

<template>
  <div class="flex h-full flex-col" data-cy="account-page" :data-ready="ready ? 'true' : 'false'">
    <UiPageHeader :title="t('My account', 'Mi cuenta')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <!-- The tabs, drawn as the Ajustes pages draw their group -->
        <nav :aria-label="t('My account', 'Mi cuenta')" class="-mx-4 overflow-x-auto px-4 sm:-mx-6 sm:px-6">
          <div role="tablist" class="flex min-w-max gap-7 border-b border-line-divider">
            <button
              v-for="x in tabs"
              :key="x.key"
              type="button"
              role="tab"
              :aria-selected="tab === x.key"
              :data-cy="`account-tab-${x.key}`"
              class="relative -mb-px whitespace-nowrap border-b-2 pb-3 pt-1 text-[14px] transition-colors touch:pb-4"
              :class="tab === x.key ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
              @click="chooseTab(x.key)"
            >
              {{ x.label }}
            </button>
          </div>
        </nav>

        <div role="tabpanel" class="flex min-w-0 max-w-[760px] flex-1 flex-col gap-9">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('My account', 'Mi cuenta') }}</h2>
            <UiInfoTip :text="t('Your details, your preferences and your access. They only affect you.', 'Tus datos, tus preferencias y tu acceso. Solo te afectan a ti.')" />
          </header>

          <!-- ── Tú ─────────────────────────────────────────────── -->
          <template v-if="tab === 'you'">
            <section aria-labelledby="h-tu" data-cy="account-you">
              <h3 id="h-tu" :class="group">{{ t('You', 'Tú') }}</h3>
              <div class="border-b border-line-row">
                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Photo', 'Foto') }}
                    <UiInfoTip :text="t('It shows in the sidebar and, if you see patients, on online booking.', 'Sale en la barra lateral y, si atiendes citas, en la reserva online.')" />
                  </span>
                  <span v-if="store.teamMember" class="flex flex-1 items-center gap-2">
                    <SettingsTeamMemberPhotoUpload
                      ref="photo"
                      :account-id="store.accountId!"
                      :team-member-id="store.teamMember.id"
                      :photo-storage-path="store.teamMember.photo_storage_path"
                      :initials="initials"
                      :color="color"
                      :size="40"
                      @uploaded="store.load()"
                      @failed="(m) => showToast(t(`Could not change your photo: ${m}`, `No se pudo cambiar tu foto: ${m}`), 'error', 8000)"
                    />
                    <button type="button" :class="quietBtn" data-cy="account-photo-change" @click="photo?.pick()">{{ t('Change', 'Cambiar') }}</button>
                  </span>
                </div>
                <div :class="row">
                  <label for="account-name" :class="labelCol">{{ t('Name', 'Nombre') }}</label>
                  <span class="min-w-0 flex-1">
                    <input id="account-name" v-model="fullName" data-cy="account-name" type="text" autocomplete="name" :class="inputClass" class="max-w-[320px]" @change="saveName" />
                  </span>
                </div>
                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Login email', 'Correo de acceso') }}
                    <UiInfoTip :text="t(`It's what you sign in with, so it isn't changed here. To change it, write to hola@quiroflow.com.`, 'Es tu usuario para entrar, así que no se cambia aquí. Para cambiarlo, escribe a hola@quiroflow.com.')" />
                  </span>
                  <span :class="value" class="break-all" data-cy="account-email">{{ user?.email }}</span>
                </div>
                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Role and clinics', 'Rol y clínicas') }}
                    <UiInfoTip :text="t('An owner assigns them in Settings › Team.', 'Los asigna una persona propietaria en Ajustes › Equipo.')" />
                  </span>
                  <span :class="value">
                    <span data-cy="account-role">{{ roleLabel }}</span>
                    <span :class="hint" data-cy="account-clinics"><span v-for="c in clinicNames" :key="c"> · {{ c }}</span></span>
                  </span>
                </div>
              </div>
            </section>

            <section v-if="isPractitioner" aria-labelledby="h-agenda" data-cy="account-schedule">
              <h3 id="h-agenda" :class="group">
                {{ t('Your schedule', 'Tu agenda') }}
                <UiInfoTip :text="t('Only if you see patients. How you show on the calendar and when you can be booked.', 'Solo si atiendes citas. Cómo apareces en el calendario y cuándo se te puede reservar.')" />
              </h3>
              <div class="border-b border-line-row">
                <div :class="row">
                  <span :class="labelCol">{{ t('Colour on the calendar', 'Color en el calendario') }}</span>
                  <span ref="colorRoot" class="relative min-w-0 flex-1">
                    <button
                      type="button"
                      :class="inputClass"
                      class="relative flex max-w-[220px] items-center gap-2 pr-8 text-left"
                      :aria-expanded="colorOpen"
                      aria-haspopup="dialog"
                      data-cy="account-color"
                      @click="colorOpen = !colorOpen"
                    >
                      <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ background: color }" aria-hidden="true" />
                      <span class="truncate" data-cy="account-color-name">{{ colorName }}</span>
                      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" :class="chevron"><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
                    </button>
                    <div v-if="colorOpen" class="absolute left-0 top-full z-20 mt-1 rounded-card border border-line bg-surface p-3 shadow-popover" data-cy="account-palette">
                      <CalendarColorPicker :model-value="color" :label="t('Colour on the calendar', 'Color en el calendario')" @update:model-value="chooseColor" />
                    </div>
                  </span>
                </div>
                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Hours', 'Horario') }}
                    <UiInfoTip :text="t('An owner changes it in Settings › Team.', 'Lo cambia una persona propietaria en Ajustes › Equipo.')" />
                  </span>
                  <span :class="value" class="flex flex-col gap-1" data-cy="account-hours">
                    <template v-if="hoursPerClinic.length">
                      <span v-for="c in hoursPerClinic" :key="c.id" data-cy="account-hours-clinic">
                        <span :class="hint">{{ c.name }} · </span>{{ c.words || t('Not working', 'No trabaja') }}
                      </span>
                    </template>
                    <span v-else-if="hoursWords">
                      {{ hoursWords }}<span v-if="!ownHours" :class="hint"> · {{ t("the clinic's hours", 'el horario de la clínica') }}</span>
                    </span>
                    <span v-else :class="hint">{{ t('No hours set yet, for you or the clinic.', 'Aún no hay horario, ni tuyo ni de la clínica.') }}</span>
                  </span>
                </div>
                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Online booking', 'Reserva online') }}
                    <UiInfoTip :text="t('An owner turns it on or off in Settings › Team.', 'Lo enciende o apaga una persona propietaria en Ajustes › Equipo.')" />
                  </span>
                  <span class="flex min-w-0 flex-1 items-center gap-2 text-[14.5px]" data-cy="account-online-booking" :data-on="me?.online_booking_enabled ? 'true' : 'false'">
                    <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="me?.online_booking_enabled ? 'bg-ink-900' : 'bg-ink-faint3'" aria-hidden="true" />
                    <span :class="me?.online_booking_enabled ? 'text-ink-900' : 'text-ink-500'">
                      {{ me?.online_booking_enabled ? t('Patients can book you online, within your hours', 'Pueden reservarte online, en tu horario') : t("Patients can't book you online", 'No pueden reservarte online') }}
                    </span>
                  </span>
                </div>
              </div>
            </section>

            <section aria-labelledby="h-prefs">
              <h3 id="h-prefs" :class="group">{{ t('Preferences', 'Preferencias') }}</h3>
              <div class="border-b border-line-row">
                <div :class="row">
                  <span :class="labelCol">
                    <label for="account-language">{{ t('Language', 'Idioma') }}</label>
                    <UiInfoTip :text="t('Applies at once, and only to you.', 'Se aplica al momento y solo a ti.')" />
                  </span>
                  <span class="min-w-0 flex-1">
                    <select
                      id="account-language"
                      :value="langPreference"
                      data-cy="account-language"
                      :class="inputClass"
                      class="max-w-[220px]"
                      @change="chooseLanguage(($event.target as HTMLSelectElement).value as UiLanguage)"
                    >
                      <option v-for="opt in LANGUAGES" :key="opt.value" :value="opt.value" :lang="opt.value">{{ opt.label }}</option>
                    </select>
                  </span>
                </div>
                <div v-if="store.isOwner" :class="row" data-cy="account-weekly-digest">
                  <span :class="labelCol">
                    <span id="account-digest-label">{{ t('Weekly summary', 'Resumen semanal') }}</span>
                    <UiInfoTip :text="t(`Last week's takings and payments, visits, no-shows and new patients.`, 'Lo cobrado y los pagos, las visitas, quién no vino y los pacientes nuevos de la semana pasada.')" />
                  </span>
                  <span class="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      data-cy="account-weekly-digest-toggle"
                      :aria-checked="weeklyDigest"
                      aria-labelledby="account-digest-label"
                      :disabled="digestLoading"
                      class="relative h-[26px] w-11 shrink-0 rounded-full disabled:opacity-50"
                      :class="weeklyDigest ? 'bg-ink-900' : 'bg-toggle-off'"
                      @click="toggleDigest"
                    >
                      <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="weeklyDigest ? 'translate-x-[18px]' : 'translate-x-0'" />
                    </button>
                    <span :class="hint">{{ t('Every Monday at 8:00, by email', 'Cada lunes a las 8:00, por correo') }}</span>
                  </span>
                </div>
              </div>
            </section>
          </template>

          <!-- ── Seguridad ──────────────────────────────────────── -->
          <template v-else-if="tab === 'security'">
            <section aria-labelledby="h-seg" data-cy="account-security">
              <h3 id="h-seg" :class="group">{{ t('Security', 'Seguridad') }}</h3>
              <div class="border-b border-line-row">
                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Password', 'Contraseña') }}
                    <UiInfoTip :text="t('At least 8 characters, and not one that has appeared in known breaches.', 'Al menos 8 caracteres, y que no aparezca en filtraciones conocidas.')" />
                  </span>
                  <span class="flex min-w-0 flex-1 items-center gap-3">
                    <span class="flex-1 tracking-[.2em] text-ink-900" aria-hidden="true">••••••••</span>
                    <button type="button" :class="quietBtn" data-cy="account-password-open" @click="passwordOpen = true">{{ t('Change', 'Cambiar') }}</button>
                  </span>
                </div>

                <div :class="row" data-testid="two-factor-card" :data-on="twoFactorEnabled === null ? undefined : twoFactorEnabled ? 'true' : 'false'">
                  <span :class="labelCol">
                    {{ t('Two-factor authentication', 'Verificación en dos pasos') }}
                    <UiInfoTip :text="t('Asks for a 6-digit code from an authenticator app every time you sign in, so a stolen password is not enough.', 'Pide un código de 6 dígitos de una app de autenticación cada vez que inicias sesión, para que una contraseña robada no baste.')" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <UiSkeleton v-if="twoFactorEnabled === null" class="h-4 w-28 rounded-ctlSm" />
                    <span v-else class="flex flex-1 items-center gap-2 text-[14.5px]" data-cy="account-two-factor-status">
                      <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="twoFactorEnabled ? 'bg-ink-900' : 'bg-ink-faint3'" aria-hidden="true" />
                      <span v-if="twoFactorEnabled" class="text-ink-900">
                        {{ twoFactorSince ? t(`On since ${formatLongDate(twoFactorSince)}`, `Activada desde el ${formatLongDate(twoFactorSince)}`) : t('On', 'Activada') }}
                      </span>
                      <span v-else class="text-ink-500">{{ t('Off', 'Desactivada') }}</span>
                    </span>
                    <span v-if="twoFactorEnabled && store.requireTwoFactor" :class="hint" data-cy="account-two-factor-required">{{ t('Your clinic requires it', 'Tu clínica la exige') }}</span>
                    <button v-else-if="twoFactorEnabled" type="button" :class="quietBtn" data-cy="account-two-factor-off" @click="confirmingTwoFactorOff = true">{{ t('Turn off', 'Desactivar') }}</button>
                    <UiBtn v-else-if="twoFactorEnabled === false" data-cy="account-two-factor-on" @click="settingUpTwoFactor = true">{{ t('Turn on', 'Activar') }}</UiBtn>
                  </span>
                </div>

                <div :class="row">
                  <span :class="labelCol">
                    {{ t('Sessions', 'Sesiones') }}
                    <UiInfoTip :text="t('Left yourself signed in on the front-desk iPad? Sign out everywhere except here.', '¿Dejaste la sesión abierta en el iPad de recepción? Ciérrala en todos menos en este.')" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <span class="flex-1 text-[14.5px] text-ink-900" data-cy="account-last-sign-in">{{ lastSignIn }}</span>
                    <button type="button" :class="quietBtn" data-cy="account-sign-out-others" :disabled="signingOutOthers || signedOutOthers" @click="signOutOthers">
                      {{ signedOutOthers ? t('Signed out', 'Sesiones cerradas') : signingOutOthers ? t('Signing out…', 'Cerrando…') : t('Sign out the others', 'Cerrar las demás') }}
                    </button>
                  </span>
                </div>
              </div>
            </section>

            <!-- Removing your own access: a red link at the end, asked in a dialog -->
            <section :aria-label="t('Remove my access', 'Eliminar mi acceso')" data-cy="account-remove-access" class="flex flex-col gap-2">
              <span class="flex items-center gap-1">
                <button
                  type="button"
                  data-cy="account-remove-access-open"
                  :disabled="soleOwner"
                  class="text-[14px] text-danger-text hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline"
                  @click="confirmingDelete = true"
                >
                  {{ t('Remove my access…', 'Eliminar mi acceso…') }}
                </button>
                <UiInfoTip :text="t(`Your login stops working and you're signed out of QuiroFlow. Your name stays on the appointments, payments and records that already exist.`, 'Tu usuario deja de funcionar y sales de QuiroFlow. Tu nombre se queda en las citas, cobros y registros que ya existen.')" />
              </span>
              <p v-if="soleOwner" :class="hint" data-cy="account-sole-owner">
                {{ t("You're the only owner. Make someone else an owner in Settings › Team first. To close the whole clinic account, write to", 'Eres la única persona propietaria. Nombra a otra en Ajustes › Equipo antes. Para cerrar la cuenta de la clínica entera, escribe a') }}
                <a href="mailto:hola@quiroflow.com" class="text-ink-900 underline underline-offset-2">hola@quiroflow.com</a>.
              </p>
            </section>
          </template>

          <!-- ── Asistentes de IA ───────────────────────────────── -->
          <AccountAiAssistants v-else-if="tab === 'assistants'" />
        </div>
      </div>
    </div>

    <SettingsSaveState :state="saveState" />

    <UiModal v-if="passwordOpen" :title="t('Change your password', 'Cambiar tu contraseña')" size="sm" :busy="savingPassword" cy="account-password-dialog" @close="closePassword">
      <form class="flex flex-col gap-4 pb-5" data-cy="account-password-form" @submit.prevent="changePassword">
        <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
          {{ t('New password', 'Nueva contraseña') }}
          <input v-model="newPassword" data-cy="account-new-password" data-autofocus type="password" autocomplete="new-password" required minlength="8" :class="inputClass" />
        </label>
        <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
          {{ t('Repeat it', 'Repítela') }}
          <input v-model="confirmPassword" data-cy="account-confirm-password" type="password" autocomplete="new-password" required minlength="8" :class="inputClass" />
        </label>
        <p v-if="confirmPassword" class="-mt-1 text-[13px]" :class="passwordsMatch ? 'text-ink-500' : 'text-danger-text'">
          {{ passwordsMatch ? t('They match', 'Coinciden') : t("They don't match yet", 'Aún no coinciden') }}
        </p>
        <div class="flex justify-end gap-2 pt-1">
          <UiBtn type="button" :disabled="savingPassword" @click="closePassword">{{ t('Cancel', 'Cancelar') }}</UiBtn>
          <UiBtn type="submit" variant="primary" data-cy="account-password-submit" :disabled="savingPassword">{{ savingPassword ? t('Saving…', 'Guardando…') : t('Change password', 'Cambiar contraseña') }}</UiBtn>
        </div>
      </form>
    </UiModal>

    <AccountTwoFactorPanel v-if="settingUpTwoFactor" @enabled="onTwoFactorEnabled" @close="settingUpTwoFactor = false" />

    <UiConfirmDialog
      v-if="confirmingTwoFactorOff"
      :title="t('Turn off two-factor authentication?', '¿Desactivar la verificación en dos pasos?')"
      :confirm-label="t('Turn off', 'Desactivar')"
      :cancel-label="t('Keep it on', 'Mantenerla activada')"
      :busy="removingTwoFactor"
      @confirm="removeTwoFactor"
      @cancel="confirmingTwoFactorOff = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">
        {{ t("Signing in will only need your password. If someone gets hold of it, they'll be able to open your account and see patients' records.", 'Para entrar bastará tu contraseña. Si alguien la consigue, podrá abrir tu cuenta y ver los datos de los pacientes.') }}
      </p>
      <p class="text-[13px] text-ink-muted">{{ t('You can turn it back on from this page whenever you like.', 'Puedes volver a activarla cuando quieras desde esta página.') }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="confirmingDelete"
      tone="danger"
      :title="t('Remove your access to QuiroFlow?', '¿Eliminar tu acceso a QuiroFlow?')"
      :confirm-label="t('Remove my access', 'Eliminar mi acceso')"
      :cancel-label="t('No, go back', 'No, volver')"
      :confirm-word="t('DELETE', 'ELIMINAR')"
      :busy="deletingAccount"
      @confirm="deleteAccount"
      @cancel="confirmingDelete = false"
    >
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2" data-cy="account-remove-access-what">
        <div class="flex flex-col gap-1.5">
          <span class="text-[14px] font-medium text-ink-900">{{ t('Goes', 'Se va') }}</span>
          <span :class="hint">{{ t('Your login and your password', 'Tu usuario y tu contraseña') }}</span>
          <span :class="hint">{{ t('Your access from every device', 'Tu acceso desde todos tus dispositivos') }}</span>
          <span :class="hint">{{ t('The AI assistants you connected', 'Los asistentes de IA que conectaste') }}</span>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-[14px] font-medium text-ink-900">{{ t('Stays', 'Se queda') }}</span>
          <span :class="hint">{{ t('Your name on appointments, payments and notes', 'Tu nombre en citas, cobros y notas') }}</span>
          <span :class="hint">{{ t('The patients and the clinic', 'Los pacientes y la clínica') }}</span>
          <span :class="hint">{{ t('The activity log', 'El registro de actividad') }}</span>
        </div>
      </div>
    </UiConfirmDialog>
  </div>
</template>
