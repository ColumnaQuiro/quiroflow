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

const PAGE = 1000

export function useWeekCloses(range: Ref<{ start: Date; end: Date } | null>) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  const loading = ref(false)
  const shifts = ref<ListShift[]>([])
  const payments = ref<ListPayment[]>([])
  /** When each bono session of the range was drawn: visits paid for with no money that day. */
  const bonoSessionTimes = ref<string[]>([])
  let token = 0

  // A busy week passes the API's 1,000-row cap on payments, and a total cut
  // off at the cap would be a wrong figure rather than a slow one.
  async function readAll<R>(page: (from: number, to: number) => PromiseLike<{ data: R[] | null; error: unknown }>): Promise<R[]> {
    const out: R[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await page(from, from + PAGE - 1)
      if (error || !data) break
      out.push(...data)
      if (data.length < PAGE) break
    }
    return out
  }

  async function load() {
    const r = range.value
    const accountId = store.accountId
    if (!r || !accountId) return
    const mine = ++token
    loading.value = true
    const from = r.start.toISOString()
    const to = r.end.toISOString()
    const [s, p, b] = await Promise.all([
      readAll<ListShift>((a, z) =>
        supabase
          .from('cash_shifts')
          .select('opened_at, closed_at, note, counted_cash_cents, expected_cash_cents, late_closed_at')
          .eq('account_id', accountId)
          .gte('opened_at', from)
          .lt('opened_at', to)
          .order('opened_at')
          .range(a, z),
      ),
      readAll<ListPayment & { paid_at: string | null }>((a, z) =>
        supabase.from('payments').select('amount_cents, method, paid_at').eq('account_id', accountId).gte('paid_at', from).lt('paid_at', to).order('paid_at').range(a, z),
      ),
      readAll<{ used_at: string }>((a, z) => supabase.from('package_sessions').select('used_at').eq('account_id', accountId).gte('used_at', from).lt('used_at', to).order('used_at').range(a, z)),
    ])
    if (mine !== token) return
    shifts.value = s
    payments.value = p.filter((x): x is ListPayment => !!x.paid_at)
    bonoSessionTimes.value = b.map((x) => x.used_at)
    loading.value = false
  }

  watch(range, () => void load(), { immediate: true })

  return { loading, shifts, payments, bonoSessionTimes, load }
}
