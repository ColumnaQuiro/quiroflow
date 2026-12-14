import { describe, it, expect } from 'vitest'
import { gridBandMinutes, gridEndHour, gridHourOf, gridOpenHourRange, gridLinearTops, gridMinuteAt, gridRowHeights, gridRowsPerHour, gridStackRows, gridStretchedTops, gridYAt } from '../../utils/calendarRows'

// The calendar's vertical scale (utils/calendarRows): the linear grid it has
// always drawn, and rows mode, where an hour grows to fit the visits stacked
// in it.

const HOURS = 12 // 08:00-20:00

describe('linear scale', () => {
  const tops = gridLinearTops(HOURS, 150)

  it('puts every minute where hours x hourPx did', () => {
    expect(gridYAt(tops, 0)).toBe(0)
    expect(gridYAt(tops, 90)).toBe(225)
    expect(gridYAt(tops, HOURS * 60)).toBe(HOURS * 150)
    expect(tops[tops.length - 1]).toBe(HOURS * 150)
  })

  it('carries on past either end, so a visit before opening keeps its length', () => {
    expect(gridYAt(tops, -30)).toBe(-75)
    expect(gridYAt(tops, HOURS * 60 + 30)).toBe(HOURS * 150 + 75)
  })

  it('maps a y back to the minute it came from', () => {
    for (const m of [0, 15, 59, 60, 61, 405, HOURS * 60 - 1]) expect(gridMinuteAt(tops, gridYAt(tops, m))).toBeCloseTo(m)
    // A drag above the grid: a negative minute, as the old px/hourPx gave.
    expect(gridMinuteAt(tops, -75)).toBeCloseTo(-30)
  })
})

describe('rows mode', () => {
  it('counts the visits starting in each hour, edges folded into the first and last', () => {
    expect(gridRowsPerHour([0, 0, 30, 60, -15, HOURS * 60 + 5], HOURS)).toEqual([4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    expect(gridHourOf(-1, HOURS)).toBe(0)
    expect(gridHourOf(HOURS * 60, HOURS)).toBe(HOURS - 1)
  })

  it('grows an hour only when its rows do not fit', () => {
    const rows = [10, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    const tops = gridStretchedTops(150, rows, 30)
    expect(tops[1] - tops[0]).toBe(300) // ten rows of 30
    expect(tops[2] - tops[1]).toBe(150) // two rows fit the floor
    expect(tops[tops.length - 1]).toBe(300 + 11 * 150)
    // The minute <-> y mapping holds across a stretched hour.
    for (const m of [0, 30, 59, 60, 75, 200]) expect(gridMinuteAt(tops, gridYAt(tops, m))).toBeCloseTo(m)
  })

  it('stacks ten visits at 09:00 one under the other, none overlapping', () => {
    const starts = Array.from({ length: 10 }, () => 60)
    const tops = gridStretchedTops(150, gridRowsPerHour(starts, HOURS), 30)
    const rows = gridStackRows(starts, tops, 30)
    expect(rows).toEqual(rows.map((_, i) => tops[1] + i * 30))
    expect(rows[9] + 30).toBeLessThanOrEqual(tops[2])
  })

  it('keeps a visit at its own time when the hour has room', () => {
    const tops = gridStretchedTops(150, gridRowsPerHour([90], HOURS), 30)
    // Alone in a 150px hour, 09:30 is on the 09:30 line the time column
    // labels -- not a row's height above it, which read as 09:22.
    expect(gridStackRows([90], tops, 30)).toEqual([gridYAt(tops, 90)])
  })

  it('puts every visit on its own line when they do not touch', () => {
    // 19:00, 19:30 and 19:45 in one room, the hour stretched by another
    // room busier than this one: each on the line labelled with its time.
    const starts = [11 * 60, 11 * 60 + 30, 11 * 60 + 45]
    const tops = gridStretchedTops(150, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7], 30)
    expect(gridStackRows(starts, tops, 30)).toEqual(starts.map((m) => gridYAt(tops, m)))
  })

  it('pushes a row down only as far as the one above it ends', () => {
    const tops = gridLinearTops(HOURS, 150)
    // 09:00 and 09:05: the second cannot sit at 09:05 (12.5px down) under a
    // 30px row, so it goes straight below it.
    expect(gridStackRows([60, 65], tops, 30)).toEqual([150, 180])
  })

  it('pulls a row late in the hour up so it still ends inside it', () => {
    const tops = gridLinearTops(HOURS, 150)
    // 09:50 would end at 09:50 + a 30px row = past 10:00.
    expect(gridStackRows([110], tops, 30)).toEqual([300 - 30])
    expect(gridStackRows([100, 110], tops, 30)).toEqual([300 - 60, 300 - 30])
  })

  it('closes rows up in a full hour, still in start order and inside the hour', () => {
    const starts = [60, 75, 90, 105, 105, 110]
    const tops = gridStretchedTops(150, gridRowsPerHour(starts, HOURS), 30)
    const rows = gridStackRows(starts, tops, 30)
    for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1]).toBeGreaterThanOrEqual(30)
    expect(rows[rows.length - 1] + 30).toBeLessThanOrEqual(tops[2])
    expect(rows[0]).toBe(tops[1])
  })

  it('lets a dragged-in row overflow a held scale rather than throw', () => {
    const tops = gridLinearTops(HOURS, 60)
    const rows = gridStackRows([0, 0, 0], tops, 30)
    expect(rows).toEqual([0, 30, 60])
  })
})

