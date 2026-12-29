/**
 * Where each visit sits inside one calendar column (pages/calendar.vue):
 * side by side in lanes when they overlap ("En columnas"), or one row each
 * in rows mode, with or without a row per place.
 *
 * Pure, so it can be tested without the page. Two things the page passes in:
 *
 * - `raw`: Vue's `toRaw`. The lanes and boxes are written onto, or keyed by,
 *   the raw rows, because this runs inside a computed (layoutByColumn) and
 *   writing through the reactive proxy would tell everything reading a block
 *   to update again. The computed returning a new layout is what re-renders.
 * - `minuteOf`: minutes from the grid's first hour to a time, which depends
 *   on where the page's grid starts.
 */
import { gridRowHeights, gridStackRows, gridYAt, type HourTops } from './calendarRows'
import type { PlacePlan } from './calendarPlaces'

export interface Lanes {
  /** Where the block starts and how wide it is, as fractions of the column. */
  _left: number
  _width: number
}
export interface TimedRow {
  starts_at: string
  ends_at: string
}
/** A row's box in rows mode, in px, kept by row rather than written onto it:
 *  a row switched back to columns would otherwise carry its old box. */
export interface RowBox {
  top: number
  height: number
  indent?: number
  over?: boolean
}

type Raw = <T extends object>(row: T) => T
const same: Raw = (row) => row

/** A block as it is drawn, in any one unit: it runs from `start` to `end`. */
export interface Span {
  start: number
  end: number
}
export interface LaneBox {
  left: number
  width: number
}

const EPS = 1e-6

/**
 * Where each block of a column sits when some overlap, for `spans` sorted by
 * start. The mobile agenda and the web calendar both place their lanes here.
 *
 * A block shares the column with the most blocks it is ever beside, not with
 * the busiest moment of the whole chain it belongs to. It used to be the
 * chain: visits every 15 minutes are each drawn a little into the next, so
 * three visits at 10:15 left the one at 9:15 a quarter of the column with
 * nobody to its right.
 *
 * Each block goes in the leftmost gap that fits its share. Shares of
 * different sizes do not always fit together (halves beside thirds); then the
 * blocks that got in each other's way take the smallest share among them and
 * the chain is placed again, down to equal lanes for the whole chain, which
 * always fit. Last, a block takes any empty space left beside it.
 */
export function packLanes(spans: Span[]): LaneBox[] {
  const out: LaneBox[] = []
  let chain: Span[] = []
  let chainEnd = -Infinity
  for (const span of spans) {
    if (chain.length > 0 && span.start >= chainEnd) {
      out.push(...packChain(chain))
      chain = []
      chainEnd = -Infinity
    }
    chain.push(span)
    chainEnd = Math.max(chainEnd, span.end)
  }
  out.push(...packChain(chain))
  return out
}

function packChain(chain: Span[]): LaneBox[] {
  const beside = chain.map((a, i) => chain.flatMap((b, j) => (j !== i && a.start < b.end && b.start < a.end ? [j] : [])))
  // How many blocks are side by side as each one starts. The most a block is
  // ever beside is reached at its own start or at that of one beside it.
  const atStart = chain.map((a, i) => 1 + beside[i].filter((j) => j < i && chain[j].end > a.start).length)
  const shares = chain.map((_, i) => Math.max(atStart[i], ...beside[i].filter((j) => j > i).map((j) => atStart[j])))

  let boxes = placeInGaps(shares, beside)
  while (!Array.isArray(boxes)) {
    const stuck = [boxes.stuckAt, ...beside[boxes.stuckAt].filter((j) => j < (boxes as Stuck).stuckAt)]
    const most = Math.max(...stuck.map((j) => shares[j]))
    if (stuck.every((j) => shares[j] === most)) shares.fill(Math.max(...shares))
    else for (const j of stuck) shares[j] = most
    boxes = placeInGaps(shares, beside)
  }

  for (const [i, box] of boxes.entries()) {
    const others = beside[i].map((j) => (boxes as LaneBox[])[j])
    const right = Math.min(1, ...others.filter((o) => o.left >= box.left + box.width - EPS).map((o) => o.left))
    box.left = Math.max(0, ...others.filter((o) => o.left + o.width <= box.left + EPS).map((o) => o.left + o.width))
    box.width = right - box.left
  }
  return boxes
}

interface Stuck {
  stuckAt: number
}

/** Each block in the leftmost gap its share fits, or the first with none. */
function placeInGaps(shares: number[], beside: number[][]): LaneBox[] | Stuck {
  const boxes: LaneBox[] = []
  for (let i = 0; i < shares.length; i++) {
    const width = 1 / shares[i]
    const taken = beside[i].filter((j) => j < i).map((j) => boxes[j]).sort((a, b) => a.left - b.left)
    let left = 0
    for (const o of taken) {
      if (o.left - left >= width - EPS) break
      left = Math.max(left, o.left + o.width)
    }
    if (left + width > 1 + EPS) return { stuckAt: i }
    boxes.push({ left, width })
  }
  return boxes
}

