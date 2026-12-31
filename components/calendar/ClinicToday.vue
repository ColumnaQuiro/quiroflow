<script setup lang="ts">
import type { AppointmentStage } from '../../utils/appointmentStage'

// Today in the clinic (canvas 4RvjrkfM…, Dec 2026): who is in the building,
// for how long, and the one step each of them needs next; then the day in one
// bar, with its figures under it. It sits under the months at the left of the
// calendar, and in the "Hoy en la clínica" drawer where they are not shown.
//
// The step a person is on is a stage from utils/appointmentStage -- not the
// raw flow timestamps -- so they are always where their block on the grid and
// their track in the visit's panel say. It replaced the two-column tracker
// and the "Hoy de un vistazo" card.

export interface FlowRow {
  id: string
  name: string
  stage: AppointmentStage
  /** "llegó 17:36 · cita 18:00 · debe 40,00 €": the row's tooltip. */
  sub: string
  /** Minutes in this step: waiting since they arrived, or in session. Null when not known. */
  minutes: number | null
  /** Charged already, still open (utils/visitCharging chargeLeavesVisitOpen):
   *  in session, the step left is to finish it, not to charge. */
  paid?: boolean
}

const props = defineProps<{
  rows: FlowRow[]
  /** Today's visits have not arrived yet: placeholders, not a "0" that is not true yet. */
  loading?: boolean
  /** The clinic marks «En consulta» (accounts.calendar_flow_steps). */
  marksSession?: boolean
  privacy?: boolean
  readOnly?: boolean
  /** The drawer has its own heading. */
  untitled?: boolean
  counts: { booked: number; seen: number; rescheduled: number; cancelled: number; missed: number }
  /** The visits seen, by type (utils/visitTypeCounts); empty until read. */
  byType?: { key: string; label: string; n: number }[]
  /** Collected and invoiced, for a role that sees them; empty otherwise. */
  takings: { key: string; label: string; value: string }[]
  takingsLoading?: boolean
}>()
const emit = defineEmits<{ advance: [id: string]; open: [id: string] }>()
const t = useT()

/** Waiting this long is worth going out to say something. */
const LONG_WAIT_MIN = 15

