// When a membership's autopay should take its first charge.
//
// The usual way to start a membership is to take the first period at the
// desk, in cash or by card, when it is activated, and let autopay collect from
// the next one on. A card autopay used to start the moment it was set up, so a
// patient who had just paid at the desk paid the same period again. Counting
// what was already paid for the membership since it started says how many
// periods are covered, and the first one that is not is where autopay starts.

export type MembershipBillingInterval = 'day' | 'week' | 'month' | 'year'

/** YYYY-MM-DD of a local date. */
function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Moves a YYYY-MM-DD date on by `count` intervals. A month or a year that has
 * no such day ends on its last day (31 Jan + 1 month = 28/29 Feb), rather
 * than spilling into the month after, as Date#setMonth does.
 */
export function addMembershipInterval(day: string, interval: MembershipBillingInterval, count: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  if (interval === 'day' || interval === 'week') {
    return isoDay(new Date(y, m - 1, d + count * (interval === 'week' ? 7 : 1)))
  }
  const months = interval === 'year' ? count * 12 : count
  const target = new Date(y, m - 1 + months, 1)
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return isoDay(new Date(target.getFullYear(), target.getMonth(), Math.min(d, lastDay)))
}

/**
 * The first day autopay should charge, as YYYY-MM-DD, or null to charge now:
 * nothing is covered yet, or the periods paid run out on or before today.
 *
 * `startedOn` is the membership's start date (YYYY-MM-DD), `paidCents` what
 * has been paid for it since then, and only whole periods count -- a partial
 * payment leaves that period still to collect.
 */
export function membershipAutopayStartDate(opts: { startedOn: string; interval: MembershipBillingInterval; intervalCount: number; priceCents: number; paidCents: number; today: string }): string | null {
  if (opts.priceCents <= 0 || opts.intervalCount <= 0) return null
  const periodsPaid = Math.floor(opts.paidCents / opts.priceCents)
  if (periodsPaid <= 0) return null
  const start = addMembershipInterval(opts.startedOn, opts.interval, periodsPaid * opts.intervalCount)
  return start > opts.today ? start : null
}

export function localIsoDay(date: Date | string): string {
  return isoDay(typeof date === 'string' ? new Date(date) : date)
}
