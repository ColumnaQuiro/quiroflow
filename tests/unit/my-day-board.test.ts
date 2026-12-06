import { describe, expect, it } from 'vitest'
import { myDayBoard, myDayHourGroups, myDayIsDense, myDayOpenHour } from '../../utils/myDayBoard'

// Mi Día with nobody open (utils/myDayBoard.ts): who is "Ahora", who is in
// the room, what is folded into "Antes", and when the list folds by hour.
const day = (h: number, m = 0) => new Date(2026, 11, 7, h, m).toISOString()
const v = (id: string, h: number, m: number, extra: Partial<{ status: string; checked_in_at: string | null }> = {}) => ({
  id,
  starts_at: day(h, m),
  status: 'booked',
  checked_in_at: null as string | null,
  ...extra,
})
const at = (h: number, m = 0) => new Date(2026, 11, 7, h, m)

describe('myDayBoard', () => {
  it('puts the longest-waiting arrival first when the clinic marks arrivals', () => {
    const visits = [v('a', 10, 0, { checked_in_at: day(10, 1) }), v('b', 10, 6, { checked_in_at: day(9, 52) }), v('c', 10, 30)]
    const board = myDayBoard(visits, { marksArrival: true, charted: new Set(), now: at(10, 4) })
    expect(board.now?.id).toBe('b')
    expect(board.waiting.map((x) => x.id)).toEqual(['b', 'a'])
    expect(board.rest.map((x) => x.id)).toEqual(['a', 'c'])
    expect(board.toCome).toBe(1)
  })

  it('ignores arrivals when the clinic does not mark them', () => {
    const visits = [v('a', 9, 0), v('b', 10, 0, { checked_in_at: day(9, 52) }), v('c', 10, 30)]
    const board = myDayBoard(visits, { marksArrival: false, charted: new Set(), now: at(10, 4) })
    expect(board.waiting).toEqual([])
    // 09:00 is more than half an hour ago: the next is 10:00.
    expect(board.now?.id).toBe('b')
    expect(board.toCome).toBe(3)
  })

  it('folds what was dealt with and counts it', () => {
    const visits = [v('a', 9, 0, { status: 'completed' }), v('b', 9, 30, { status: 'no_show' }), v('c', 10, 0)]
    const board = myDayBoard(visits, { marksArrival: true, charted: new Set(), now: at(10, 0) })
    expect(board.before.map((x) => x.id)).toEqual(['a', 'b'])
    expect([board.total, board.done, board.noShow]).toEqual([3, 1, 1])
    expect(board.now?.id).toBe('c')
    expect(board.rest).toEqual([])
  })

  it('does not offer a visit whose note is already written as the next one', () => {
    const visits = [v('a', 10, 0), v('b', 10, 30)]
    const board = myDayBoard(visits, { marksArrival: true, charted: new Set(['a']), now: at(10, 0) })
    expect(board.now?.id).toBe('b')
    expect(board.rest.map((x) => x.id)).toEqual(['a'])
  })

  it('falls back to the first open visit late in the day', () => {
    const board = myDayBoard([v('a', 9, 0)], { marksArrival: true, charted: new Set(), now: at(18, 0) })
    expect(board.now?.id).toBe('a')
  })
})

describe('dense days', () => {
  it('folds by hour once an hour holds more than four visits', () => {
    expect(myDayIsDense([0, 10, 20, 30].map((m) => v(`x${m}`, 10, m)))).toBe(false)
    expect(myDayIsDense([0, 10, 20, 30, 40].map((m) => v(`x${m}`, 10, m)))).toBe(true)
  })

  it('groups by hour and opens the current one, else the next', () => {
    const groups = myDayHourGroups([v('c', 12, 0), v('a', 10, 0), v('b', 10, 30)])
    expect(groups.map((g) => [g.hour, g.rows.map((r) => r.id)])).toEqual([
      [10, ['a', 'b']],
      [12, ['c']],
    ])
    expect(myDayOpenHour(groups, at(10, 15))).toBe(10)
    expect(myDayOpenHour(groups, at(11, 15))).toBe(12)
    expect(myDayOpenHour(groups, at(8, 0))).toBe(10)
  })
})
