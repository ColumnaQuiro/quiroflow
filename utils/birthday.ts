import { DEFAULT_CLINIC_TIMEZONE } from './clinicClock'

// "Is it this patient's birthday today?" -- where the clinic is, not in UTC.
// The server runs in UTC, so reading "today" off its clock put a Madrid
// patient's birthday greeting on the wrong day for the first hour or two of
// every day (22:00-24:00 UTC is already tomorrow in Madrid).

/** The calendar date at `now` in `timeZone`, as YYYY-MM-DD. */
export function localDateString(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: timeZone || DEFAULT_CLINIC_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/**
 * The calendar date ("2027-03-14") a date of birth ("1990-03-14") falls on in
 * `year`, or null for a date of birth that is not one. Someone born on
 * 29 February has it on 28 February in a year without one, so they are not
 * skipped three years in four: the calendar's cake, the birthday automation
 * and Reports > Birthdays all read it from here.
 */
export function birthdayInYear(dateOfBirth: string | null | undefined, year: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfBirth ?? '')
  if (!m) return null
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const yyyy = String(year).padStart(4, '0')
  if (month === 2 && day === 29 && !isLeapYear(year)) return `${yyyy}-02-28`
  return `${yyyy}-${m[2]}-${m[3]}`
}

/**
 * Whether a date of birth ("1990-09-27") falls on a calendar date, compared
 * as month and day (birthdayInYear): 29 February on 28 February in a year
 * that has no 29th.
 */
export function isBirthdayOn(dateOfBirth: string | null | undefined, localDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(localDate)) return false
  return birthdayInYear(dateOfBirth, Number(localDate.slice(0, 4))) === localDate.slice(0, 10)
}
