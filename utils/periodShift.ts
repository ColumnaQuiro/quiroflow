// What a period in a report is compared with.

function isLastOfMonth(d: Date): boolean {
  return d.getDate() === new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

/**
 * The end of a period of whole months, `months` away: 31 March less one is 28
 * February, and the end of November less one is 31 October, not the 30th -- a
 * whole month is compared with a whole month.
 */
export function shiftPeriodEnd(to: Date, months: number): Date {
  const shifted = new Date(to)
  shifted.setDate(1)
  shifted.setMonth(shifted.getMonth() + months)
  const last = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate()
  shifted.setDate(isLastOfMonth(to) ? last : Math.min(to.getDate(), last))
  return shifted
}

/**
 * What a period so far is compared with: the same part of the one before. A
 * day, up to the same time of the day before; a week, up to the same weekday
 * and time of last week; a month, up to the same
 * date of last month; the rolling periods, the same length just before.
 */
export function previousSoFar(from: Date, soFar: Date, period?: string): { from: Date; to: Date } {
  if (period === 'today' || period === 'week') {
    const days = period === 'week' ? 7 : 1
    const back = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
    return { from: back(from), to: back(soFar) }
  }
  if (period === 'month' || period === 'lastMonth') {
    return { from: new Date(from.getFullYear(), from.getMonth() - 1, 1), to: shiftPeriodEnd(soFar, -1) }
  }
  return { from: new Date(from.getTime() - Math.max(0, soFar.getTime() - from.getTime())), to: from }
}
