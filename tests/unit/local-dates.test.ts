import { describe, it, expect } from 'vitest'
import { addDays, addMonths, isSameDay, startOfDay, startOfMonth, startOfWeek, toDateKey } from '../../utils/localDates'

// Day arithmetic on Date objects in local time (utils/localDates), shared by
// the calendar and the screens that step through days and months.

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min)

describe('local day helpers', () => {
  it('keys a day as YYYY-MM-DD, padded', () => {
    expect(toDateKey(local(2026, 3, 5, 23, 59))).toBe('2026-03-05')
    expect(toDateKey(local(2026, 12, 17))).toBe('2026-12-17')
  })

  it('starts a day at midnight without touching the date given', () => {
    const d = local(2026, 12, 17, 15, 30)
    expect(startOfDay(d)).toEqual(local(2026, 12, 17))
    expect(d.getHours()).toBe(15)
  })

  it('starts a week on Monday, with Sunday in the week before', () => {
    expect(startOfWeek(local(2026, 12, 17, 10))).toEqual(local(2026, 12, 14)) // Thursday
    expect(startOfWeek(local(2026, 12, 14))).toEqual(local(2026, 12, 14)) // Monday
    expect(startOfWeek(local(2026, 12, 20, 22))).toEqual(local(2026, 12, 14)) // Sunday
    expect(startOfWeek(local(2027, 1, 1))).toEqual(local(2026, 12, 28)) // across a year
  })

  it('starts a month on the 1st', () => {
    expect(startOfMonth(local(2026, 2, 28, 12))).toEqual(local(2026, 2, 1))
  })

  it('adds days across months and keeps the time of day', () => {
    expect(addDays(local(2026, 12, 30, 9, 15), 3)).toEqual(local(2027, 1, 2, 9, 15))
    expect(addDays(local(2026, 3, 1), -1)).toEqual(local(2026, 2, 28))
  })

  it('adds months the way Date#setMonth does', () => {
    expect(addMonths(local(2026, 11, 15), 2)).toEqual(local(2027, 1, 15))
    expect(addMonths(local(2026, 1, 31), 1)).toEqual(local(2026, 3, 3))
  })

  it('compares days, not moments', () => {
    expect(isSameDay(local(2026, 12, 17, 0, 1), local(2026, 12, 17, 23, 59))).toBe(true)
    expect(isSameDay(local(2026, 12, 17, 23, 59), local(2026, 12, 18))).toBe(false)
  })
})
