<script setup lang="ts">
import type { ListVisit } from '~/utils/calendarList'

// The calendar's cash icon (canvas BTohGB4f, 8 Dec 2026): the same close the
// list shows beside its table, here beside the grid. A day (or the month) is
// "Cierre de caja" (ListCashPanel) -- today's shift, or a past day's made
// late; a week is "Cierres de la semana" (ListWeekPanel), read the way the
// list reads it (useListWeekCash). At lg+ it is a column on the right, like
// the "Hoy en la clínica" drawer; below that it slides over the grid.

const props = withDefaults(
  defineProps<{
    mode: 'day' | 'week'
    /** Day mode: a past day to close late; null for today's shift. */
    day?: Date | null
    /** Week mode: the days on screen, in order. */
    days?: Date[]
    /** Week mode: those days' visits. */
    visits?: ListVisit[]
    now?: Date
    refreshKey?: number
    clinicName?: string | null
    privacy?: boolean
  }>(),
  { day: null, days: () => [], visits: () => [], now: () => new Date(), refreshKey: 0, clinicName: null, privacy: false },
)
const emit = defineEmits<{
  close: []
  /** A visit chip in the day close. */
  open: [appointmentId: string]
  /** The week's "Procesarla": the first of that day's unprocessed visits. */
  process: [visitId: string]
  /** The week's "Abrir cierre del miércoles"; 'YYYY-MM-DD'. */
  openDay: [dayKey: string]
  /** The full cash dialog: "Entradas y salidas…" / "Abrir cierre de hoy". */
  openCash: []
}>()

const { can } = usePermission()
const { week, totals, closes, cashByDay, unprocessedByDay, panelLoading, exportWeek } = useListWeekCash({
  enabled: computed(() => props.mode === 'week' && can('payments_allocate')),
  days: toRef(props, 'days'),
  visits: toRef(props, 'visits'),
  now: toRef(props, 'now'),
  refreshKey: toRef(props, 'refreshKey'),
})
</script>

<template>
  <div class="fixed inset-0 z-30 bg-scrim/40 lg:hidden" @click="emit('close')" /> <!-- ui-primitives-ok: a column of the calendar from lg, over the grid below it -->
  <div class="fixed inset-y-0 right-0 z-40 flex w-[432px] max-w-[92vw] lg:static lg:z-auto lg:w-auto" data-cy="calendar-cash-side" :data-mode="mode">
    <CalendarListCashPanel
      v-if="mode === 'day'"
      :day="day"
      :refresh-key="refreshKey"
      :clinic-name="clinicName"
      :privacy="privacy"
      closable
      :list-link="false"
      @open="(id) => emit('open', id)"
      @more="emit('openCash')"
      @close="emit('close')"
    />
    <CalendarListWeekPanel
      v-else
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
      closable
      @process="(id) => emit('process', id)"
      @open-day="(k) => emit('openDay', k)"
      @open-cash="emit('openCash')"
      @export="exportWeek"
      @close="emit('close')"
    />
  </div>
</template>
