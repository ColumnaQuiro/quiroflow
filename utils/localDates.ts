/**
 * Day arithmetic on Date objects in the browser's own time zone: the
 * calendar's days, weeks and months, and the screens that step through them.
 *
 * These had been written out again in nine screens, each the same. For dates
 * as "YYYY-MM-DD" strings at the clinic (server code, automations, care
 * plans) use addDaysToDate, addMonthsToDate and clinicDateOf in
 * utils/clinicClock.ts instead.
 */

/** "2026-12-17" for the day `d` falls on here. */
export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Midnight at the start of `d`'s day. */
export function startOfDay(d: Date): Date {
  const c = new Date(d)
  c.setHours(0, 0, 0, 0)
  return c
}

/** Midnight on the Monday of `d`'s week (a Sunday belongs to the week before). */
export function startOfWeek(d: Date): Date {
  const c = startOfDay(d)
  const day = c.getDay()
  c.setDate(c.getDate() + (day === 0 ? -6 : 1 - day))
  return c
}

/** Midnight on the 1st of `d`'s month. */
export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

/** `d` moved by `n` calendar days, keeping its time of day across a clock change. */
export function addDays(d: Date, n: number): Date {
  const c = new Date(d)
  c.setDate(c.getDate() + n)
  return c
}

/** `d` moved by `n` months, the way Date#setMonth does: 31 Jan + 1 is 3 Mar. */
export function addMonths(d: Date, n: number): Date {
  const c = new Date(d)
  c.setMonth(c.getMonth() + n)
  return c
}

/** Whether two moments fall on the same day here. */
export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}
