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
  _col: number
  _totalCols: number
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

/**
 * Gives each visit in a list sorted by start a lane, by a greedy sweep over
 * clusters of transitively overlapping visits. The lane (_col) and the
 * cluster's lane count (_totalCols) split the column into equal widths, so
 * every visit in a cluster stays on screen however many there are.
 *
 * "Overlapping" is judged by each block's RENDERED end, not its real ends_at:
 * a block is never drawn shorter than `minFloorPx`, so it can reach past its
 * real end. Two back-to-back 15-minute visits booked tighter than that would
 * otherwise both get "no conflict, full width" here and then overlap on
 * screen; converting the floor to minutes makes the clustering see exactly
 * the collision the render will produce.
 */
export function assignOverlapLayout<T extends TimedRow>(sorted: T[], hourPx: number, minFloorPx: number, raw: Raw = same): (T & Lanes)[] {
  const minDurationMs = (minFloorPx / hourPx) * 3600000
  const effEndMs = (row: T) => {
    const start = new Date(row.starts_at).getTime()
    return Math.max(new Date(row.ends_at).getTime(), start + minDurationMs)
  }

  const result: (T & Lanes)[] = []
  let cluster: (T & Lanes)[] = []
  let clusterEnd = -Infinity

  function flush() {
    if (cluster.length === 0) return
    const colEnds: number[] = []
    for (const row of cluster) {
      const start = new Date(row.starts_at).getTime()
      let col = colEnds.findIndex((end) => end <= start)
      if (col === -1) {
        col = colEnds.length
        colEnds.push(0)
      }
      colEnds[col] = effEndMs(row)
      raw(row)._col = col
    }
    for (const row of cluster) raw(row)._totalCols = colEnds.length
    result.push(...cluster)
    cluster = []
    clusterEnd = -Infinity
  }

  for (const row of sorted as (T & Lanes)[]) {
    const start = new Date(row.starts_at).getTime()
    if (cluster.length > 0 && start >= clusterEnd) flush()
    cluster.push(row)
    clusterEnd = Math.max(clusterEnd, effEndMs(row))
  }
  flush()
  return result
}

/**
 * The style of a block in its lane: an equal share of what is left of the
 * column beside its gutter, at its own top and height. Lanes never overlap,
 * so nothing needs cropping or stacking to keep one block from hiding another.
 */
export function laneStyle(block: Lanes, top: number, height: number, gutterPx: number, insetPx: number, indent = 0) {
  const totalCols = Math.max(block._totalCols, 1)
  const lanes = `(100% - ${gutterPx}px)`
  return {
    left: `calc(${lanes} * ${block._col / totalCols} + ${insetPx + indent}px)`,
    width: `calc(${lanes} / ${totalCols} - ${insetPx * 2 + indent}px)`,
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
    r._col = 0
    r._totalCols = 1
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
    r._col = 0
    r._totalCols = 1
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
