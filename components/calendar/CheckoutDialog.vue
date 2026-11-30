<script setup lang="ts">
import { formatEur, formatTime } from '../../utils/billing'
import { carePlanCadenceLabel, carePlanGapDays, type PlanCadence } from '../../utils/carePlanCadence'
import { findFreeSlots, type Busy } from '../../utils/freeSlots'

// The visit's "salida": everything that happens between the patient standing
// up and walking out, on one screen and behind one button.
//
//   Cobro          how this visit is paid (the same VisitCheckout the panel
//                  draws, so the two cannot charge differently)
//   Próxima cita   the next visit, already proposed from the care plan
//   Sus citas      what they have booked after today, to move or cancel
//
// The footer button does what is ticked in one press -- "Cobrar con bono y
// reservar lun 7 · 11:20" -- where the panel took five: open, check in,
// process, book next, book. The steps before it (arrived, in session) are the
// clinic's choice and none is needed: charging is what says the patient came
// (utils/completeVisit). Anything that does not fit here -- extra services,
// a split payment, the visit's history -- is one click away in the full panel.

export interface CheckoutAppointment {
  id: string
  patient_id: string
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  room_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  patients?: { first_name: string | null; last_name: string | null } | null
  appointment_types?: { name: string | null; default_price_cents?: number | null } | null
  team_members?: { full_name: string | null } | null
}

const props = defineProps<{
  appointment: CheckoutAppointment
  /** The patient's whole unpaid balance (patient_live_balances). */
  owesCents: number
  /** The calendar's visible hours and slot size, for proposing the next visit. */
  dayStartHour: number
  dayEndHour: number
  stepMin: number
  /** Whether the clinic is open that day (its business hours). */
  isOpenDay: (day: Date) => boolean
  readOnly?: boolean
}>()
const emit = defineEmits<{
  close: []
  /** Something was written: the calendar reloads. */
  changed: []
  /** The full panel, for what does not fit here. */
  openPanel: [tab: 'summary' | 'billing']
  /** Move one of their future visits (the calendar's reschedule mode). */
  reschedule: [appointmentId: string]
}>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { fire } = useAutomations()
const { formatWeekdayDate } = useDates()

const a = computed(() => props.appointment)
const patientName = computed(() => `${a.value.patients?.first_name ?? ''} ${a.value.patients?.last_name ?? ''}`.trim())
const durationMin = computed(() => Math.max(5, Math.round((new Date(a.value.ends_at).getTime() - new Date(a.value.starts_at).getTime()) / 60000)))

// ---- Cobro -------------------------------------------------------------
const checkout = ref<{ process: () => Promise<boolean>; offered: boolean; canProcess: boolean; summary: string; busy: boolean } | null>(null)
const checkoutOffered = ref(false)
const charged = ref(false)

// ---- Próxima cita ------------------------------------------------------
const ONE_OFF_STAGES = ['first_visit', 'first_visit_offer', 'report']
const plan = ref<PlanCadence | null>(null)
const carryType = ref(false)
const futures = ref<{ id: string; starts_at: string; ends_at: string; appointment_types: { name: string | null } | null; team_members: { full_name: string | null } | null }[]>([])
const slots = ref<Date[]>([])
const pickedSlot = ref<number | null>(null)
const slotsLoading = ref(true)
const booked = ref<Date | null>(null)

const planLabel = computed(() => (plan.value ? carePlanCadenceLabel(plan.value, t) : ''))
const hasNext = computed(() => futures.value.length > 0)

