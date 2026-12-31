import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computePresetRange } from '../../composables/useDateRangePresets'
import { previousSoFar, shiftPeriodEnd } from '../../utils/periodShift'

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('shiftPeriodEnd', () => {
  it('compares a whole month with a whole month', () => {
    expect(ymd(shiftPeriodEnd(new Date(2026, 10, 30, 23, 59), -1))).toBe('2026-10-31')
    expect(ymd(shiftPeriodEnd(new Date(2027, 1, 28, 23, 59), -1))).toBe('2027-01-31')
    expect(ymd(shiftPeriodEnd(new Date(2027, 2, 31, 23, 59), -1))).toBe('2027-02-28')
  })
  it('keeps the date of a month still running', () => {
    expect(ymd(shiftPeriodEnd(new Date(2026, 10, 17), -1))).toBe('2026-10-17')
    expect(ymd(shiftPeriodEnd(new Date(2027, 2, 30), -1))).toBe('2027-02-28')
  })
})

describe('previousSoFar', () => {
  it('compares Monday with the Monday before, not with Sunday', () => {
    const p = previousSoFar(new Date(2026, 11, 28), new Date(2026, 11, 28, 13, 0), 'week')
    expect([ymd(p.from), ymd(p.to), p.to.getHours()]).toEqual(['2026-12-21', '2026-12-21', 13])
  })
  it('compares today with the same hours of yesterday', () => {
    const p = previousSoFar(new Date(2027, 0, 1), new Date(2027, 0, 1, 13, 0), 'today')
    expect([ymd(p.from), p.from.getHours(), ymd(p.to), p.to.getHours()]).toEqual(['2026-12-31', 0, '2026-12-31', 13])
  })
  it('compares a month up to today with the same dates of the one before', () => {
    const p = previousSoFar(new Date(2027, 0, 1), new Date(2027, 0, 4, 9), 'month')
    expect([ymd(p.from), ymd(p.to)]).toEqual(['2026-12-01', '2026-12-04'])
    const whole = previousSoFar(new Date(2026, 10, 1), new Date(2026, 10, 30, 23, 59), 'lastMonth')
    expect([ymd(whole.from), ymd(whole.to)]).toEqual(['2026-10-01', '2026-10-31'])
  })
  it('takes the same length just before for a rolling period', () => {
    const p = previousSoFar(new Date(2026, 11, 21), new Date(2026, 11, 28), 'last7')
    expect([ymd(p.from), ymd(p.to)]).toEqual(['2026-12-14', '2026-12-21'])
  })
})

describe('computePresetRange on the last days of January', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('still covers twelve months', () => {
    vi.setSystemTime(new Date(2027, 0, 31, 12))
    expect(computePresetRange({ label: '', labelEs: '', months: 12 }).from).toBe('2026-02-01')
    expect(computePresetRange({ label: '', labelEs: '', months: 3 }).from).toBe('2026-11-01')
  })
})
