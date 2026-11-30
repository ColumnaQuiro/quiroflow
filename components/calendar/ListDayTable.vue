<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import {
  LIST_DAY_FILTERS,
  listActionLabel,
  listActionTone,
  listDayAction,
  listDayCounts,
  listDayMatches,
  listMoney,
  listProgress,
  listSortVisits,
  type ListAction,
  type ListDayFilter,
  type ListTone,
  type ListVisit,
} from '~/utils/calendarList'

// The calendar's "Lista" for one day (design B3): the day's visits by time,
// how far along each is, its money, and the one next step as a button. The
// page hands the visits over already worked out (utils/calendarList,
// ListVisit) and routes every button to what it already does -- this draws
// and emits, it writes nothing.

const props = withDefaults(
  defineProps<{
    visits: ListVisit[]
    /** The chip on, as v-model:filter, so the close panel's "Ver en la lista" can set it. */
    filter?: ListDayFilter
    now?: Date
    /** accounts.calendar_flow_steps: the steps this clinic marks. */
    flowSteps?: readonly string[] | null
    /** Blur names, as the grid does with privacy on. */
    privacy?: boolean
    loading?: boolean
    /** A read-only calendar draws no buttons. */
    readOnly?: boolean
    /** "Ordenado por hora · ambas salas". */
    caption?: string | null
  }>(),
  { filter: 'all', now: () => new Date(), flowSteps: null, privacy: false, loading: false, readOnly: false, caption: null },
)
const emit = defineEmits<{
  'update:filter': [filter: ListDayFilter]
  action: [action: ListAction, visitId: string]
  open: [visitId: string]
}>()
const t = useT()
const { labelFor } = usePaymentMethods()

const counts = computed(() => listDayCounts(props.visits, props.now))
const rows = computed(() =>
  listSortVisits(props.visits.filter((v) => listDayMatches(props.filter, v, props.now))).map((v) => {
    const action = props.readOnly ? null : listDayAction(v, props.now, props.flowSteps)
    const stateWord = v.stage === 'arrived' ? t('waiting', 'en espera') : v.stage === 'withp' ? t('in session', 'en consulta') : v.stage === 'noshow' ? t('no-show', 'no vino') : null
    return {
      v,
      action,
      actionLabel: action ? listActionLabel(action, t, v.hasNext) : '',
      actionTone: action ? listActionTone(action) : null,
      meta: [v.typeName, v.roomName, stateWord].filter(Boolean).join(' · '),
      progress: listProgress(v),
      money: listMoney(v, t, labelFor),
      faded: v.stage === 'completed' || v.stage === 'noshow',
      unprocessedRow: action === 'process',
      chargeRow: action === 'charge',
    }
  }),
)

const CHIPS = computed(() =>
  LIST_DAY_FILTERS.map((f) => ({
    key: f,
    n: counts.value[f],
    label:
      f === 'all' ? t('All', 'Todas') : f === 'coming' ? t('Still to come', 'Por llegar') : f === 'clinic' ? t('In the clinic', 'En clínica') : f === 'unprocessed' ? t('Unprocessed', 'Sin procesar') : t('Done', 'Hechas'),
  })),
)

const DOT_CLASS: Record<ListTone, string> = {
  brand: 'bg-brand',
  success: 'bg-success-accent',
  info: 'bg-info-accent',
  warning: 'bg-warning-accent',
  danger: 'bg-danger-text',
  muted: 'bg-ink-faint3',
  ink: 'bg-ink-700',
}
const MONEY_CLASS: Record<ListTone, string> = {
  brand: 'text-brand-text',
  success: 'text-success-text',
  info: 'text-info-text',
  warning: 'text-warning-text',
  danger: 'text-danger-text',
  muted: 'text-ink-muted',
  ink: 'text-ink-900',
}
const BUTTON_CLASS: Record<string, string> = {
  primary: 'border-brand bg-brand font-semibold text-brand-on hover:bg-brand-hover',
  success: 'border-success-accent bg-success-accent font-semibold text-success-on hover:opacity-90',
  warning: 'border-warning-accent bg-warning-accent font-semibold text-warning-on hover:opacity-90',
  secondary: 'border-line-control bg-surface text-ink-700 hover:border-line-controlHover',
  ghost: 'border-transparent text-ink-muted hover:bg-surface-subtle',
}

const STEP_NAMES = computed(() => [t('Confirmed', 'Confirmada'), t('Arrived', 'Llegó'), t('In session', 'En consulta'), t('To pay', 'Por cobrar'), t('Done', 'Hecha')])
function progressLabel(filled: number) {
  return filled === 0 ? t('Not confirmed yet', 'Sin confirmar todavía') : STEP_NAMES.value[filled - 1]
}
</script>

