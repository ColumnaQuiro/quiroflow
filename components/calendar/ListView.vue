<script setup lang="ts">
import { sheetCsv, saveSheetFile } from '~/utils/spreadsheetFile'
import {
  listDayCloseState,
  listDayKey,
  listPaymentTotals,
  listWeekCsv,
  type ListAction,
  type ListDayClose,
  type ListDayFilter,
  type ListVisit,
  type ListWeekFilter,
} from '~/utils/calendarList'

// The calendar's "Lista" (the "Calendario | Lista" switch): the day as a
// table with the cash close beside it (design B3), or the week as what is
// still pending with the week's closes beside it (design C2). One component
// for the page to place where the grid goes; the parts are ListDayTable,
// ListCashPanel, ListWeekTable and ListWeekPanel.
//
// The visits come from the page, already worked out (ListVisit), so the list
// shows exactly what the grid would; every button is emitted for the page to
// route to the action it already has. The cash side -- today's shift, the
// week's shifts and payments -- is read here (useCashClose, useWeekCloses),
// and only for someone with payments_allocate, as the cash dialog is.

const props = withDefaults(
  defineProps<{
    mode: 'day' | 'week'
    visits: ListVisit[]
    /** Day mode: the day on screen. */
    day?: Date
    /** Week mode: the days on screen, in order. */
    days?: Date[]
    now?: Date
    flowSteps?: readonly string[] | null
    privacy?: boolean
    loading?: boolean
    readOnly?: boolean
    /** Bumped by the page after a write, so the cash side reads again. */
    refreshKey?: number
    clinicName?: string | null
    /** Day mode: "Ordenado por hora · ambas salas". */
    caption?: string | null
  }>(),
  { day: () => new Date(), days: () => [], now: () => new Date(), flowSteps: null, privacy: false, loading: false, readOnly: false, refreshKey: 0, clinicName: null, caption: null },
)
const emit = defineEmits<{
  action: [action: ListAction, visitId: string]
  open: [visitId: string]
  /** Go to a day (the week panel's "Ver el miércoles"); 'YYYY-MM-DD'. */
  openDay: [dayKey: string]
  /** The full cash dialog: "Entradas y salidas…" in day mode, "Abrir cierre de hoy" in week mode. */
  openCash: []
}>()
const t = useT()
const { can } = usePermission()
const { labelFor } = usePaymentMethods()
const cashAllowed = computed(() => can('payments_allocate'))

// --- Day ---
const dayFilter = ref<ListDayFilter>('all')
const dayIsToday = computed(() => listDayKey(props.day) === listDayKey(props.now))
// Today's close, or a past day's made late; a future day has nothing to close.
const dayHasClose = computed(() => listDayKey(props.day) <= listDayKey(props.now))
watch(
  () => listDayKey(props.day),
  () => (dayFilter.value = 'all'),
)

// --- Week ---
const weekFilter = ref<ListWeekFilter>('pending')
const range = computed(() => {
  if (props.mode !== 'week' || !cashAllowed.value || props.days.length === 0) return null
  const first = props.days[0]!
  const last = props.days[props.days.length - 1]!
  return { start: new Date(first.getFullYear(), first.getMonth(), first.getDate()), end: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1) }
})
// Compared by value: a new array of the same days must not read the week again.
const rangeKey = computed(() => (range.value ? `${range.value.start.toISOString()}|${range.value.end.toISOString()}` : ''))
const stableRange = ref<{ start: Date; end: Date } | null>(null)
watch(rangeKey, () => (stableRange.value = range.value), { immediate: true })
const week = useWeekCloses(stableRange)
watch(
  () => props.refreshKey,
  () => {
    if (stableRange.value) void week.load()
  },
)

const totals = computed(() => listPaymentTotals(week.payments.value))
const visitsByDay = computed(() => {
  const m = new Map<string, ListVisit[]>()
  for (const v of props.visits) {
    if (v.stage === 'cancelled') continue
    const k = listDayKey(v.startsAt)
    ;(m.get(k) ?? m.set(k, []).get(k)!).push(v)
  }
  return m
})
const closes = computed<Record<string, ListDayClose>>(() => {
  if (!stableRange.value) return {}
  const out: Record<string, ListDayClose> = {}
  for (const d of props.days) {
    const k = listDayKey(d)
    const active = (visitsByDay.value.get(k)?.length ?? 0) > 0 || (totals.value.byDay[k] ?? 0) > 0
    out[k] = listDayCloseState(d, week.shifts.value, props.now, active)
  }
  return out
})
const cashByDay = computed(() => (stableRange.value ? totals.value.byDay : {}))
const unprocessedByDay = computed(() => {
  const out: Record<string, ListVisit[]> = {}
  for (const [k, vs] of visitsByDay.value) {
    const u = vs.filter((v) => v.unprocessed).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    if (u.length) out[k] = u
  }
  return out
})

function exportWeek() {
  const rows = listWeekCsv(week.payments.value, week.shifts.value, t, labelFor)
  const first = props.days[0]
  saveSheetFile(sheetCsv(rows), `${t('cash-week', 'caja-semana')}-${first ? listDayKey(first) : 'semana'}.csv`)
}
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1" data-cy="calendar-list">
    <template v-if="mode === 'day'">
      <CalendarListDayTable
        v-model:filter="dayFilter"
        :visits="visits"
        :now="now"
        :flow-steps="flowSteps"
        :privacy="privacy"
        :loading="loading"
        :read-only="readOnly"
        :caption="caption"
        @action="(a, id) => emit('action', a, id)"
        @open="(id) => emit('open', id)"
      />
      <CalendarListCashPanel
        v-if="cashAllowed && dayHasClose && !readOnly"
        class="hidden lg:flex"
        :day="dayIsToday ? null : day"
        :refresh-key="refreshKey"
        :clinic-name="clinicName"
        :privacy="privacy"
        @open="(id) => emit('open', id)"
        @show-unprocessed="dayFilter = 'unprocessed'"
        @more="emit('openCash')"
      />
    </template>
    <template v-else>
      <CalendarListWeekTable
        v-model:filter="weekFilter"
        :visits="visits"
        :days="days"
        :now="now"
        :closes="closes"
        :cash-by-day="cashByDay"
        :privacy="privacy"
        :loading="loading"
        :read-only="readOnly"
        @action="(a, id) => emit('action', a, id)"
        @open="(id) => emit('open', id)"
      />
      <CalendarListWeekPanel
        v-if="cashAllowed"
        class="hidden lg:flex"
        :days="days"
        :now="now"
        :closes="closes"
        :cash-by-day="cashByDay"
        :by-method="totals.byMethod"
        :total-cents="totals.totalCents"
        :bono-sessions="week.bonoSessionTimes.value.length"
        :unprocessed-by-day="unprocessedByDay"
        :clinic-name="clinicName"
        :loading="week.loading.value && week.shifts.value.length === 0 && week.payments.value.length === 0"
        :privacy="privacy"
        @process="(id) => emit('action', 'process', id)"
        @open-day="(k) => emit('openDay', k)"
        @open-cash="emit('openCash')"
        @export="exportWeek"
      />
    </template>
  </div>
</template>
