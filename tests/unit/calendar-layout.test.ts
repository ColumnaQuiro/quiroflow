import { describe, it, expect } from 'vitest'
import { assignOverlapLayout, assignPlaceLayout, assignRowLayout, laneStyle, packLanes, runRowsToTheirEnd, type RowBox } from '../../utils/calendarLayout'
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
// 'a:0+0.5': starts at the column's left edge and takes half of it.
const round = (n: number) => Math.round(n * 1000) / 1000
const lanes = (rows: { id: string; _left: number; _width: number }[]) => rows.map((r) => `${r.id}:${round(r._left)}+${round(r._width)}`)

describe('lanes for overlapping visits', () => {
  const HOUR_PX = 120
  const FLOOR_PX = 0

  it('gives visits that do not overlap the whole column', () => {
    const out = assignOverlapLayout([visit('a', '09:00', '09:30'), visit('b', '09:30', '10:00')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0+1', 'b:0+1'])
  })

  it('splits two overlapping visits into two lanes', () => {
    const out = assignOverlapLayout([visit('a', '09:00', '10:00'), visit('b', '09:30', '10:30')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0+0.5', 'b:0.5+0.5'])
  })

  it('reuses a lane that has come free, in a chain of visits', () => {
    // a overlaps b, b overlaps c, a and c do not: c takes a's lane, and none
    // is ever beside more than one other.
    const out = assignOverlapLayout([visit('a', '09:00', '09:45'), visit('b', '09:30', '10:30'), visit('c', '09:45', '10:15')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0+0.5', 'b:0.5+0.5', 'c:0+0.5'])
  })

  it('starts a new cluster once nothing earlier is still running', () => {
    const out = assignOverlapLayout([visit('a', '09:00', '10:00'), visit('b', '09:30', '10:00'), visit('c', '11:00', '11:30')], HOUR_PX, FLOOR_PX)
    expect(lanes(out)).toEqual(['a:0+0.5', 'b:0.5+0.5', 'c:0+1'])
  })

  it('judges overlap by the drawn height, so back-to-back short visits do not cover each other', () => {
    // Two 5-minute visits, back to back. Drawn at least 30px tall on a
    // 120px hour, each reaches 15 minutes down: the second starts inside the
    // first's block.
    const rows = [visit('a', '09:00', '09:05'), visit('b', '09:05', '09:10')]
    expect(lanes(assignOverlapLayout(rows, HOUR_PX, 0))).toEqual(['a:0+1', 'b:0+1'])
    expect(lanes(assignOverlapLayout(rows.map((r) => ({ ...r })), HOUR_PX, 30))).toEqual(['a:0+0.5', 'b:0.5+0.5'])
  })

  it('writes the lanes through `raw`, not onto what it was handed', () => {
    const real = visit('a', '09:00', '09:30')
    const wrapper = { ...real }
    const raw = <T extends object>(row: T) => (row === (wrapper as object) ? (real as unknown as T) : row)
    assignOverlapLayout([wrapper], HOUR_PX, FLOOR_PX, raw)
    expect(real).toMatchObject({ _left: 0, _width: 1 })
    expect(wrapper).not.toHaveProperty('_left')
  })
})

describe('how wide each block is', () => {
  const place = (...rows: [number, number][]) => packLanes(rows.map(([start, end]) => ({ start, end }))).map((b) => `${round(b.left)}+${round(b.width)}`)

  it('does not narrow a visit for a busy moment later in the same chain', () => {
    // A phone's morning: 15-minute visits drawn 21 minutes tall from 9:15,
    // each a little into the next, up to three starting together at 10:15.
    expect(place([555, 576], [570, 591], [585, 606], [600, 621], [615, 658], [615, 636], [615, 658])).toEqual([
      '0+0.5',
      '0.5+0.5',
      '0+0.5',
      '0.5+0.25',
      '0+0.25',
      '0.25+0.25',
      '0.75+0.25',
    ])
  })

  it('gives a visit the empty space beside it', () => {
    // Three at 9:00, of which only the first runs on beside the fourth.
    expect(place([0, 60], [0, 20], [0, 20], [30, 60])).toEqual(['0+0.333', '0.333+0.333', '0.667+0.333', '0.333+0.667'])
  })

  it('never covers one visit with another, leaves the column, or gives less than equal lanes would', () => {
    // Mulberry32, so a failure repeats.
    let seed = 1
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    for (let day = 0; day < 3000; day++) {
      const spans = Array.from({ length: 1 + Math.floor(random() * 25) }, () => {
        const start = Math.floor(random() * 32) * 15
        return { start, end: start + [21, 30, 45, 60, 120][Math.floor(random() * 5)] }
      }).sort((a, b) => a.start - b.start)
      const boxes = packLanes(spans)
      const busiest = Math.max(...spans.map((a) => spans.filter((b) => b.start <= a.start && b.end > a.start).length))
      const wrong = boxes.filter(
        (b, i) =>
          b.left < 0 ||
          b.left + b.width > 1 + 1e-6 ||
          b.width < 1 / busiest - 1e-6 ||
          boxes.some((c, j) => j > i && spans[i].start < spans[j].end && spans[j].start < spans[i].end && b.left < c.left + c.width - 1e-6 && c.left < b.left + b.width - 1e-6),
      )
      expect(wrong, JSON.stringify(spans)).toEqual([])
    }
  })
})

describe('lane style', () => {
  it('takes its share of the column beside its gutter, inset either side', () => {
    expect(laneStyle({ _left: 0.5, _width: 0.5 }, 40, 60, 12, 2)).toEqual({
      left: 'calc((100% - 12px) * 0.5 + 2px)',
      width: 'calc((100% - 12px) * 0.5 - 4px)',
      top: '40px',
      height: '60px',
      zIndex: '10',
    })
  })

  it('moves a block past an indent', () => {
    const style = laneStyle({ _left: 0, _width: 1 }, 0, 30, 0, 1, 66)
    expect(style.left).toBe('calc((100% - 0px) * 0 + 67px)')
    expect(style.width).toBe('calc((100% - 0px) * 1 - 68px)')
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
    expect(lanes(out)).toEqual(['short:0+1', 'long:0+1', 'later:0+1'])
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
    expect(lanes(out)).toEqual(['a:0+1', 'b:0+1', 'loose:0+1'])
    expect(boxes.get(a)).toEqual({ top: 120, height: ROW_PX, indent: 66, over: false })
    expect(boxes.get(b)).toEqual({ top: 150, height: ROW_PX, indent: 66, over: true })
    // Not in the plan: no box, so the page falls back to its time and length.
    expect(boxes.has(loose)).toBe(false)
  })
})