<template>
  <section :aria-label="t('Day list', 'Lista del día')" class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface" data-cy="calendar-list-day">
    <div class="flex min-h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-line px-4 py-2 [scrollbar-width:none] md:px-5">
      <button
        v-for="c in CHIPS"
        :key="c.key"
        type="button"
        :data-cy="`list-day-filter-${c.key}`"
        :aria-pressed="filter === c.key"
        class="flex h-7 shrink-0 items-center gap-1.5 rounded-pill border px-3 text-[12.5px] font-medium transition-colors touch:h-11"
        :class="
          filter === c.key
            ? 'border-ink-900 bg-ink-900 text-surface'
            : c.key === 'unprocessed' && c.n > 0
              ? 'border-warning-border bg-warning-bg text-warning-text hover:border-warning-accent'
              : 'border-line-control bg-surface text-ink-700 hover:border-line-controlHover'
        "
        @click="emit('update:filter', c.key)"
      >
        {{ c.label }} <strong class="font-mono font-semibold">{{ c.n }}</strong>
      </button>
      <span class="grow" />
      <span v-if="caption" class="hidden shrink-0 text-[12px] text-ink-muted lg:inline">{{ caption }}</span>
    </div>

    <div class="min-h-0 flex-1 overflow-auto">
      <div role="table" :aria-label="t('Visits of the day', 'Visitas del día')" class="min-w-[680px]">
        <div role="row" class="sticky top-0 z-[1] grid h-8 grid-cols-[62px_minmax(0,1.6fr)_120px_minmax(0,1fr)_150px] items-center gap-3 border-b border-line bg-surface-subtle px-4 md:px-5">
          <span v-for="h in [t('Time', 'Hora'), t('Patient', 'Paciente'), t('Progress', 'Progreso'), t('Money', 'Dinero')]" :key="h" role="columnheader" class="text-[10.5px] font-[650] uppercase tracking-[.07em] text-ink-muted">{{ h }}</span>
          <span role="columnheader" class="text-right text-[10.5px] font-[650] uppercase tracking-[.07em] text-ink-muted">{{ t('Next step', 'Siguiente paso') }}</span>
        </div>

        <template v-if="loading">
          <div v-for="i in 8" :key="i" class="grid h-[38px] grid-cols-[62px_minmax(0,1.6fr)_120px_minmax(0,1fr)_150px] items-center gap-3 border-b border-line-row px-4 md:px-5">
            <UiSkeleton class="h-3 w-10 rounded-ctlSm" />
            <UiSkeleton class="h-3 w-40 rounded-ctlSm" />
            <UiSkeleton class="h-1 w-24 rounded-ctlSm" />
            <UiSkeleton class="h-3 w-20 rounded-ctlSm" />
            <UiSkeleton class="ml-auto h-6 w-20 rounded-ctlSm" />
          </div>
        </template>

        <template v-else>
          <div
            v-for="r in rows"
            :key="r.v.id"
            role="row"
            data-cy="list-day-row"
            :data-appointment-id="r.v.id"
            class="grid min-h-[38px] cursor-pointer grid-cols-[62px_minmax(0,1.6fr)_120px_minmax(0,1fr)_150px] items-center gap-3 border-b border-line-row px-4 hover:bg-surface-subtle md:px-5"
            :class="r.unprocessedRow ? 'bg-warning-bg2' : r.chargeRow ? 'bg-brand-tint/50' : ''"
            @click="emit('open', r.v.id)"
          >
            <span role="cell" class="font-mono text-[12.5px] font-semibold tabular-nums" :class="r.faded ? 'text-ink-muted' : 'text-ink-900'">{{ formatTime(r.v.startsAt) }}</span>
            <span role="cell" class="flex min-w-0 items-center gap-2">
              <span class="truncate text-[13px] font-[630]" :class="[r.faded ? 'text-ink-muted' : 'text-ink-900', { 'select-none blur-sm': privacy }]">{{ r.v.patientName }}</span>
              <span v-if="r.meta" class="truncate text-[12px] text-ink-muted">{{ r.meta }}</span>
            </span>
            <span role="cell" class="flex gap-1" :title="progressLabel(r.progress.filled)" :aria-label="progressLabel(r.progress.filled)">
              <i v-for="k in 5" :key="k" class="block h-1 w-4 rounded-sm" :class="k <= r.progress.filled ? DOT_CLASS[r.progress.tone] : 'bg-line'" aria-hidden="true" />
            </span>
            <span role="cell" class="truncate font-mono text-[12px] tabular-nums" :class="MONEY_CLASS[r.money.tone]">{{ r.money.text }}</span>
            <span role="cell" class="flex justify-end">
              <button
                v-if="r.action"
                type="button"
                data-cy="list-day-action"
                :data-action="r.action"
                class="inline-flex h-[26px] items-center whitespace-nowrap rounded-ctlSm border px-2.5 text-[12px] font-medium touch:h-10"
                :class="BUTTON_CLASS[r.actionTone!]"
                @click.stop="emit('action', r.action!, r.v.id)"
              >
                {{ r.actionLabel }}
              </button>
            </span>
          </div>
          <UiEmptyState v-if="rows.length === 0" class="py-10" :title="visits.length === 0 ? t('No visits this day', 'No hay citas este día') : t('Nothing under this filter', 'Nada con este filtro')" />
        </template>
      </div>
    </div>
  </section>
</template>
