<script setup lang="ts">
// The top bar's "+": the things a front desk starts from anywhere, as
// PracticeHub's "+" does -- a new appointment, a new patient and a new
// receipt -- without first going to the calendar, the patient list or a
// patient's record.
//
// One "+" on every screen, the calendar included (5 Dec 2026, canvas
// WpY2444XemkX7Rz3JaokXj): the calendar's own "+ Nueva cita" was taken out of
// its toolbar for it. "Nueva cita" opens the calendar's panel in place when
// the calendar is on screen (useNewAppointmentHandler), and anywhere else goes
// to /calendar?new=1, which opens the same panel when the calendar loads.
//
// Each entry is offered only to someone who could finish it: booking needs a
// calendar that is not read-only, a patient needs the patient list, and a
// receipt needs billing_access, the permission /billing/new is behind
// (utils/routePermissions.ts).
const t = useT()
const { can, scope, restricted } = usePermission()
const { handler: calendarNewAppointment } = useNewAppointmentHandler()

const canBook = computed(() => scope('calendar_scope') !== 'none' && !restricted('calendar_read_only'))
const canPatient = computed(() => scope('patients_scope') !== 'none')
const canReceipt = computed(() => can('billing_access'))

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)

const patientOpen = ref(false)
const receiptOpen = ref(false)

function newAppointment() {
  open.value = false
  if (calendarNewAppointment.value) calendarNewAppointment.value()
  else navigateTo({ path: '/calendar', query: { new: '1' } })
}
function newPatient() {
  open.value = false
  patientOpen.value = true
}
function onPatientCreated(id: string) {
  patientOpen.value = false
  navigateTo(`/patients/${id}`)
}
function newReceipt() {
  open.value = false
  receiptOpen.value = true
}

const item = 'flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11'
</script>

<template>
  <div v-if="canBook || canPatient || canReceipt" ref="root" class="relative shrink-0" data-cy="new-menu-root">
    <!-- An icon at rest, the grey on hover, the brand tint while its menu is
    open: the same three states as the sidebar's rows. -->
    <!-- ui-primitives-ok: one of the top bar's four, tinted while open -->
    <button
      type="button"
      data-cy="new-menu"
      class="flex h-8 w-8 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
      :class="open ? 'bg-brand-tint text-brand' : 'text-ink-500 hover:bg-surface-sidebarHover'"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="t('Create', 'Crear')"
      :title="t('Create', 'Crear')"
      @click="open = !open"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
    </button>

    <div v-if="open" role="menu" data-cy="new-menu-list" class="absolute right-0 top-[calc(100%+6px)] z-40 w-52 rounded-card border border-line bg-surface py-1 shadow-popover">
      <button v-if="canBook" type="button" role="menuitem" data-cy="new-menu-appointment" :class="item" @click="newAppointment">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M6 5h12a2.5 2.5 0 0 1 2.5 2.5v10.5a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-10.5a2.5 2.5 0 0 1 2.5 -2.5zM3.5 10h17M8 3v4M16 3v4" /></svg>
        {{ t('New appointment', 'Nueva cita') }}
      </button>
      <button v-if="canPatient" type="button" role="menuitem" data-cy="new-menu-patient" :class="item" @click="newPatient">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M8.2 8a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0zM4.5 20.5c.8-3.9 3.9-6 7.5-6s6.7 2.1 7.5 6" /></svg>
        {{ t('New patient', 'Nuevo paciente') }}
      </button>
      <button v-if="canReceipt" type="button" role="menuitem" data-cy="new-menu-receipt" :class="item" @click="newReceipt">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21zM9.5 8h5M9.5 11.5h5M9.5 15h3" /></svg>
        {{ t('New receipt', 'Nuevo recibo') }}
      </button>
    </div>

    <PatientsAddPatientModal v-if="patientOpen" @close="patientOpen = false" @created="onPatientCreated" />
    <BillingNewReceiptDialog v-if="receiptOpen" @close="receiptOpen = false" />
  </div>
</template>
