import { describe, it, expect } from 'vitest'
import { assignOverlapLayout, assignPlaceLayout, assignRowLayout, laneStyle, runRowsToTheirEnd, type RowBox } from '../../utils/calendarLayout'
import { gridLinearTops } from '../../utils/calendarRows'
import type { PlacePlan } from '../../utils/calendarPlaces'

// Where each visit sits in one calendar column (utils/calendarLayout): lanes
// side by side when visits overlap, or a row each in rows mode.

const DAY = '2026-12-17'
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00`).toISOString()
const visit = (id: string, from: string, to: string) => ({ id, starts_at: at(from), ends_at: at(to) })
// The grid starts at 08:00 in these tests.
const minuteOf = (iso: string) => {
  const d = new Date(iso)
  return d.getHours() * 60 + d.getMinutes() - 8 * 60
}
const lanes = (rows: { id: string; _col: number; _totalCols: number }[]) => rows.map((r) => `${r.id}:${r._col}/${r._totalCols}`)

describe('lanes for overlapping visits', () => {
  const HOUR_PX = 120
  const FLOOR_PX = 0

  it('gives visits that do not overlap the whole column', () => {
    const out = assignOverlapLayout([visit('a', '09:00', '09:30'), visit('b', '09:30', '10:00')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0/1', 'b:0/1'])
  })

  it('splits two overlapping visits into two lanes', () => {
    const out = assignOverlapLayout([visit('a', '09:00', '10:00'), visit('b', '09:30', '10:30')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0/2', 'b:1/2'])
  })

  it('reuses a lane that has come free, and counts lanes over the whole cluster', () => {
    // a overlaps b, b overlaps c, a and c do not: c takes a's lane, and all
    // three are in one cluster of two lanes.
    const out = assignOverlapLayout([visit('a', '09:00', '09:45'), visit('b', '09:30', '10:30'), visit('c', '09:45', '10:15')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0/2', 'b:1/2', 'c:0/2'])
  })

  it('starts a new cluster once nothing earlier is still running', () => {
    const out = assignOverlapLayout([visit('a', '09:00', '10:00'), visit('b', '09:30', '10:00'), visit('c', '11:00', '11:30')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0/2', 'b:1/2', 'c:0/1'])
  })

  it('judges overlap by the drawn height, so back-to-back short visits do not cover each other', () => {
    // Two 5-minute visits, back to back. Drawn at least 30px tall on a
    // 120px hour, each reaches 15 minutes down: the second starts inside the
    // first's block.
    const rows = [visit('a', '09:00', '09:05'), visit('b', '09:05', '09:10')]
    expect(lanes(assignOverlapLayout(rows, HOUR_PX, 0))).toEqual(['a:0/1', 'b:0/1'])
    expect(lanes(assignOverlapLayout(rows.map((r) => ({ ...r })), HOUR_PX, 30))).toEqual(['a:0/2', 'b:1/2'])
  })

  it('writes the lanes through `raw`, not onto what it was handed', () => {
    const real = visit('a', '09:00', '09:30')
    const wrapper = { ...real }
    const raw = <T extends object>(row: T) => (row === (wrapper as object) ? (real as unknown as T) : row)
    assignOverlapLayout([wrapper], HOUR_PX, FLOOR_PX, raw)
    expect(real).toMatchObject({ _col: 0, _totalCols: 1 })
    expect(wrapper).not.toHaveProperty('_col')
  })
})

describe('lane style', () => {
  it('shares the column beside its gutter equally, inset either side', () => {
    expect(laneStyle({ _col: 1, _totalCols: 2 }, 40, 60, 12, 2)).toEqual({
      left: 'calc((100% - 12px) * 0.5 + 2px)',
      width: 'calc((100% - 12px) / 2 - 4px)',
      top: '40px',
      height: '60px',
      zIndex: '10',
    })
  })

  it('moves a block past an indent, and treats no lanes as one', () => {
    const style = laneStyle({ _col: 0, _totalCols: 0 }, 0, 30, 0, 1, 66)
    expect(style.left).toBe('calc((100% - 0px) * 0 + 67px)')
    expect(style.width).toBe('calc((100% - 0px) / 1 - 68px)')
  })
})

describe('rows mode', () => {
  const ROW_PX = 30
  const tops = gridLinearTops(12, 120)
  type Visit = ReturnType<typeof visit>

  it('stacks visits full width in start order, the shortest first at the same start', () => {
    const boxes = new Map<Visit, RowBox>()
    const long = visit('long', '09:00', '10:00')
    const short = visit('short', '09:00', '09:15')
    const later = visit('later', '09:30', '09:45')
    const out = assignRowLayout([later, long, short], tops, ROW_PX, boxes, minuteOf)
    expect(lanes(out)).toEqual(['short:0/1', 'long:0/1', 'later:0/1'])
    expect([short, long, later].map((r) => boxes.get(r)?.top)).toEqual([120, 150, 180])
  })

  it('runs each row down to its end, stopping at the next row under it', () => {
    const boxes = new Map<Visit, RowBox>()
    const a = visit('a', '09:00', '10:00')
    const b = visit('b', '11:00', '11:15')
    assignRowLayout([a, b], tops, ROW_PX, boxes, minuteOf)
    runRowsToTheirEnd([a, b], tops, ROW_PX, [], boxes, minuteOf)
    // 09:00-10:00 alone: the whole hour, as the columns view draws it.
    expect(boxes.get(a)).toEqual({ top: 120, height: 120 })
    // A 15-minute visit is still one row tall.
    expect(boxes.get(b)).toEqual({ top: 360, height: ROW_PX })
  })

  it('stops a row at a free place drawn under it', () => {
    const boxes = new Map<Visit, RowBox>()
    const a = visit('a', '09:00', '10:00')
    assignRowLayout([a], tops, ROW_PX, boxes, minuteOf)
    runRowsToTheirEnd([a], tops, ROW_PX, [180], boxes, minuteOf)
    expect(boxes.get(a)?.height).toBe(60)
  })

  it('puts each visit on its place row, inset past the count where it has one', () => {
    const boxes = new Map<Visit, RowBox>()
    const a = visit('a', '09:00', '09:15')
    const b = visit('b', '09:00', '09:15')
    const loose = visit('loose', '12:00', '12:30')
    const plan: PlacePlan<Visit> = {
      rowsPerBand: [],
      visits: [
        { key: a, band: 1, offset: 0, railed: true, over: false },
        { key: b, band: 1, offset: 1, railed: true, over: true },
      ],
      rails: [],
      free: [],
      conts: [],
    }
    const out = assignPlaceLayout([a, b, loose], plan, tops, ROW_PX, 66, boxes)
    expect(lanes(out)).toEqual(['a:0/1', 'b:0/1', 'loose:0/1'])
    expect(boxes.get(a)).toEqual({ top: 120, height: ROW_PX, indent: 66, over: false })
    expect(boxes.get(b)).toEqual({ top: 150, height: ROW_PX, indent: 66, over: true })
    // Not in the plan: no box, so the page falls back to its time and length.
    expect(boxes.has(loose)).toBe(false)
  })
})
