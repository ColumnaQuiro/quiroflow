// The moments tapped on the agenda while placing a visit (usePlacingVisit):
// one booking can take several, on any day and with any practitioner, as the
// web calendar's pick mode does. Pure, so the taps are pinned without the app
// (tests/unit/app-place-picks.test.ts).

export interface PlacePick {
  /** YYYY-MM-DD */
  date: string
  /** Minutes from midnight at the clinic. */
  minute: number
  practitionerId: string | null
  /** The room column it was tapped in; undefined when the day is not split by room. */
  roomId?: string | null
}

const sameColumn = (a: PlacePick, b: PlacePick) => a.date === b.date && a.practitionerId === b.practitionerId && (a.roomId ?? null) === (b.roomId ?? null)
const byTime = (a: PlacePick, b: PlacePick) => a.date.localeCompare(b.date) || a.minute - b.minute

/**
 * What a tap does to the chosen moments. On a free moment it adds one; inside
 * one already chosen it takes that one back; at the start of one chosen in
 * another column it moves it there, since a patient is in one place at a time.
 */
export function tapPick(picks: readonly PlacePick[], tapped: PlacePick, durationMin: number): PlacePick[] {
  const inside = picks.findIndex((p) => sameColumn(p, tapped) && tapped.minute >= p.minute && tapped.minute < p.minute + durationMin)
  if (inside >= 0) return picks.filter((_, i) => i !== inside)
  return [...picks.filter((p) => !(p.date === tapped.date && p.minute === tapped.minute)), tapped].sort(byTime)
}
