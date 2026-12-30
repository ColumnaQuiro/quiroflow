// Which of these days had its cash drawer counted and closed. A count is a
// fact about that moment and is never rewritten, so cash dated on a closed day
// leaves the day's report not matching its close: the forms that date a
// payment (PatientsPaymentDateDialog, composables/useAddPayment) say so.
export async function closedCashDays(supabase: any, accountId: string, days: string[]): Promise<string[]> {
  if (!days.length) return []
  const bounds = days.map((d) => {
    const start = new Date(`${d}T00:00:00`)
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    return { d, start, end }
  })
  const from = new Date(Math.min(...bounds.map((b) => b.start.getTime()))).toISOString()
  const until = new Date(Math.max(...bounds.map((b) => b.end.getTime()))).toISOString()
  const { data } = await supabase
    .from('cash_shifts')
    .select('opened_at, closed_at')
    .eq('account_id', accountId)
    .not('counted_cash_cents', 'is', null)
    .not('closed_at', 'is', null)
    .lt('opened_at', until)
    .gt('closed_at', from)
  const shifts = (data as { opened_at: string; closed_at: string }[] | null) ?? []
  return bounds.filter((b) => shifts.some((s) => new Date(s.opened_at) < b.end && new Date(s.closed_at) > b.start)).map((b) => b.d)
}