onMounted(async () => {
  const typeId = a.value.appointment_type_id
  const [type, plans, future] = await Promise.all([
    typeId ? supabase.from('appointment_types').select('stage').eq('id', typeId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from('care_plans').select('frequency_value, frequency_unit, visits_per_period').eq('patient_id', a.value.patient_id).order('created_at', { ascending: false }).limit(1),
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at, appointment_types(name), team_members(full_name)')
      .eq('patient_id', a.value.patient_id)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('starts_at', new Date(Math.max(Date.now(), new Date(a.value.ends_at).getTime())).toISOString())
      .order('starts_at')
      .limit(6),
  ])
  carryType.value = !!typeId && !type.error && !ONE_OFF_STAGES.includes((type.data as { stage?: string } | null)?.stage ?? '')
  plan.value = ((plans.data ?? [])[0] as PlanCadence | undefined) ?? null
  futures.value = (future.data ?? []) as typeof futures.value
  await proposeSlots()
})

/**
 * The next visit, proposed the way the panel's "Book next" always has: this
 * visit plus the plan's interval (a visit every 3-4 days on a twice-a-week
 * plan), a week on with no plan, at the same time. If that time is taken for
 * the same practitioner or room, the next free ones after it.
 */
async function proposeSlots() {
  slotsLoading.value = true
  try {
    const start = new Date(a.value.starts_at)
    const target = new Date(start)
    target.setDate(target.getDate() + (plan.value ? carePlanGapDays(plan.value) : 7))
    if (target.getTime() < Date.now()) {
      target.setTime(Date.now())
      target.setMinutes(Math.ceil(target.getMinutes() / props.stepMin) * props.stepMin, 0, 0)
    }
    const from = new Date(target)
    from.setHours(0, 0, 0, 0)
    const to = new Date(from)
    to.setDate(to.getDate() + 10)
    const who = [a.value.practitioner_id ? `practitioner_id.eq.${a.value.practitioner_id}` : null, a.value.room_id ? `room_id.eq.${a.value.room_id}` : null].filter(Boolean).join(',')
    let busy: Busy[] = []
    if (who) {
      const { data } = await supabase
        .from('appointments')
        .select('starts_at, ends_at')
        .neq('status', 'cancelled')
        .is('deleted_at', null)
        .gte('ends_at', from.toISOString())
        .lte('starts_at', to.toISOString())
        .or(who)
      busy = ((data ?? []) as { starts_at: string; ends_at: string }[]).map((b) => ({ start: new Date(b.starts_at).getTime(), end: new Date(b.ends_at).getTime() }))
    }
    slots.value = findFreeSlots({
      from: target,
      durationMin: durationMin.value,
      stepMin: props.stepMin,
      // Closed days give no window; open ones use the calendar's hours.
      windowsFor: (day: Date) => (props.isOpenDay(day) ? null : []),
      busy,
      count: 5,
      days: 10,
      dayStartHour: props.dayStartHour,
      dayEndHour: props.dayEndHour,
    })
    // Already booked after today: nothing is ticked, so the button only
    // charges. The slots stay offered for a visit on top.
    pickedSlot.value = slots.value.length && !hasNext.value && !props.readOnly ? 0 : null
  } finally {
    slotsLoading.value = false
  }
}

function slotDay(d: Date) {
  return formatWeekdayDate(d).split(' ').slice(0, 2).join(' ')
}
const pickedDate = computed(() => (pickedSlot.value === null ? null : (slots.value[pickedSlot.value] ?? null)))

// ---- The one button ----------------------------------------------------
const working = ref(false)
const error = ref('')

const willCharge = computed(() => checkoutOffered.value && !charged.value && !!checkout.value?.canProcess)
const willBook = computed(() => !!pickedDate.value && !booked.value && !props.readOnly)
const primaryLabel = computed(() => {
  if (working.value) return t('Working…', 'Un momento…')
  const when = pickedDate.value ? `${slotDay(pickedDate.value)} · ${formatTime(pickedDate.value)}` : ''
  const how = checkout.value?.summary ?? ''
  if (willCharge.value && willBook.value) return t(`Charge ${how} and book ${when}`, `Cobrar ${how} y reservar ${when}`)
  if (willCharge.value) return t(`Charge ${how}`, `Cobrar ${how}`)
  if (willBook.value) return t(`Book ${when}`, `Reservar ${when}`)
  return t('Done', 'Listo')
})

async function bookNext(start: Date): Promise<boolean> {
  const end = new Date(start.getTime() + durationMin.value * 60000)
  const { data: created, error: err } = await supabase
    .from('appointments')
    .insert({
      account_id: store.accountId!,
      clinic_id: store.currentClinicId!,
      patient_id: a.value.patient_id,
      room_id: a.value.room_id,
      practitioner_id: a.value.practitioner_id,
      appointment_type_id: carryType.value ? a.value.appointment_type_id : null,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: 'booked',
    })
    .select('id')
    .single()
  if (err || !created) {
    error.value = err?.message ?? t('Could not book the next visit.', 'No se ha podido reservar la próxima cita.')
    return false
  }
  fire('appointment.booked', { patientId: a.value.patient_id, appointmentId: created.id })
  // Confirmed to the patient, as a booking from the new-appointment panel is.
  useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: created.id } }).catch(() => {})
  booked.value = start
  return true
}

