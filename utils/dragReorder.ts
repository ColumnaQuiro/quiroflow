// The sums behind composables/useDragReorder.ts: which place a lifted row is
// over, how far each of the others moves aside, and where it settles. Rows can
// have different heights.

export interface RowBox {
  top: number
  height: number
}

const bottom = (r: RowBox) => r.top + r.height

/** The first and last place the row may take: its own, and the neighbours `allowed` lets it past. */
export function reorderRange(count: number, from: number, allowed: (to: number) => boolean): [number, number] {
  let first = from
  let last = from
  while (first > 0 && allowed(first - 1)) first--
  while (last < count - 1 && allowed(last + 1)) last++
  return [first, last]
}

/** The place a row dragged `dy` px is over: it takes a neighbour's once its edge passes that one's middle. */
export function reorderTarget(rows: RowBox[], from: number, dy: number, [first, last]: [number, number]): number {
  const row = rows[from]
  if (!row) return from
  let to = from
  if (dy > 0) while (to < last && bottom(row) + dy > rows[to + 1]!.top + rows[to + 1]!.height / 2) to++
  else while (to > first && row.top + dy < rows[to - 1]!.top + rows[to - 1]!.height / 2) to--
  return to
}

/** How far row `index` moves aside while `from` is over `to`. */
export function reorderShift(rows: RowBox[], index: number, from: number, to: number): number {
  const height = rows[from]?.height ?? 0
  if (index > from && index <= to) return -height
  if (index < from && index >= to) return height
  return 0
}

/** How far the dragged row itself ends up from where it was. */
export function reorderSettle(rows: RowBox[], from: number, to: number): number {
  const a = rows[from]
  const b = rows[to]
  if (!a || !b) return 0
  return to > from ? bottom(b) - bottom(a) : b.top - a.top
}
