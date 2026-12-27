import type { Ref } from 'vue'
import { sheetCsv } from '~/utils/sheetCsv'
import { saveSheetFile } from '~/utils/spreadsheetFile'
import { listDayCloseState, listDayKey, listPaymentTotals, listWeekCsv, type ListDayClose, type ListVisit } from '~/utils/calendarList'

// The week's cash, as "Cierres de la semana" (ListWeekPanel) shows it: each
// day's close, the takings by day and by method, and the visits still to
// process. Shared by the list (ListView, beside the week table) and the grid
// (CashSide, behind the calendar's cash icon), so both read the same week the
// same way.
//
// Reads nothing until `enabled`: the week's shifts and payments are only for
// someone with payments_allocate, and only while something shows them.
export function useListWeekCash(opts: {
  enabled: Ref<boolean>
  /** The days on screen, in order. */
  days: Ref<Date[]>
  /** Those days' visits (ListVisit): what is left to process, and which days had any. */
  visits: Ref<ListVisit[]>
  now: Ref<Date>
  /** Bumped after a write, so the week reads again. */
  refreshKey: Ref<number>
}) {
  const t = useT()
  const { labelFor } = usePaymentMethods()

  const range = computed(() => {
    if (!opts.enabled.value || opts.days.value.length === 0) return null
    const first = opts.days.value[0]!
    const last = opts.days.value[opts.days.value.length - 1]!
    return { start: new Date(first.getFullYear(), first.getMonth(), first.getDate()), end: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1) }
  })
  // Compared by value: a new array of the same days must not read the week again.
  const rangeKey = computed(() => (range.value ? `${range.value.start.toISOString()}|${range.value.end.toISOString()}` : ''))
  const stableRange = ref<{ start: Date; end: Date } | null>(null)
  watch(rangeKey, () => (stableRange.value = range.value), { immediate: true })
  const week = useWeekCloses(stableRange)
  watch(opts.refreshKey, () => {
    if (stableRange.value) void week.load()
  })

  const totals = computed(() => listPaymentTotals(week.payments.value))
  const visitsByDay = computed(() => {
    const m = new Map<string, ListVisit[]>()
    for (const v of opts.visits.value) {
      if (v.stage === 'cancelled') continue
      const k = listDayKey(v.startsAt)
      ;(m.get(k) ?? m.set(k, []).get(k)!).push(v)
    }
    return m
  })
  const closes = computed<Record<string, ListDayClose>>(() => {
    if (!stableRange.value) return {}
    const out: Record<string, ListDayClose> = {}
    for (const d of opts.days.value) {
      const k = listDayKey(d)
      const active = (visitsByDay.value.get(k)?.length ?? 0) > 0 || (totals.value.byDay[k] ?? 0) > 0
      out[k] = listDayCloseState(d, week.shifts.value, opts.now.value, active)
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
  /** First read only: a reload after a write keeps what is on screen. */
  const panelLoading = computed(() => week.loading.value && week.shifts.value.length === 0 && week.payments.value.length === 0)

  function exportWeek() {
    const rows = listWeekCsv(week.payments.value, week.shifts.value, t, labelFor)
    const first = opts.days.value[0]
    saveSheetFile(sheetCsv(rows), `${t('cash-week', 'caja-semana')}-${first ? listDayKey(first) : 'semana'}.csv`)
  }

  return { week, totals, closes, cashByDay, unprocessedByDay, panelLoading, exportWeek }
}