async function primary() {
  if (working.value) return
  if (!willCharge.value && !willBook.value) {
    emit('close')
    return
  }
  working.value = true
  error.value = ''
  try {
    if (willCharge.value) {
      const ok = await checkout.value!.process()
      if (!ok) return
      charged.value = true
      emit('changed')
    }
    if (willBook.value && pickedDate.value) {
      const ok = await bookNext(pickedDate.value)
      if (!ok) return
      emit('changed')
    }
    emit('close')
  } finally {
    working.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-6" data-cy="checkout-dialog" @click.self="emit('close')" @keydown="onKeydown">
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="t(`Checkout · ${patientName}`, `Salida · ${patientName}`)"
      class="flex max-h-[calc(100vh-24px)] w-full flex-col overflow-hidden rounded-t-[18px] bg-surface shadow-popover md:max-h-[calc(100vh-48px)] md:max-w-[1120px] md:rounded-card"
    >
      <header class="flex items-start gap-3 border-b border-line px-5 py-4">
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[19px] font-[650] tracking-[-0.014em] text-ink-900" data-cy="checkout-dialog-name">{{ patientName }}</h2>
          <p class="mt-0.5 text-[13px] text-ink-muted">
            {{ a.appointment_types?.name ?? t('Appointment', 'Cita') }} · <span class="font-mono">{{ formatTime(a.starts_at) }}–{{ formatTime(a.ends_at) }}</span>
            <template v-if="a.team_members?.full_name"> · {{ a.team_members.full_name }}</template>
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <span v-if="owesCents > 0" class="rounded-pill border border-danger-border bg-danger-bg px-2 py-0.5 text-[12px] font-semibold text-danger-text">{{ t(`Owes ${formatEur(owesCents)}`, `Debe ${formatEur(owesCents)}`) }}</span>
            <span class="text-[12px] text-ink-muted">{{ t('Arrived and in session are optional: you can charge without marking them.', 'Llegó y en consulta son opcionales: se puede cobrar sin marcarlos.') }}</span>
          </div>
        </div>
        <button type="button" class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" data-cy="checkout-dialog-close" @click="emit('close')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>

      <div class="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[1.15fr_1fr_0.9fr] md:divide-x md:divide-line">
        <!-- Cobro -->
        <div class="p-5">
          <CalendarVisitCheckout
            ref="checkout"
            external
            :appointment-id="a.id"
            :patient-id="a.patient_id"
            :appointment-type-name="a.appointment_types?.name ?? undefined"
            :appointment-type-price-cents="a.appointment_types?.default_price_cents ?? undefined"
            :status="a.status"
            :checked-in-at="a.checked_in_at"
            :starts-at="a.starts_at"
            @offered="(v: boolean) => (checkoutOffered = v)"
            @completed="emit('changed')"
            @details="emit('openPanel', 'billing')"
          />
          <p v-if="!checkoutOffered" class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13px] text-ink-700" data-cy="checkout-dialog-nothing-to-charge">
            {{ charged ? t('Charged.', 'Cobrada.') : t('Nothing to charge on this visit.', 'No hay nada que cobrar en esta visita.') }}
            <button type="button" class="ml-1 font-semibold text-brand-text hover:underline" @click="emit('openPanel', 'billing')">{{ t('Open billing', 'Abrir el cobro') }}</button>
          </p>
        </div>

        <!-- Próxima cita -->
        <div class="border-t border-line p-5 md:border-t-0">
          <h3 class="mb-1 text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted">{{ t('Next visit', 'Próxima cita') }}</h3>
          <p class="mb-3 text-[12.5px] text-ink-muted">{{ planLabel ? t(`Care plan: ${planLabel}`, `Plan: ${planLabel}`) : t('No care plan: a week on.', 'Sin plan: una semana después.') }}</p>
          <div v-if="slotsLoading" class="flex flex-wrap gap-2" aria-busy="true">
            <UiSkeleton v-for="i in 4" :key="i" class="h-[52px] w-[104px] rounded-ctl" />
          </div>
          <div v-else-if="slots.length" role="radiogroup" :aria-label="t('Next visit', 'Próxima cita')" class="flex flex-wrap gap-2">
            <button
              v-for="(s, i) in slots"
              :key="s.getTime()"
              type="button"
              role="radio"
              :aria-checked="pickedSlot === i"
              :disabled="readOnly || !!booked"
              class="flex h-[52px] flex-col justify-center rounded-ctl border px-3.5 text-left disabled:opacity-60"
              :class="pickedSlot === i ? 'border-brand bg-brand-tint shadow-[inset_0_0_0_0.5px_rgb(var(--color-brand))]' : 'border-line-control hover:bg-surface-subtle'"
              :data-cy="`checkout-slot-${i}`"
              @click="pickedSlot = pickedSlot === i ? null : i"
            >
              <span class="text-[12px] font-semibold" :class="pickedSlot === i ? 'text-brand-text' : 'text-ink-muted'">{{ slotDay(s) }}</span>
              <span class="font-mono text-[15px] font-semibold text-ink-900">{{ formatTime(s) }}</span>
            </button>
          </div>
          <p v-else class="text-[13px] text-ink-muted">{{ t('No free time in the next days for this practitioner.', 'No hay huecos libres en los próximos días para este profesional.') }}</p>
          <p v-if="hasNext && !booked" class="mt-3 text-[12.5px] text-ink-muted">{{ t('They already have a visit booked; tick a time to book another.', 'Ya tiene próxima cita; marca una hora para reservar otra.') }}</p>
          <p v-if="booked" class="mt-3 rounded-ctl border border-success-border bg-success-bg px-3 py-2 text-[13px] font-semibold text-success-text" data-cy="checkout-dialog-booked">{{ t(`Booked ${slotDay(booked)} · ${formatTime(booked)}`, `Reservada ${slotDay(booked)} · ${formatTime(booked)}`) }}</p>
        </div>

        <!-- Sus citas -->
        <div class="border-t border-line p-5 md:border-t-0">
          <h3 class="mb-3 text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted">{{ t('Their upcoming visits', 'Sus próximas citas') }}</h3>
          <ul v-if="futures.length" class="flex flex-col divide-y divide-line-row rounded-ctl border border-line" data-cy="checkout-dialog-futures">
            <li v-for="f in futures" :key="f.id" class="flex items-center gap-2 px-3 py-2">
              <div class="min-w-0 flex-1">
                <p class="text-[13px] font-semibold text-ink-900">{{ slotDay(new Date(f.starts_at)) }} · <span class="font-mono">{{ formatTime(f.starts_at) }}</span></p>
                <p class="truncate text-[12px] text-ink-muted">{{ f.appointment_types?.name ?? t('Appointment', 'Cita') }}<template v-if="f.team_members?.full_name"> · {{ f.team_members.full_name }}</template></p>
              </div>
              <button v-if="!readOnly" type="button" class="h-8 shrink-0 rounded-ctl border border-line-control px-2.5 text-[12.5px] font-semibold text-ink-700 hover:bg-surface-subtle" :data-cy="`checkout-dialog-move-${f.id}`" @click="emit('reschedule', f.id)">{{ t('Move', 'Mover') }}</button>
            </li>
          </ul>
          <p v-else class="text-[13px] text-ink-muted">{{ t('Nothing booked after today.', 'No tiene nada reservado después de hoy.') }}</p>
        </div>
      </div>

      <footer class="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button type="button" class="h-10 rounded-ctl px-3 text-[13px] font-semibold text-ink-muted hover:bg-surface-subtle" data-cy="checkout-dialog-panel" @click="emit('openPanel', 'summary')">{{ t('Open the full visit', 'Ver la cita completa') }}</button>
        <p v-if="error" role="alert" class="min-w-0 flex-1 text-[13px] text-danger-text" data-cy="checkout-dialog-error">{{ error }}</p>
        <span v-else class="flex-1" />
        <button
          type="button"
          class="flex h-11 items-center rounded-ctl bg-brand px-5 text-[14.5px] font-bold text-brand-on hover:bg-brand-hover disabled:opacity-60"
          :disabled="working || !!checkout?.busy"
          data-cy="checkout-dialog-primary"
          @click="primary"
        >
          {{ primaryLabel }}
        </button>
      </footer>
    </section>
  </div>
</template>