// Stretching by the clinic's slot, not the hour: a row is never drawn under a
// slot line later than its own time.
describe('rows mode, by slot band', () => {
  it('bands at the largest length dividing both the slot and the hour', () => {
    expect(gridBandMinutes(15)).toBe(15)
    expect(gridBandMinutes(30)).toBe(30)
    expect(gridBandMinutes(60)).toBe(60)
    expect(gridBandMinutes(45)).toBe(15)
    expect(gridBandMinutes(20)).toBe(20)
    expect(gridBandMinutes(0)).toBe(60)
  })

  it('keeps seven 17:00 visits above the 17:15 line, and six 17:30 ones below 17:30 (Jerez, 15-minute slots)', () => {
    const band = 15
    const bands = (HOURS * 60) / band
    const at = (h: number, m = 0) => (h - 8) * 60 + m
    const starts = [...Array(7).fill(at(17)), ...Array(6).fill(at(17, 30)), ...Array(6).fill(at(18))]
    const tops = gridStretchedTops(96, gridRowsPerHour(starts, bands, band), 30, band)
    const rows = gridStackRows(starts, tops, 30)
    const line = (m: number) => gridYAt(tops, m)
    for (let i = 0; i < 7; i++) {
      expect(rows[i]).toBeGreaterThanOrEqual(line(at(17)))
      expect(rows[i] + 30).toBeLessThanOrEqual(line(at(17, 15)))
    }
    for (let i = 7; i < 13; i++) {
      expect(rows[i]).toBeGreaterThanOrEqual(line(at(17, 30)))
      expect(rows[i] + 30).toBeLessThanOrEqual(line(at(17, 45)))
    }
    for (let i = 13; i < 19; i++) expect(rows[i]).toBeGreaterThanOrEqual(line(at(18)))
    // An empty band keeps its share of the hour; the mapping still inverts.
    expect(line(at(17, 30)) - line(at(17, 15))).toBe(24)
    for (const m of [0, 7, 15, at(17, 10), at(17, 40), at(19)]) expect(gridMinuteAt(tops, gridYAt(tops, m))).toBeCloseTo(m)
    expect(tops[tops.length - 1]).toBe(7 * 30 + 6 * 30 + 6 * 30 + (bands - 3) * 24)
  })

  it('draws the linear grid unchanged when no band needs to grow', () => {
    const band = 15
    const tops = gridStretchedTops(160, new Array((HOURS * 60) / band).fill(0), 30, band)
    const linear = gridLinearTops(HOURS, 160)
    for (const m of [0, 10, 45, 90, 600]) expect(gridYAt(tops, m)).toBeCloseTo(gridYAt(linear, m))
  })
})

