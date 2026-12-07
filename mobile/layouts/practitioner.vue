<script setup lang="ts">
import { App } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { formatLongDate } from '../../utils/billing'

// Registered once here (not per-tab) so switching between My Day/Calendar/
// Patients/Inbox doesn't re-register a push token on every navigation.
const { register: registerForPush } = usePushNotifications()
onMounted(registerForPush)
// A patient's "Mis hábitos" are local notifications on this phone, scheduled
// by whoever used the patient side last -- the same person on a second login,
// or the same login crossing over from Account. Nothing on the server can
// stop them, so the staff side takes them off; layouts/patient.vue puts them
// back when the phone is a patient's again.
onMounted(() => useHabitReminders().clear())

// The clinic's own colours and logo are for its patients (useClinicBrand);
// the staff side is QuiroFlow's. Taken off while this layout is on screen and
// put back when it leaves, for the person who is both.
const clinicBrand = useClinicBrand()
onMounted(clinicBrand.hide)
onBeforeUnmount(clinicBrand.show)
// The Inbox tab's unread count, kept current from here for the whole app.
const { start: startInboxBadge } = useInboxUnread()
onMounted(startInboxBadge)
// The home-screen widget, whichever screen the app opens on, and again each
// time it comes back to the foreground (useStaffHomeWidget throttles).
// Privacy mode, switched on any screen, rewrites it at once.
const homeWidget = useStaffHomeWidget()
const { privacy } = usePrivacyMode()
watch(privacy, () => homeWidget.refresh({ force: true }))
let appState: PluginListenerHandle | null = null
onMounted(async () => {
  if (!Capacitor.isNativePlatform()) return
  appState = await App.addListener('appStateChange', ({ isActive }) => { if (isActive) homeWidget.refresh() })
})
onBeforeUnmount(() => appState?.remove())

// Hidden (not just covered) while the keyboard is up: with it gone, the
// page's slot fills the tab bar's space too, so a page like Inbox that pads
// its own bottom by the keyboard height (see PractitionerInbox.vue) lands
// its composer flush against the keyboard instead of leaving a tab-bar-sized
// gap above it.
const { keyboardHeight } = useKeyboardInset()

// On an iPad (md and up) the sections are a side menu instead of the tab bar.
// Chosen in CSS, so the phone is untouched and nothing swaps on load.
const { items, isActive } = useStaffNav()
const { context, loadFailed, retry, clinics } = usePractitionerContext()
watch(context, (ctx) => { if (ctx) homeWidget.refresh() }, { immediate: true })
// With more than one location, the side menu names the one the app is in.
const clinicName = computed(() => (clinics.value.length > 1 ? clinics.value.find((c) => c.id === context.value?.clinicId)?.name : null))
const t = useT()
const graceEndsOn = computed(() => (context.value?.graceEndsAt ? formatLongDate(context.value.graceEndsAt) : null))

// Team messages and help alerts, for whoever is signed in: one subscription
// for every staff screen, so an alert reaches a colleague wherever they are.
// Left behind on leaving the staff side (signing out, the reception kiosk), so
// the next person on the phone does not inherit it.
const { start: startTeamChat, stop: stopTeamChat } = useStaffTeamChat()
watch(
  () => (context.value ? `${context.value.accountId}:${context.value.teamMemberId}` : ''),
  () => startTeamChat(context.value ? { accountId: context.value.accountId, teamMemberId: context.value.teamMemberId } : null),
  { immediate: true },
)
onBeforeUnmount(stopTeamChat)
const initials = computed(() => (context.value?.fullName ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join(''))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col md:flex-row">
    <AppSideNav class="hidden md:flex" :items="items" :is-active="isActive" title="QuiroFlow" :subtitle="clinicName ?? t('Clinic team', 'Equipo de la clínica')">
      <template #footer>
        <NuxtLink v-if="context" to="/profile" class="flex items-center gap-2.5 rounded-ctl px-2 py-2 active:bg-surface-subtle short:px-0 short:py-1">
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[11.5px] font-semibold text-brand-text">{{ initials }}</span>
          <span class="min-w-0 truncate text-[13px] font-normal text-ink-900 short:sr-only">{{ context.fullName }}</span>
        </NuxtLink>
      </template>
    </AppSideNav>
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <!-- The team record or the role could not be read: say so, instead of
           screens that look empty because nothing loaded. -->
      <div v-if="loadFailed" class="flex shrink-0 items-center gap-2 border-b border-warning-border bg-warning-bg px-4 py-2 text-[13px] text-warning-text" role="status" data-cy="context-load-failed">
        <span class="min-w-0 flex-1">{{ t('Could not reach the clinic. Trying again…', 'No se ha podido conectar con la clínica. Reintentando…') }}</span>
        <button type="button" class="h-9 shrink-0 rounded-ctl px-2 font-normal" @click="retry">{{ t('Retry', 'Reintentar') }}</button>
      </div>
      <!-- The clinic has not paid: an ended trial in its grace week, or past it
           and read-only. Informational only, with no way to pay from here --
           the app does not sell subscriptions (store rules); the owner does
           that on the web, where the same notice carries the button. -->
      <div v-if="context?.readOnly" class="shrink-0 border-b border-danger-border bg-danger-bg px-4 py-2 text-[13px] text-danger-text" role="status" data-cy="read-only-banner">
        {{ t('The clinic account is read-only: you can see everything, but changes are not saved. Talk to the account owner.', 'La cuenta de la clínica está en modo solo lectura: puedes consultar todo, pero los cambios no se guardan. Habla con la persona titular de la cuenta.') }}
      </div>
      <div v-else-if="graceEndsOn" class="shrink-0 border-b border-warning-border bg-warning-bg px-4 py-2 text-[13px] text-warning-text" role="status" data-cy="grace-banner">
        {{ t(`The clinic's free trial has ended. From ${graceEndsOn} the account becomes read-only. Talk to the account owner.`, `La prueba gratuita de la clínica ha terminado. Desde el ${graceEndsOn} la cuenta pasará a solo lectura. Habla con la persona titular de la cuenta.`) }}
      </div>
      <!-- A colleague needs help: above every staff screen until answered. -->
      <StaffAlertBanner />
      <div class="min-h-0 min-w-0 flex-1">
        <slot />
      </div>
    </div>
    <AppTabBar v-if="keyboardHeight === 0" class="md:hidden" />
    <AppToastHost />
  </div>
</template>
