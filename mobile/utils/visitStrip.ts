import { myDayBoard, type MyDayBoardVisit } from '../../utils/myDayBoard'

// The strip above the phone's tabs (components/StaffVisitStrip.vue): the one
// visit worth a tap from any screen. The visit left open comes first -- going
// back to it is what is most likely wanted -- then whoever has waited longest
// (utils/myDayBoard, the same order as Mi día's "Ahora").
export type VisitStrip<T> = { kind: 'open' | 'room'; visit: T } | null

export function visitStrip<T extends MyDayBoardVisit>(
  visits: readonly T[],
  opts: { openId: string | null; marksArrival: boolean; charted: ReadonlySet<string>; now?: Date },
): VisitStrip<T> {
  const open = opts.openId ? visits.find((v) => v.id === opts.openId && v.status === 'booked') : undefined
  if (open) return { kind: 'open', visit: open }
  const waiting = myDayBoard(visits, opts).waiting.find((v) => !opts.charted.has(v.id))
  return waiting ? { kind: 'room', visit: waiting } : null
}

/** "12 min", "1 h 05 min": how long ago `since` (ms) was. */
export function elapsedLabel(since: number, now: number): string {
  const min = Math.max(0, Math.floor((now - since) / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`
}
