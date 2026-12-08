<script setup lang="ts">
import { listDayKey, type ListAction, type ListDayFilter, type ListVisit, type ListWeekFilter } from '~/utils/calendarList'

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
const { week, totals, closes, cashByDay, unprocessedByDay, panelLoading, exportWeek } = useListWeekCash({
  enabled: computed(() => props.mode === 'week' && cashAllowed.value),
  days: toRef(props, 'days'),
  visits: toRef(props, 'visits'),
  now: toRef(props, 'now'),
  refreshKey: toRef(props, 'refreshKey'),
})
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
        :loading="panelLoading"
        :privacy="privacy"
        @process="(id) => emit('action', 'process', id)"
        @open-day="(k) => emit('openDay', k)"
        @open-cash="emit('openCash')"
        @export="exportWeek"
      />
    </template>
  </div>
</template>
