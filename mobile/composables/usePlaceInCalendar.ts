// Booking or moving a visit by placing it on the agenda (8 Dec 2026, canvas C4).
//
// The next visit from the checkout sheet's «Calendario», «Mover la cita», a
// visit's «Mover» and the record's «Reservar» all open the Calendar tab in a
// placing mode instead of a sheet with a grid of times: the real diary, with
// who else is booked when, so the desk can put a maintenance visit next to
// the adjustments of that morning. A tap on a free moment picks it; a short
// sheet confirms it (BookVisitSheet with `placed`), and the app goes back to
// where it came from. pages/calendar/index.vue reads these query fields.

export interface PlaceRequest {
  patientId: string
  /** The visit's type; for a move, the visit's own. */
  typeId?: string | null
  /** Whose diary to open on. */
  practitionerId?: string | null
  /** YYYY-MM-DD to open on: the day the plan says they are due. */
  day?: string | null
  /** Moving this visit rather than booking a new one. */
  move?: string | null
  /** Start with "the rest of the plan" on. */
  plan?: boolean
  /** A start (ISO) already chosen: the first of several to pick on the calendar. */
  at?: string | null
}

export function placeInCalendarQuery(r: PlaceRequest): Record<string, string> {
  const q: Record<string, string> = { place: '1', patient: r.patientId }
  if (r.typeId) q.type = r.typeId
  if (r.practitionerId) q.practitioner = r.practitionerId
  if (r.day) q.day = r.day
  if (r.move) q.move = r.move
  if (r.plan) q.plan = '1'
  if (r.at) q.at = r.at
  return q
}

export function usePlaceInCalendar() {
  const router = useRouter()
  return {
    place(r: PlaceRequest) {
      return router.push({ path: '/calendar', query: placeInCalendarQuery(r) })
    },
  }
}
