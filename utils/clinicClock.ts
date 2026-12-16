// A clinic's own local time, from its time zone (clinics.timezone). The
// server runs in UTC, and a clinic can be anywhere: "9:00" and "today" have to
// be read in the clinic's zone, not the server's and not always Madrid's.
//
// Read from the actual wall clock at `now`, so the boundaries stay right
// across a daylight-saving change, which a fixed offset would get wrong twice
// a year.
export const DEFAULT_CLINIC_TIMEZONE = 'Europe/Madrid'

// One formatter per time zone and shape, kept. Building an Intl.DateTimeFormat
// is by far the slow part of reading a clinic's clock (~90 µs each, against a
// few µs to use one), and the importers ask for one or two per appointment:
// for a clinic with 33,595 appointments, rebuilding it on every call was nine
// of the eleven seconds the Appointments step spent planning, on every slice,
// and on a function slower than a laptop that planning alone ran past its 60 s
// (Horizon, 2 Dec 2026).
const formatters = new Map<string, Intl.DateTimeFormat>()
function cachedFormatter(shape: string, timeZone: string, options: Intl.DateTimeFormatOptions, locale = 'en-US') {
  const key = `${shape}|${timeZone}`
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { ...options, timeZone })
    formatters.set(key, f)
  }
  return f
}

export function wallClock(now: Date, timeZone: string) {
  const fmt = cachedFormatter('clock', timeZone || DEFAULT_CLINIC_TIMEZONE, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }, 'en-GB')
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]))
  // Intl writes midnight as "24" in some runtimes.
  const hour = Number(parts.hour) % 24
  return { hour, minute: Number(parts.minute), second: Number(parts.second) }
}

/** The clinic's "today" as a UTC instant range, and how far into it `now` is. */
export function localDay(now: Date, timeZone: string) {
  const { hour, minute, second } = wallClock(now, timeZone)
  const secondsSinceMidnight = hour * 3600 + minute * 60 + second
  const start = new Date(now.getTime() - secondsSinceMidnight * 1000 - now.getMilliseconds())
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { start, end, minutesSinceMidnight: hour * 60 + minute }
}

/** How far `timeZone` is ahead of UTC at `at`, in minutes (Madrid in July: 120). */
export function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    cachedFormatter('offset', timeZone || DEFAULT_CLINIC_TIMEZONE, { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second))
  return Math.round((asUtc - at.getTime()) / 60000)
}

/** The UTC instant a calendar date ("2026-12-24") begins at the clinic. */
export function startOfLocalDate(date: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d)
  // Twice: the offset at the guess can differ from the offset at the answer
  // when the date is the day the clocks change.
  let at = new Date(guess - zoneOffsetMinutes(new Date(guess), timeZone) * 60000)
  at = new Date(guess - zoneOffsetMinutes(at, timeZone) * 60000)
  return at
}

/** The next calendar date after `date`, as YYYY-MM-DD. */
export function nextDate(date: string): string {
  return addDaysToDate(date, 1)
}

// Arithmetic on calendar dates ('YYYY-MM-DD'), done in UTC so no zone or
// summer-time change can move the day. There were six private copies of the
// first (careStreak, carePlanPeriods, automationTiming, receptionistHandover,
// the app's carePlan), one of them exported as a bare `addDays` that every
// component writing its own Date-based `addDays` then shadowed.

/** YYYY-MM-DD plus whole days (negative goes back). */
export function addDaysToDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10)
}

/** YYYY-MM-DD plus calendar months, clamped to the month's end (31 Jan + 1 = 28 Feb). */
export function addMonthsToDate(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y!, m! - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y!, m! - 1 + months, Math.min(d!, last))).toISOString().slice(0, 10)
}

/**
 * The UTC instant of a wall-clock time on a calendar date at the clinic:
 * "2026-03-14" + "09:00" in Europe/Madrid -> 08:00Z.
 *
 * Two passes because the offset depends on the instant being solved for: the
 * first guess reads it at the naive-UTC reading of the wall clock, which is
 * wrong for the hours around a daylight-saving switch. Re-reading it at the
 * corrected instant settles it. Moved here from the public API's availability
 * endpoint so the booking page and the app build slots the same way.
 */
export function wallClockToUtc(date: string, hhmm: string, timeZone: string): number {
  const [hours, minutes] = hhmm.split(':').map(Number)
  const naive = Date.parse(`${date}T00:00:00Z`) + (hours * 60 + minutes) * 60000
  let instant = naive - zoneOffsetMinutes(new Date(naive), timeZone) * 60000
  const settled = naive - zoneOffsetMinutes(new Date(instant), timeZone) * 60000
  if (settled !== instant) instant = settled
  return instant
}

/** The calendar date it is at the clinic at `at`, as YYYY-MM-DD. */
export function clinicDateOf(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    cachedFormatter('date', timeZone || DEFAULT_CLINIC_TIMEZONE, { year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

/**
 * Today at the clinic, as YYYY-MM-DD. Use this, never
 * `new Date().toISOString().slice(0, 10)`: that is today in UTC, which in
 * Spain is still yesterday until 01:00 (02:00 in summer), so anything
 * stamped, filtered or defaulted to "today" in that hour lands a day early.
 * Without a time zone it reads Madrid's, the zone every clinic had until the
 * first one elsewhere; a screen that knows the clinic's passes it.
 */
export function clinicToday(timeZone: string = DEFAULT_CLINIC_TIMEZONE, now: Date = new Date()): string {
  return clinicDateOf(now, timeZone)
}

/** The calendar date `days` before (or, negative, after) today at the clinic. */
export function clinicDaysAgo(days: number, timeZone: string = DEFAULT_CLINIC_TIMEZONE, now: Date = new Date()): string {
  const [y, m, d] = clinicDateOf(now, timeZone).split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! - days)).toISOString().slice(0, 10)
}

/** "YYYY-MM-DD HH:MM" on the clinic's clock: how the receptionist's tools name a visit. */
export function clinicStamp(iso: string, timeZone: string): string {
  const at = new Date(iso)
  const hm = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: timeZone || DEFAULT_CLINIC_TIMEZONE })
  return `${clinicDateOf(at, timeZone)} ${hm}`
}