const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`)
const people = computed(() =>
  // Who is waiting first, then who is in session; each in the day's order.
  [...props.rows.filter((r) => r.stage === 'arrived'), ...props.rows.filter((r) => r.stage !== 'arrived')].map((r) => {
    const waiting = r.stage === 'arrived'
    const time = r.minutes === null ? '' : duration(r.minutes)
    return {
      ...r,
      waiting,
      state: waiting ? (time ? t(`Waiting ${time}`, `Esperando ${time}`) : t('Waiting', 'Esperando')) : time ? t(`In session ${time}`, `En consulta ${time}`) : t('In session', 'En consulta'),
      long: waiting && (r.minutes ?? 0) >= LONG_WAIT_MIN,
      // Into the session where the clinic marks it; then the money -- unless
      // they paid on arrival, when what is left is to finish.
      action: waiting && props.marksSession ? t('Take in', 'Pasar') : !waiting && r.paid ? t('Finish', 'Terminar') : t('Charge', 'Cobrar'),
    }
  }),
)

const seenShare = computed(() => (props.counts.booked > 0 ? Math.round((props.counts.seen / props.counts.booked) * 100) : 0))
const figures = computed(() => [
  { key: 'rescheduled', label: t('Rescheduled', 'Reprogramadas'), n: props.counts.rescheduled, bad: false },
  { key: 'cancelled', label: t('Cancelled', 'Canceladas'), n: props.counts.cancelled, bad: true },
  { key: 'missed', label: t('No-shows', 'No vinieron'), n: props.counts.missed, bad: true },
])

// The day's figures, open unless folded; per device.
const FOLDED_KEY = 'quiroflow-calendar-day-figures-folded'
const figuresOpen = ref(true)
onMounted(() => {
  try {
    figuresOpen.value = localStorage.getItem(FOLDED_KEY) !== '1'
  } catch {
    // Storage blocked: open.
  }
})
function toggleFigures() {
  figuresOpen.value = !figuresOpen.value
  try {
    localStorage.setItem(FOLDED_KEY, figuresOpen.value ? '0' : '1')
  } catch {
    // Storage blocked: remembered for this visit only.
  }
}
</script>

<template>
  <section :aria-label="t('Today in the clinic', 'Hoy en la clínica')" data-cy="clinic-today">
    <div class="flex h-5 items-center justify-between px-1">
      <h2 v-if="!untitled" class="text-[12.5px] font-medium text-ink-900">{{ t('Today in the clinic', 'Hoy en la clínica') }}</h2>
      <UiSkeleton v-if="loading" class="h-3.5 w-14 rounded-ctlSm" />
      <span v-else class="tabular-nums text-[11.5px] text-ink-muted" data-cy="flow-count">{{ t(`${rows.length} in`, `${rows.length} dentro`) }}</span>
    </div>

    <div data-cy="flow-tracker" class="mt-1">
      <div v-if="loading" class="flex h-[46px] items-center px-1"><UiSkeleton class="h-3.5 w-2/3 rounded-ctlSm" /></div>
      <p v-else-if="!people.length" class="px-1 py-1.5 text-[12px] text-ink-muted" data-cy="flow-empty">{{ t('Nobody right now.', 'Nadie ahora mismo.') }}</p>
      <ul v-else>
        <li v-for="p in people" :key="p.id" data-cy="flow-row" :data-appointment-id="p.id" :data-stage="p.stage" class="flex min-h-[46px] items-center gap-2 border-b border-line-row pl-1 last:border-b-0">
          <button type="button" data-cy="flow-open" class="min-w-0 grow rounded-ctlSm py-1 text-left" :title="p.sub" @click="emit('open', p.id)">
            <span class="block truncate text-[13px] font-medium leading-[18px] text-ink-900" :class="{ 'select-none blur-sm': privacy }">{{ p.name }}</span>
            <span class="block truncate tabular-nums text-[11.5px] leading-[16px]" :class="p.long ? 'text-warning-text' : 'text-ink-muted'" :data-long="p.long || undefined" data-cy="flow-state">{{ p.state }}</span>
          </button>
          <!-- ui-primitives-ok: one fixed width, so the column of them lines up -->
          <button
            v-if="!readOnly"
            type="button"
            data-cy="flow-advance"
            :aria-label="`${p.action}: ${privacy ? '' : p.name}`"
            class="flex h-7 w-[62px] shrink-0 items-center justify-center rounded-ctl border border-line-control bg-surface text-[12px] text-ink-900 hover:border-line-controlHover hover:bg-surface-subtle touch:h-11"
            @click="emit('advance', p.id)"
          >
            {{ p.action }}
          </button>
        </li>
      </ul>
    </div>

    <div class="mt-1 border-t border-line-row pt-1" data-cy="today-glance">
      <button type="button" class="flex h-8 w-full items-center gap-2 rounded-ctlSm px-1 text-left hover:bg-surface-subtle touch:h-11" :aria-expanded="figuresOpen" data-cy="glance-toggle" @click="toggleFigures">
        <UiSkeleton v-if="loading" class="h-3.5 w-28 rounded-ctlSm" />
        <span v-else class="flex-1 text-[12.5px] tabular-nums text-ink-900" data-cy="glance-seen">{{ t(`${counts.seen} of ${counts.booked} seen`, `${counts.seen} de ${counts.booked} atendidas`) }}</span>
        <span v-if="loading" class="flex-1" />
        <span v-else class="text-[12px] tabular-nums text-ink-muted" data-cy="glance-pct">{{ formatPercent(seenShare) }}</span>
        <svg width="9" height="6" viewBox="0 0 11 7" fill="none" class="shrink-0 text-ink-muted transition-transform" :class="figuresOpen ? 'rotate-180' : ''" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <div class="mx-1 mt-0.5 h-[5px] overflow-hidden rounded-pill bg-line" role="progressbar" :aria-valuenow="seenShare" aria-valuemin="0" aria-valuemax="100" :aria-label="t('Visits seen today', 'Citas atendidas hoy')">
        <div class="h-full rounded-pill bg-ink-700 transition-[width] duration-300" :style="{ width: `${loading ? 0 : seenShare}%` }" data-cy="glance-bar" />
      </div>
      <!-- What was seen, what it brought in, what did not happen: three groups,
           a hairline between them. -->
      <div v-if="figuresOpen" class="divide-y divide-line-row px-1" data-cy="glance-figures">
        <div v-if="byType?.length" class="py-3" data-cy="glance-by-type">
          <div v-for="f in byType" :key="f.key" class="flex h-[26px] items-center justify-between text-[12.5px]" :data-cy="`glance-type-${f.key}`">
            <span class="text-ink-600">{{ f.label }}</span>
            <UiSkeleton v-if="loading" class="h-3.5 w-5 rounded-ctlSm" />
            <span v-else class="font-medium tabular-nums" :class="f.n === 0 ? 'text-ink-faint' : 'text-ink-900'">{{ f.n }}</span>
          </div>
        </div>
        <NuxtLink v-if="takings.length" to="/reports/daily-transactions" class="-mx-1 grid grid-cols-2 px-1 py-3 hover:bg-surface-subtle" data-cy="glance-takings" :title="t('Open Daily transactions', 'Abrir Transacciones del día')">
          <span v-for="row in takings" :key="row.key" :data-cy="`glance-${row.key}`">
            <span class="block text-[11px] text-ink-muted">{{ row.label }}</span>
            <UiSkeleton v-if="takingsLoading" class="mt-1 h-4 w-14 rounded-ctlSm" />
            <span v-else class="block tabular-nums text-[14px] font-medium text-ink-900" :class="{ 'select-none blur-sm': privacy }">{{ row.value }}</span>
          </span>
        </NuxtLink>
        <div class="py-3">
          <div v-for="f in figures" :key="f.key" class="flex h-[26px] items-center justify-between text-[12.5px]" :data-cy="`glance-${f.key}`">
            <span class="text-ink-600">{{ f.label }}</span>
            <UiSkeleton v-if="loading" class="h-3.5 w-5 rounded-ctlSm" />
            <span v-else class="tabular-nums" :class="f.n === 0 ? 'text-ink-faint' : f.bad ? 'font-medium text-danger-text' : 'font-medium text-ink-900'">{{ f.n }}</span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