// Where the grid ends: a fixed 20:00 hid a clinic's last half hour (open
// until 20:30) and every visit booked from 20:00 on.
describe('gridEndHour', () => {
  it('stays at 20:00 when nothing goes later', () => {
    expect(gridEndHour(['13:00', '19:30'], [19 * 60 + 45])).toBe(20)
    expect(gridEndHour([], [])).toBe(20)
  })

  it('reaches the latest closing time, rounded up to the hour', () => {
    expect(gridEndHour(['13:00', '20:30'], [])).toBe(21)
    expect(gridEndHour(['21:00'], [])).toBe(21)
  })

  it('reaches the latest visit on screen, even past closing', () => {
    expect(gridEndHour(['20:30'], [21 * 60 + 30])).toBe(22)
  })

  it('stops at midnight for a visit that runs past it', () => {
    expect(gridEndHour([], [24 * 60])).toBe(24)
    expect(gridEndHour([], [25 * 60])).toBe(24)
  })

  it('ignores a malformed closing time', () => {
    expect(gridEndHour(['', 'abc'], [])).toBe(20)
  })
})

// "Solo horario de apertura": a clinic open 16:00-20:30 on Tuesdays faced
// eight grey hours from 08:00 before its first patient.
describe('gridOpenHourRange', () => {
  it('spans the first opening to the last closing, to whole hours', () => {
    expect(gridOpenHourRange([['16:00', '20:30']], [])).toEqual({ start: 16, end: 21 })
    expect(gridOpenHourRange([['09:30', '13:00'], ['16:00', '21:00']], [])).toEqual({ start: 9, end: 21 })
  })

  it('widens to every visit on screen, so none falls off either edge', () => {
    expect(gridOpenHourRange([['16:00', '20:30']], [[15 * 60 + 15, 16 * 60]])).toEqual({ start: 15, end: 21 })
    expect(gridOpenHourRange([['16:00', '20:30']], [[20 * 60 + 30, 21 * 60 + 15]])).toEqual({ start: 16, end: 22 })
  })

  it('fits to visits alone on a day nobody works', () => {
    expect(gridOpenHourRange([], [[10 * 60, 10 * 60 + 30]])).toEqual({ start: 10, end: 11 })
  })

  it('has nothing to fit to with no hours and no visits', () => {
    expect(gridOpenHourRange([], [])).toBeNull()
  })

  it('skips malformed or empty windows', () => {
    expect(gridOpenHourRange([['', 'x'], ['18:00', '18:00'], ['10:00', '12:00']], [])).toEqual({ start: 10, end: 12 })
  })

  it('stops at midnight and never returns a zero-hour grid', () => {
    expect(gridOpenHourRange([['22:00', '23:30']], [[23 * 60, 24 * 60]])).toEqual({ start: 22, end: 24 })
    expect(gridOpenHourRange([], [[23 * 60 + 30, 23 * 60 + 30]])).toEqual({ start: 23, end: 24 })
  })
})

describe('gridRowHeights', () => {
  // 15-minute bands of 50px (200px an hour), rows 30px tall.
  const tops = gridStretchedTops(200, new Array<number>(HOURS * 4).fill(0), 30, 15)
  const y = (min: number) => gridYAt(tops, min)

  it('runs a visit alone in its time down to its end, as the columns view does', () => {
    // 10:00-11:00 and 11:00-11:15
    const rowTops = [y(120), y(180)]
    expect(gridRowHeights(rowTops, [y(180), y(195)], rowTops, 30)).toEqual([200, 50])
  })

  it('keeps a 15-minute visit to its quarter and a one-hour visit to its hour', () => {
    expect(gridRowHeights([y(0)], [y(15)], [y(0)], 30)).toEqual([50])
    expect(gridRowHeights([y(0)], [y(60)], [y(0)], 30)).toEqual([200])
  })

  it('stops at the next row stacked below it', () => {
    // 09:00-10:00 with a 09:30 visit under it: the first ends where the second starts.
    const rowTops = [y(60), y(90)]
    expect(gridRowHeights(rowTops, [y(120), y(105)], rowTops, 30)).toEqual([100, 50])
  })

  it('stops at a free place drawn below it', () => {
    expect(gridRowHeights([y(0)], [y(60)], [y(0), y(30)], 30)).toEqual([100])
  })

  it('is never shorter than one row', () => {
    // Two visits at 09:00 stacked one row apart: the first keeps its row.
    expect(gridRowHeights([y(60), y(60) + 30], [y(120), y(75)], [y(60), y(60) + 30], 30)).toEqual([30, 30])
    // A visit shorter than a row on the grid still gets a row.
    expect(gridRowHeights([0], [10], [0], 30)).toEqual([30])
  })
})
