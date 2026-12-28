import { monthResult, type MonthResult } from '~/utils/collabMonth'
import { clinicDateOf } from '~/utils/clinicClock'

// ?year=YYYY: each month's result, for Impuestos and Año. Closed months come
// from their copy; the open ones are worked out, two at a time.
export default defineEventHandler(async (event) => {
  const { admin, accountId } = await requireCollabAccess(event, { ownerOnly: true })
  const year = String(getQuery(event).year ?? '')
  if (!/^20\d{2}$/.test(year)) throw createError({ statusCode: 400, statusMessage: 'year must be YYYY' })
  const tz = await collabTimeZone(admin, accountId)
  const now = clinicDateOf(new Date(), tz).slice(0, 7)
  const { data: costs, error } = await admin.from('month_accounts').select('month, fixed_costs_cents').eq('account_id', accountId).gte('month', `${year}-01-01`).lte('month', `${year}-12-31`)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  const costOf = new Map((costs ?? []).map((c) => [c.month.slice(0, 7), c.fixed_costs_cents]))

  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= now)
  const out: { month: string; closed: boolean; reserveEndCents: number; result: MonthResult }[] = []
  for (let i = 0; i < months.length; i += 2) {
    out.push(...await Promise.all(months.slice(i, i + 2).map(async (month) => {
      const { data, closedAt } = await loadCollabMonth(admin, accountId, month, tz)
      return { month, closed: !!closedAt, reserveEndCents: data.reserve.endCents, result: monthResult(data, costOf.get(month) ?? null) }
    })))
  }
  return { year, months: out }
})
