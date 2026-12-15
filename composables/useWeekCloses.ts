import type { Ref } from 'vue'
import type { ListPayment, ListShift } from '~/utils/calendarList'

// The cash side of a week, for the calendar list's "Cierres de la semana"
// (components/calendar/ListWeekPanel.vue) and its day headers: every cash
// shift opened in the range, every payment taken in it and the bono
// sessions drawn in it. Read-only -- closing is today's shift, and that is
// useCashClose. What the rows MEAN (closed or not, takings per day) is
// utils/calendarList, pure.
//
// cash_shifts is readable with payments_allocate only (0097_cash_shifts.sql),
// which is the permission the panel is shown under; without it the reads
// answer empty and the panel is not drawn anyway.

export function useWeekCloses(range: Ref<{ start: Date; end: Date } | null>) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  const loading = ref(false)
  const shifts = ref<ListShift[]>([])
  const payments = ref<ListPayment[]>([])
  /** When each bono session of the range was drawn: visits paid for with no money that day. */
  const bonoSessionTimes = ref<string[]>([])
  let token = 0

  // One request for all three (week_cash_closes,
  // 20261215091727_week_cash_closes_in_one_request.sql), under the caller's
  // own policies like the three selects it replaced, and with no 1,000-row
  // cap to page past: a busy week's payments come back whole.
  async function load() {
    const r = range.value
    const accountId = store.accountId
    if (!r || !accountId) return
    const mine = ++token
    loading.value = true
    const { data, error } = await supabase.rpc('week_cash_closes' as never, { p_account_id: accountId, p_from: r.start.toISOString(), p_to: r.end.toISOString() } as never)
    if (mine !== token) return
    if (error) console.error('[useWeekCloses] could not read the week\'s closes:', (error as { message?: string }).message)
    const week = (error ? null : data) as { shifts?: ListShift[]; payments?: (ListPayment & { paid_at: string | null })[]; bono_session_times?: string[] } | null
    shifts.value = week?.shifts ?? []
    payments.value = (week?.payments ?? []).filter((x): x is ListPayment => !!x.paid_at)
    bonoSessionTimes.value = week?.bono_session_times ?? []
    loading.value = false
  }

  watch(range, () => void load(), { immediate: true })

  return { loading, shifts, payments, bonoSessionTimes, load }
}