/**
 * Places a list sorted by start side by side where visits overlap
 * (packLanes), so every visit stays on screen however many there are.
 *
 * "Overlapping" is judged by each block's RENDERED end, not its real ends_at:
 * a block is never drawn shorter than `minFloorPx`, so it can reach past its
 * real end. Two back-to-back 15-minute visits booked tighter than that would
 * otherwise both get "no conflict, full width" here and then overlap on
 * screen; converting the floor to minutes makes this see exactly the
 * collision the render will produce.
 */
export function assignOverlapLayout<T extends TimedRow>(sorted: T[], hourPx: number, minFloorPx: number, raw: Raw = same): (T & Lanes)[] {
  const minDurationMs = (minFloorPx / hourPx) * 3600000
  const boxes = packLanes(
    sorted.map((row) => {
      const start = new Date(row.starts_at).getTime()
      return { start, end: Math.max(new Date(row.ends_at).getTime(), start + minDurationMs) }
    }),
  )
  return sorted.map((row, i) => {
    const r = raw(row) as T & Lanes
    r._left = boxes[i].left
    r._width = boxes[i].width
    return row as T & Lanes
  })
}

/**
 * The style of a block in its lane: its share of what is left of the
 * column beside its gutter, at its own top and height. Lanes never overlap,
 * so nothing needs cropping or stacking to keep one block from hiding another.
 */
export function laneStyle(block: Lanes, top: number, height: number, gutterPx: number, insetPx: number, indent = 0) {
  const lanes = `(100% - ${gutterPx}px)`
  return {
    left: `calc(${lanes} * ${block._left} + ${insetPx + indent}px)`,
    width: `calc(${lanes} * ${block._width} - ${insetPx * 2 + indent}px)`,
    top: `${top}px`,
    height: `${height}px`,
    zIndex: '10',
  }
}

/**
 * Rows mode: every visit full width, stacked in the band it starts in
 * (gridStackRows). Visits at the same start go shortest first, so the one
 * that runs longest is the last row there, with nothing under it to stop it
 * when runRowsToTheirEnd runs it down.
 */
export function assignRowLayout<T extends TimedRow>(
  list: T[],
  tops: HourTops,
  rowPx: number,
  boxes: Map<T, RowBox>,
  minuteOf: (iso: string) => number,
  raw: Raw = same,
): (T & Lanes)[] {
  const sorted = [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.ends_at.localeCompare(b.ends_at))
  const rowTops = gridStackRows(sorted.map((a) => minuteOf(a.starts_at)), tops, rowPx)
  return sorted.map((a, i) => {
    const r = raw(a) as T & Lanes
    r._left = 0
    r._width = 1
    boxes.set(r, { top: rowTops[i], height: rowPx })
    return a as T & Lanes
  })
}

/**
 * Rows mode with a row per place (utils/calendarPlaces): each visit on its
 * start's rows, inset past the count when it has one. `plan` is keyed by the
 * same rows as `list`.
 */
export function assignPlaceLayout<T extends object>(
  list: T[],
  plan: PlacePlan<T>,
  tops: HourTops,
  rowPx: number,
  railPx: number,
  boxes: Map<T, RowBox>,
  raw: Raw = same,
): (T & Lanes)[] {
  const rows = new Map(plan.visits.map((v) => [v.key, v]))
  return list.map((a) => {
    const r = raw(a) as T & Lanes
    r._left = 0
    r._width = 1
    const row = rows.get(a)
    if (row) boxes.set(r, { top: tops[row.band] + row.offset * rowPx, height: rowPx, indent: row.railed ? railPx : 0, over: row.over })
    return a as T & Lanes
  })
}

/**
 * Rows mode: each row as long as its visit, the way the columns view draws it
 * (gridRowHeights): down to its end on the same scale, stopping only at the
 * next row or free place (`free`, their tops in px) under it in the column.
 */
export function runRowsToTheirEnd<T extends TimedRow>(
  list: T[],
  tops: HourTops,
  rowPx: number,
  free: number[],
  boxes: Map<T, RowBox>,
  minuteOf: (iso: string) => number,
  raw: Raw = same,
) {
  const rows = list.map((a) => ({ a, box: boxes.get(raw(a)) })).filter((r): r is { a: T; box: RowBox } => !!r.box)
  const rowTops = rows.map((r) => r.box.top)
  const ends = rows.map((r) => gridYAt(tops, minuteOf(r.a.starts_at) + (Date.parse(r.a.ends_at) - Date.parse(r.a.starts_at)) / 60_000))
  const heights = gridRowHeights(rowTops, ends, [...rowTops, ...free], rowPx)
  rows.forEach((r, i) => (r.box.height = heights[i]))
}
