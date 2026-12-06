// Mi Día with nobody open: where each of the day's visits goes. Pure, so the
// page and its tests read the day the same way.
//
//   before  -- dealt with: processed (completed) or did not come (no_show).
//   now     -- the "Ahora" card: whoever has waited longest when the clinic
//              marks arrivals, else the first visit still to see from half an
//              hour ago on, else the first one still open.
//   waiting -- arrived and not yet seen, by arrival order ("En sala"). Only
//              when the clinic marks arrivals: without that step nobody is
//              ever "in the room", whatever an old row says.
//   rest    -- every other open visit, in time order.
//
// A visit with a note already written but not signed stays open (it is not
// processed), but is not offered as "now": that note is somebody already seen.
export interface MyDayBoardVisit {
  id: string
  starts_at: string
  status: string
  checked_in_at: string | null
  /** Retired step ("En consulta"); an old row with it is with the practitioner, not waiting. */
  flow_with_practitioner_at?: string | null
}

export interface MyDayBoard<T extends MyDayBoardVisit> {
  before: T[]
  now: T | null
  waiting: T[]
  rest: T[]
  total: number
  done: number
  noShow: number
  /** Open and not in the room: still to come (the "now" visit included). */
  toCome: number
}

const SOON_MS = 30 * 60_000

export function myDayBoard<T extends MyDayBoardVisit>(
  visits: readonly T[],
  opts: { marksArrival: boolean; charted: ReadonlySet<string>; now?: Date },
): MyDayBoard<T> {
  const nowMs = (opts.now ?? new Date()).getTime()
  const ordered = [...visits].sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const before = ordered.filter((a) => a.status === 'completed' || a.status === 'no_show')
  const open = ordered.filter((a) => a.status === 'booked')
  const waiting = opts.marksArrival
    ? open.filter((a) => a.checked_in_at && !a.flow_with_practitioner_at).sort((a, b) => a.checked_in_at!.localeCompare(b.checked_in_at!))
    : []
  const candidates = open.filter((a) => !opts.charted.has(a.id))
  const now =
    waiting.find((a) => !opts.charted.has(a.id)) ??
    candidates.find((a) => Date.parse(a.starts_at) >= nowMs - SOON_MS) ??
    candidates[0] ??
    null
  return {
    before,
    now,
    waiting,
    rest: open.filter((a) => a.id !== now?.id),
    total: ordered.length,
    done: before.filter((a) => a.status === 'completed').length,
    noShow: before.filter((a) => a.status === 'no_show').length,
    toCome: open.length - waiting.length,
  }
}

/** More than this many visits in one hour and the list folds by hour. */
export const MY_DAY_DENSE_PER_HOUR = 4

function hourOf(iso: string): number {
  return new Date(iso).getHours()
}

/** Whether any hour of the day holds more visits than a plain list reads well. */
export function myDayIsDense(visits: readonly { starts_at: string }[]): boolean {
  const perHour = new Map<number, number>()
  for (const v of visits) perHour.set(hourOf(v.starts_at), (perHour.get(hourOf(v.starts_at)) ?? 0) + 1)
  return [...perHour.values()].some((n) => n > MY_DAY_DENSE_PER_HOUR)
}

export interface MyDayHourGroup<T> {
  hour: number
  rows: T[]
}

/** The rows by the hour they start in, in order. */
export function myDayHourGroups<T extends { starts_at: string }>(rows: readonly T[]): MyDayHourGroup<T>[] {
  const out: MyDayHourGroup<T>[] = []
  for (const r of [...rows].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
    const h = hourOf(r.starts_at)
    const last = out[out.length - 1]
    if (last && last.hour === h) last.rows.push(r)
    else out.push({ hour: h, rows: [r] })
  }
  return out
}

/** The group open by default: the one for the hour it is now, else the next one, else the first. */
export function myDayOpenHour(groups: readonly MyDayHourGroup<unknown>[], now: Date = new Date()): number | null {
  if (!groups.length) return null
  const h = now.getHours()
  return (groups.find((g) => g.hour === h) ?? groups.find((g) => g.hour > h) ?? groups[0]!).hour
}
