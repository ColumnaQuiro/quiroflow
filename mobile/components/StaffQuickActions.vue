<script setup lang="ts">
import type { CheckoutSheetVisit } from './VisitCheckoutSheet.vue'

// The «+» in the middle of the tabs (29 Dec 2026, canvas B): what is done
// while standing, from any screen and with one thumb. Each is offered only to
// a role that may do it, by the rule its own screen has. Booking and blocking
// open on the calendar, where the result is seen; the rest opens here and
// leaves the person on the screen they were on.
const t = useT()
const supabase = useSupabaseClient()
const route = useRoute()
const { showToast } = useToast()
const { context, can, restricted } = usePractitionerContext()
const { step, changed } = useStaffQuick()
const passScan = usePassScan()

const canEditCalendar = computed(() => !restricted('calendar_read_only'))
// The record's own rules for money (pages/patients/[id].vue).
const canPay = computed(() => can('billing_history_view') && can('payments_allocate'))
const canSell = computed(() => (can('packages_edit') || can('billing_config')) && can('payments_allocate'))

const tiles = computed(() =>
  [
    { key: 'patient', label: t('New patient', 'Nuevo paciente'), run: () => (step.value = 'patient'), icon: 'M10 4.5a3.75 3.75 0 1 0 0 7.5a3.75 3.75 0 1 0 0-7.5zM3.5 19.5c.4-3.3 3-5 6.5-5s6.1 1.7 6.5 5M19 7.5v6M16 10.5h6' },
    canEditCalendar.value ? { key: 'block', label: t('Block time', 'Bloquear tiempo'), run: () => toCalendar('block'), icon: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM6 6l12 12' } : null,
    { key: 'task', label: t('New task', 'Nueva tarea'), run: () => (step.value = 'task'), icon: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM8.5 12.2l2.4 2.4 4.6-5' },
    can('billing_access') || canPay.value ? { key: 'charge', label: t('Charge', 'Cobrar'), run: () => (step.value = 'charge'), icon: 'M4.5 5.5h15A1.5 1.5 0 0 1 21 7v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17V7a1.5 1.5 0 0 1 1.5-1.5zM3 10h18M6.5 14.5H10' } : null,
    canEditCalendar.value ? { key: 'visit', label: t('New visit', 'Nueva cita'), run: () => toCalendar('new'), icon: 'M4 5.5h16v14.5H4zM4 10h16M8 3v4M16 3v4M12 12.5v5M9.5 15h5' } : null,
    passScan.available ? { key: 'scan', label: t('Scan bono', 'Escanear bono'), run: scan, icon: 'M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5M4 12h16' } : null,
  ].filter((x): x is NonNullable<typeof x> => !!x),
)

function toCalendar(what: 'new' | 'block') {
  step.value = null
  return navigateTo({ path: '/calendar', query: { [what]: '1' } })
}
async function scan() {
  step.value = null
  await passScan.scan()
  if (passScan.error.value) showToast(passScan.error.value, 'error')
}
function toRecord(id: string) {
  step.value = null
  return navigateTo(`/patients/${id}`)
}
// A tab tapped under the open menu, or Back: the menu goes with the screen.
watch(() => route.path, () => { if (step.value === 'menu') step.value = null })

// -- Cobrar ---------------------------------------------------------------------
// Today's visit still open is charged in its own window, where the bono and
// the next visit are; anything else they owe, in the record's Cobrar.
const visitFor = ref<(CheckoutSheetVisit & { team_members: { full_name: string } | null }) | null>(null)
const moneyFor = ref<string | null>(null)
async function charge(patientId: string) {
  if (can('billing_access')) {
    const { start, end } = localDay(new Date(), context.value?.timeZone || DEFAULT_CLINIC_TIMEZONE)
    const { data, error } = await supabase
      .from('appointments')
      .select('id, patient_id, clinic_id, starts_at, ends_at, status, checked_in_at, flow_with_practitioner_at, practitioner_by_flow, flow_checkout_at, confirmation_status, source, practitioner_id, room_id, appointment_type_id, patients(first_name, last_name, red_flags), appointment_types(name, color, default_price_cents), team_members(full_name)')
      .eq('patient_id', patientId)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gte('starts_at', start.toISOString())
      .lt('starts_at', end.toISOString())
    if (error) return showToast(t('Could not read their visits. Try again.', 'No se han podido leer sus citas. Inténtalo de nuevo.'), 'error')
    // Two today: the one closest to now is the one they are here for.
    const away = (v: { starts_at: string }) => Math.abs(Date.parse(v.starts_at) - Date.now())
    const visit = ((data ?? []) as unknown as NonNullable<typeof visitFor.value>[]).sort((a, b) => away(a) - away(b))[0]
    if (visit) {
      step.value = null
      visitFor.value = visit
      return
    }
  }
  if (!canPay.value) return showToast(t('They have no visit to charge today.', 'Hoy no tiene ninguna cita por cobrar.'), 'info')
  step.value = null
  moneyFor.value = patientId
}
function done(message: string) {
  changed.value++
  visitFor.value = null
  moneyFor.value = null
  if (message) showToast(message, 'success', 6000)
}
</script>

<template>
  <AppSheet v-if="step === 'menu'" framed :label="t('Quick actions', 'Acciones rápidas')" cy="quick-sheet" @close="step = null">
    <div class="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pb-4 pt-3">
      <div class="grid grid-cols-3 gap-2.5">
        <button v-for="x in tiles" :key="x.key" type="button" class="flex min-h-[100px] flex-col items-center justify-center gap-2 rounded-[14px] bg-surface-subtle px-2 py-3 text-center text-[15px] leading-tight text-ink-900 active:bg-chip-bg" :data-cy="`quick-${x.key}`" @click="x.run()">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="x.icon" /></svg>
          {{ x.label }}
        </button>
      </div>
      <button type="button" class="flex h-12 w-full shrink-0 items-center gap-2.5 rounded-[12px] bg-surface-subtle px-3.5 text-left text-[16px] text-ink-muted" data-cy="quick-search" @click="step = 'search'">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>
        {{ t('Find a patient', 'Buscar paciente') }}
      </button>
    </div>
    <!-- The same bar in the same place, so the «+» that opened this closes it. -->
    <AppTabBar class="md:hidden" />
  </AppSheet>
  <StaffQuickPatient v-else-if="step === 'search'" :title="t('Find a patient', 'Buscar paciente')" cy="quick-find" @pick="toRecord" @close="step = null" />
  <StaffQuickPatient v-else-if="step === 'charge'" :title="t('Who are you charging?', '¿A quién cobras?')" cy="quick-charge-who" @pick="charge" @close="step = null" />
  <NewPatientSheet v-else-if="step === 'patient'" @created="(p) => toRecord(p.id)" @close="step = null" />
  <AppSheet v-else-if="step === 'task'" :label="t('New task', 'Nueva tarea')" cy="quick-task-sheet" @close="step = null">
    <h2 class="text-[18px] font-semibold text-ink-900">{{ t('New task', 'Nueva tarea') }}</h2>
    <BellTaskForm @done="step = null" />
  </AppSheet>
  <VisitCheckoutSheet v-if="visitFor" :key="visitFor.id" :appointment="visitFor" :practitioner-name="visitFor.team_members?.full_name ?? null" @done="done" @close="visitFor = null" />
  <RecordMoneySheet v-if="moneyFor" :patient-id="moneyFor" mode="pay" :can-pay="canPay" :can-sell="canSell" :can-write-off="can('financials_edit_all')" @done="done" @close="moneyFor = null" />
</template>
