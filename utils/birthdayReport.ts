import { birthdayInYear } from './birthday'
import { clinicDateOf } from './clinicClock'

// Reports > Birthdays: whose birthday falls in a period, on which date, and
// how old they turn. Pure, so the period and the matching can be pinned in a
// spec; pages/reports/birthdays.vue reads the patients and draws the rows.
//
// A birthday is the date of birth's month and day in a given year
// (utils/birthday birthdayInYear) -- the rule the calendar's cake and the
// birthday automation read too, so the three never disagree about a day.
// "Today" is the clinic's, not the browser's or UTC's.

export type BirthdayPeriod = 'today' | 'week' | 'month' | 'next_month' | 'custom'

/** A month and day, "12-09". The year is not part of a custom range. */
export type MonthDay = string

/** Inclusive calendar dates, YYYY-MM-DD. */
export interface BirthdaySpan {
  from: string
  to: string
}

function iso(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
}
function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number)
  return [y, m, d]
}

/** A month and day in `year`; 29 February is 28 February, or 1 March as a range's start, in a year without one. */
function monthDayIn(year: number, md: MonthDay, edge: 'from' | 'to'): string {
  const [m, d] = md.split('-').map(Number)
  if (m === 2 && d === 29) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    if (!leap) return edge === 'from' ? iso(year, 3, 1) : iso(year, 2, 28)
  }
  return iso(year, m, d)
}

export function isMonthDay(md: string | null | undefined): md is MonthDay {
  const m = /^(\d{2})-(\d{2})$/.exec(md ?? '')
  if (!m) return false
  const month = Number(m[1])
  const day = Number(m[2])
  if (month < 1 || month > 12 || day < 1) return false
  // 2000 is a leap year, so 29 February is a day a range may name.
  return day <= new Date(Date.UTC(2000, month, 0)).getUTCDate()
}

/**
 * The dates a period covers, at the clinic (`timeZone`) at `now`.
 *
 *  - today:      the clinic's date.
 *  - week:       Monday to Sunday of this week.
 *  - month:      this calendar month; next_month the one after.
 *  - custom:     a month-day range, the year left out ("20 Dec - 10 Jan"
 *                runs into the next year). It is the next time that range
 *                comes round: the one under way, or the next one if this
 *                year's has passed.
 */
export function birthdayPeriodSpan(period: BirthdayPeriod, opts: { now: Date; timeZone: string; custom?: { from: MonthDay; to: MonthDay } | null }): BirthdaySpan {
  const today = clinicDateOf(opts.now, opts.timeZone)
  const [y, m, d] = parts(today)
  switch (period) {
    case 'today':
      return { from: today, to: today }
    case 'week': {
      const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 // Monday 0
      return { from: iso(y, m, d - weekday), to: iso(y, m, d - weekday + 6) }
    }
    case 'month':
      return { from: iso(y, m, 1), to: iso(y, m + 1, 0) }
    case 'next_month':
      return { from: iso(y, m + 1, 1), to: iso(y, m + 2, 0) }
    case 'custom': {
      const c = opts.custom
      if (!c || !isMonthDay(c.from) || !isMonthDay(c.to)) return { from: today, to: today }
      const wraps = c.to < c.from
      const span = (year: number) => ({ from: monthDayIn(year, c.from, 'from'), to: monthDayIn(wraps ? year + 1 : year, c.to, 'to') })
      // Last year's range can still be under way (20 Dec - 10 Jan, on 5 Jan).
      for (const year of [y - 1, y]) {
        const s = span(year)
        if (s.to >= today) return s
      }
      return span(y + 1)
    }
  }
}

export interface BirthdayHit<P> {
  patient: P
  /** The date of the birthday in the span, YYYY-MM-DD. */
  date: string
  /** The age they turn that day. */
  turns: number
}

/**
 * The patients whose birthday falls in `span`, each once (on the first
 * occurrence, should a span run past a year), ordered by that date. Patients
 * with the same date keep the order they came in, so a caller sorting them by
 * name first gets them by date and then by name. Someone not yet born, or
 * turning 0, is not a birthday.
 */
export function birthdaysInSpan<P extends { date_of_birth: string | null }>(patients: P[], span: BirthdaySpan): BirthdayHit<P>[] {
  const fromYear = Number(span.from.slice(0, 4))
  const toYear = Number(span.to.slice(0, 4))
  const hits: BirthdayHit<P>[] = []
  for (const patient of patients) {
    const born = Number((patient.date_of_birth ?? '').slice(0, 4))
    for (let year = fromYear; year <= toYear; year++) {
      const date = birthdayInYear(patient.date_of_birth, year)
      if (!date || date < span.from || date > span.to) continue
      if (year - born >= 1) hits.push({ patient, date, turns: year - born })
      break
    }
  }
  return hits.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}
