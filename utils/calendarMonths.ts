import { calendarBlockColors } from './calendarPalette'

// What the calendar's months share, whether they are the column at the left
// (CalendarMonthColumn) or the row over the grid (CalendarMonthStrip).

/** "YYYY-MM-DD" in local time. */
export function monthDayKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** A day as a whole number, so days compare whatever their hour or DST. */
export function monthDayNumber(d: Date) {
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5)
}
export function firstOfMonth(d: Date, plus = 0) {
  return new Date(d.getFullYear(), d.getMonth() + plus, 1)
}
/** The month's weeks, Monday first, with null where a week has another month's day. */
export function monthWeeks(month: Date): (Date | null)[][] {
  const y = month.getFullYear()
  const m = month.getMonth()
  const lead = (new Date(y, m, 1).getDay() + 6) % 7
  const count = new Date(y, m + 1, 0).getDate()
  const cells: (Date | null)[] = Array.from({ length: lead }, () => null)
  for (let d = 1; d <= count; d++) cells.push(new Date(y, m, d))
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
}
/** Where the months should start for the days on screen: they stay put while
 *  they already show them all. One month cannot show a week across two, so it
 *  takes the one most of its days are in. */
export function monthsBaseFor(start: Date, end: Date, base: Date, count: number) {
  const at = (d: Date) => (d.getFullYear() - base.getFullYear()) * 12 + d.getMonth() - base.getMonth()
  if (at(start) >= 0 && at(end) < count) return base
  return firstOfMonth(count > 1 ? start : new Date((start.getTime() + end.getTime()) / 2))
}

/** One month of the hovered patient's visits: how many, and how many still ahead. */
export interface PatientMonth {
  month: Date
  total: number
  remaining: number
  /** Its last day is before today: it has none left, so it says how many it had. */
  over: boolean
}
export function patientMonths(startsAt: string[], base: Date, count: number, now = new Date()): PatientMonth[] {
  const days = startsAt.map((s) => new Date(s))
  return Array.from({ length: count }, (_, i) => {
    const month = firstOfMonth(base, i)
    const end = firstOfMonth(base, i + 1)
    const own = days.filter((d) => d >= month && d < end)
    return { month, total: own.length, remaining: own.filter((d) => d >= now).length, over: end <= new Date(now.getFullYear(), now.getMonth(), now.getDate()) }
  })
}

// A marked day in its type's colour, as the grid paints the visit: solid
// ahead of today with the text the block would use on it, a pale tint of it
// before today. No usable colour: null, and the caller uses the brand.
export function markedDayStyle(color: string | null, past: boolean): Record<string, string> | null {
  const c = calendarBlockColors(color)
  if (!c) return null
  if (past) return { background: `color-mix(in srgb, ${c.fill} 32%, rgb(var(--color-surface)))`, color: 'rgb(var(--color-ink-900))' }
  // The text colour goes through a variable (as AppointmentBlock's --appt-on),
  // read by the class in the template.
  return { background: c.fill, '--mark-on': c.text }
}
