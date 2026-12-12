<script setup lang="ts">
import type { PatientAppFeature } from '../../utils/patientAppFeatures'
// The patient side of the app, with tabs. Mirrors layouts/practitioner.vue,
// including why the bar disappears rather than hides when the keyboard is
// up: a page that pads its own bottom by the keyboard height (the message
// composer) would otherwise land a tab-bar-sized gap above it.
const { keyboardHeight } = useKeyboardInset()
// Off on the home screen until there is a signed-in patient behind it (see
// pages/index.vue); the bottom inset is then padded here instead of by the bar.
const tabsVisible = usePatientTabsVisible()

// A patient's phone registers for push too, once there is a signed-in,
// linked patient (the tabs show exactly then). Only the staff layout used to,
// so no patient ever had a token: the clinic's replies, broadcasts and
// appointment pushes all reached nobody.
const { register: registerForPush } = usePushNotifications()
watch(tabsVisible, (on) => { if (on) registerForPush() }, { immediate: true })

// A tapped "Mis hábitos" reminder opens Cuidarme (its buttons, Hecho and
// En 15 min, are handled natively without opening anything).
const habitOpened = useHabitReminders().onOpened(() => navigateTo('/care'))
onBeforeUnmount(() => habitOpened.then((h) => h.remove()))

// "Mis hábitos" ring only while the phone is a patient's: the staff layout
// and every sign-out take them off it (useHabitReminders().clear), so they
// go back on here, from what this login saved, each time the patient side
// is entered with somebody signed in behind it.
const user = useSupabaseUser()
const { preference: lang } = useLang()
watch(
  () => [tabsVisible.value, user.value?.sub ?? user.value?.id ?? ''] as const,
  ([on, userId]) => { if (on && userId) scheduleStoredHabits(userId, lang.value) },
  { immediate: true },
)

// On an iPad the sections are a side menu instead of the tab bar (CSS, by
// width), headed by the patient's clinic.
const { items, isActive } = usePatientNav()
const { settings } = usePatientAppInfo()
const { brand } = useClinicBrand()
const t = useT()
// Family accounts (composables/useFamily.ts): whose record every patient
// screen shows. The banner says it on each one; the screens re-mount per
// person, so nothing of the last person's stays on screen.
const family = useFamily()
const personKey = computed(() => family.active.value?.patientId ?? 'me')
// The sections an admin-only link does not reach, wherever they are opened
// from (an old notification, a link in a message): said, not shown empty.
const route = useRoute()
const CLINICAL = ['/care', '/progress', '/messages', '/documents', '/exercises', '/learn']
const locked = computed(() => !family.canSeeClinical.value && CLINICAL.some((p) => route.path === p || route.path.startsWith(`${p}/`)))
// The parts the clinic turned off (Settings › App de pacientes ›
// Visibilidad), likewise when opened from a link: said, not shown.
const { features } = usePatientAppExtras()
const FEATURE_PATHS: [string, PatientAppFeature][] = [
  ['/care/habits', 'own_habits'],
  ['/care/habit', 'own_habits'],
  ['/care/progress', 'streak'],
  ['/care', 'care'],
  ['/exercises', 'exercises'],
  ['/learn', 'clinic_tips'],
  ['/progress', 'posture'],
  ['/messages', 'messages'],
  ['/documents', 'documents'],
]
const hiddenByClinic = computed(() => FEATURE_PATHS.some(([p, f]) => (route.path === p || route.path.startsWith(`${p}/`)) && !features.value[f]))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col md:flex-row" :style="tabsVisible ? undefined : 'padding-bottom: env(safe-area-inset-bottom)'">
    <AppSideNav
      v-if="tabsVisible"
      class="hidden md:flex"
      :items="items"
      :is-active="isActive"
      :title="brand?.name ?? settings.clinicName ?? t('Your clinic', 'Tu clínica')"
      :logo="brand?.logoUrl"
      :subtitle="t('Patient', 'Paciente')"
    />
    <!-- A flex column, and the keyed wrapper fills what the banner leaves:
         full-height screens (Messages, with its composer at the bottom) size
         themselves with h-full, which a plain block wrapper has no height
         for -- the composer then sat right under the last message. Taller
         screens still overflow the wrapper and scroll here as before. -->
    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <PatientActingBanner v-if="tabsVisible" />
      <!-- Settings › App de pacientes › Avisos: a strip along the top, and a
           window over everything when the app opens. -->
      <PatientAppBanners v-if="tabsVisible" shape="top" :booking-enabled="settings.bookingEnabled" />
      <PatientAppBanners v-if="tabsVisible" shape="modal" :booking-enabled="settings.bookingEnabled" />
      <div v-if="locked" class="p-4"><PatientClinicalLocked /></div>
      <div v-else-if="hiddenByClinic" class="p-4">
        <div class="rounded-card border border-line bg-surface px-5 py-8 text-center shadow-card" data-cy="patient-hidden-by-clinic">
          <p class="text-[14px] font-normal text-ink-900">{{ t('Not available', 'No disponible') }}</p>
          <p class="mx-auto mt-1.5 max-w-sm text-[13px] text-ink-muted">{{ t('Your clinic does not show this in the app.', 'Tu clínica no muestra esto en la app.') }}</p>
        </div>
      </div>
      <div v-else :key="personKey" class="flex min-h-0 flex-1 flex-col">
        <slot />
      </div>
    </div>
    <PatientTabBar v-if="tabsVisible && keyboardHeight === 0" class="md:hidden" />
    <!-- Where everything is, once, the first time Inicio is reached -->
    <PatientAppTour v-if="tabsVisible" />
  </div>
</template>
