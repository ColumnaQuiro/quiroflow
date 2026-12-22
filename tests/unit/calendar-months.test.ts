import { describe, expect, it } from 'vitest'
import { firstOfMonth, markedDayStyle, monthDayKey, monthDayNumber, monthsBaseFor, monthWeeks, patientMonths } from '../../utils/calendarMonths'

const d = (y: number, m: number, day: number, h = 0) => new Date(y, m - 1, day, h)

describe('monthWeeks', () => {
  it('starts on Monday and leaves other months out', () => {
    // December 2026 starts on a Tuesday and has 31 days.
    const weeks = monthWeeks(d(2026, 12, 1))
    expect(weeks).toHaveLength(5)
    expect(weeks[0]![0]).toBeNull()
    expect(weeks[0]![1]!.getDate()).toBe(1)
    expect(weeks[4]![3]!.getDate()).toBe(31)
    expect(weeks[4]!.slice(4)).toEqual([null, null, null])
    expect(weeks.every((w) => w.length === 7)).toBe(true)
  })
  it('gives a month that fills its weeks no extra row', () => {
    // February 2027: Monday 1st to Sunday 28th.
    expect(monthWeeks(d(2027, 2, 1))).toHaveLength(4)
  })
})

describe('monthDayNumber', () => {
  it('is one apart for consecutive days, across the clock change too', () => {
    expect(monthDayNumber(d(2026, 10, 26)) - monthDayNumber(d(2026, 10, 25, 23))).toBe(1)
    expect(monthDayKey(d(2026, 3, 5, 23))).toBe('2026-03-05')
  })
})

describe('monthsBaseFor', () => {
  const dec = d(2026, 12, 1)
  it('stays put while both months already show the days on screen', () => {
    expect(monthsBaseFor(d(2027, 1, 11), d(2027, 1, 17), dec, 2)).toBe(dec)
    expect(monthsBaseFor(d(2026, 12, 28), d(2027, 1, 3), dec, 2)).toBe(dec)
  })
  it('moves to the first day on screen once they leave', () => {
    expect(monthDayKey(monthsBaseFor(d(2027, 2, 1), d(2027, 2, 7), dec, 2))).toBe('2027-02-01')
    expect(monthDayKey(monthsBaseFor(d(2027, 1, 25), d(2027, 2, 2), dec, 2))).toBe('2027-01-01')
    expect(monthDayKey(monthsBaseFor(d(2026, 11, 2), d(2026, 11, 8), dec, 2))).toBe('2026-11-01')
  })
  it('with one month takes the one most of the week is in', () => {
    expect(monthDayKey(monthsBaseFor(d(2026, 11, 30), d(2026, 12, 6), d(2026, 11, 1), 1))).toBe('2026-12-01')
  })
  it('counts months across the year', () => {
    expect(monthDayKey(firstOfMonth(dec, 1))).toBe('2027-01-01')
  })
})

describe('patientMonths', () => {
  const visits = [d(2026, 12, 3, 10), d(2026, 12, 22, 9), d(2026, 12, 29, 10), d(2027, 1, 12, 10), d(2027, 2, 9, 10)].map((x) => x.toISOString())
  it('counts each month shown, and what is still ahead in it', () => {
    const [dec, jan] = patientMonths(visits, d(2026, 12, 1), 2, d(2026, 12, 22, 12))
    expect(dec).toMatchObject({ total: 3, remaining: 1, over: false })
    expect(jan).toMatchObject({ total: 1, remaining: 1, over: false })
  })
  it('says a month is over only once its last day has gone', () => {
    expect(patientMonths(visits, d(2026, 12, 1), 1, d(2026, 12, 31, 23))[0]!.over).toBe(false)
    expect(patientMonths(visits, d(2026, 12, 1), 1, d(2027, 1, 1, 0))[0]!.over).toBe(true)
  })
})

describe('markedDayStyle', () => {
  it('is solid ahead, a tint of the same colour behind, and nothing without one', () => {
    expect(markedDayStyle('#2563eb', false)).toHaveProperty('--mark-on')
    expect(markedDayStyle('#2563eb', true)!.background).toContain('color-mix')
    expect(markedDayStyle(null, false)).toBeNull()
  })
})
