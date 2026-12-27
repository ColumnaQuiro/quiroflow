import { describe, expect, it } from 'vitest'
import { blockRangeOn, blockTimesOf, shiftedSeries } from '../../mobile/utils/blockRows'

const TZ = 'Europe/Madrid'

describe('the app’s block form', () => {
  it('reads a saved block on the clinic’s clock', () => {
    expect(blockTimesOf({ starts_at: '2026-01-12T12:00:00Z', ends_at: '2026-01-12T13:30:00Z' }, TZ)).toEqual({ day: '2026-01-12', endDay: '2026-01-12', wholeDay: false, from: '13:00', to: '14:30' })
  })

  it('reads midnight to midnight as whole days', () => {
    expect(blockTimesOf({ starts_at: '2026-01-11T23:00:00Z', ends_at: '2026-01-14T23:00:00Z' }, TZ)).toMatchObject({ day: '2026-01-12', endDay: '2026-01-14', wholeDay: true })
  })

  it('writes back what it read', () => {
    for (const row of [
      { starts_at: '2026-01-12T12:00:00.000Z', ends_at: '2026-01-12T13:30:00.000Z' },
      { starts_at: '2026-01-11T23:00:00.000Z', ends_at: '2026-01-14T23:00:00.000Z' },
    ]) {
      const times = blockTimesOf(row, TZ)
      expect(blockRangeOn(times.day, times, TZ)).toEqual(row)
    }
  })

  it('keeps the hour across a clock change', () => {
    const times = { day: '2026-03-23', endDay: '2026-03-23', wholeDay: false, from: '13:00', to: '14:00' }
    expect(blockRangeOn('2026-03-23', times, TZ)?.starts_at).toBe('2026-03-23T12:00:00.000Z')
    expect(blockRangeOn('2026-03-30', times, TZ)?.starts_at).toBe('2026-03-30T11:00:00.000Z')
  })

  it('answers null for a half-typed time', () => {
    expect(blockRangeOn('2026-03-23', { day: '2026-03-23', endDay: '2026-03-23', wholeDay: false, from: '', to: '14:00' }, TZ)).toBeNull()
  })

  it('moves every row of a series by as many days as the one edited', () => {
    const rows = [
      { id: 'a', starts_at: '2026-01-12T12:00:00Z' },
      { id: 'b', starts_at: '2026-01-19T12:00:00Z' },
    ]
    const times = { day: '2026-01-20', endDay: '2026-01-20', wholeDay: false, from: '09:00', to: '10:00' }
    expect(shiftedSeries(rows, rows[1]!, times, TZ).map((r) => [r.id, r.starts_at])).toEqual([
      ['a', '2026-01-13T08:00:00.000Z'],
      ['b', '2026-01-20T08:00:00.000Z'],
    ])
  })
})
