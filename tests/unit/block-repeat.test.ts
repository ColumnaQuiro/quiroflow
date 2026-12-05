// Pinned to Madrid so the clock-change case means the same on a laptop in
// Spain and on a CI runner in UTC (vitest runs each file in its own process).
import { describe, it, expect } from 'vitest'
import { BLOCK_REPEAT_MAX, blockAddDays, blockDayDiff, blockRepeatDays } from '../../utils/blockRepeat'

process.env.TZ = 'Europe/Madrid'

describe('blockRepeatDays', () => {
  it('weekly on the ticked weekdays, until the last day inclusive', () => {
    // Mon 7 Dec 2026, Mondays and Wednesdays until Mon 21 Dec.
    expect(blockRepeatDays('2026-12-07', { unit: 'week', every: 1, weekdays: [1, 3], until: '2026-12-21' })).toEqual([
      '2026-12-07',
      '2026-12-09',
      '2026-12-14',
      '2026-12-16',
      '2026-12-21',
    ])
  })

  it('every other week skips the weeks in between', () => {
    expect(blockRepeatDays('2026-12-07', { unit: 'week', every: 2, weekdays: [1], until: '2027-01-04' })).toEqual(['2026-12-07', '2026-12-21', '2027-01-04'])
  })

  it('keeps the first day even when its weekday is not ticked, and takes later days of its week', () => {
    // Wed 9 Dec, ticked Mon and Fri: Wed itself, then Fri 11, Mon 14.
    expect(blockRepeatDays('2026-12-09', { unit: 'week', every: 1, weekdays: [1, 5], until: '2026-12-14' })).toEqual(['2026-12-09', '2026-12-11', '2026-12-14'])
  })

  it('no weekdays ticked means the first day’s weekday', () => {
    expect(blockRepeatDays('2026-12-09', { unit: 'week', every: 1, weekdays: [], until: '2026-12-23' })).toEqual(['2026-12-09', '2026-12-16', '2026-12-23'])
  })

  it('daily, every N days, across the year end', () => {
    expect(blockRepeatDays('2026-12-30', { unit: 'day', every: 2, until: '2027-01-05' })).toEqual(['2026-12-30', '2027-01-01', '2027-01-03', '2027-01-05'])
  })

  it('monthly clamps the 31st to a shorter month and goes back', () => {
    expect(blockRepeatDays('2027-01-31', { unit: 'month', every: 1, until: '2027-04-30' })).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })

  it('crosses the March clock change on the right days', () => {
    expect(blockRepeatDays('2027-03-22', { unit: 'week', every: 1, weekdays: [1], until: '2027-04-05' })).toEqual(['2027-03-22', '2027-03-29', '2027-04-05'])
  })

  it('an end before the start is just the first day', () => {
    expect(blockRepeatDays('2026-12-07', { unit: 'day', every: 1, until: '2026-12-01' })).toEqual(['2026-12-07'])
  })

  it('is capped, so a mistyped year cannot write thousands of rows', () => {
    expect(blockRepeatDays('2026-12-07', { unit: 'day', every: 1, until: '2062-01-01' })).toHaveLength(BLOCK_REPEAT_MAX)
  })
})

describe('day arithmetic on date keys', () => {
  it('counts and adds whole days over a clock change', () => {
    expect(blockDayDiff('2027-03-27', '2027-03-29')).toBe(2)
    expect(blockAddDays('2027-03-27', 2)).toBe('2027-03-29')
    expect(blockAddDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})
