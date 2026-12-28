// A visit on screen can be old: the calendar does not hear about what another
// desk does. Saving over it by id alone moved a visit that had been cancelled,
// completed or deleted meanwhile, and marked a cancelled one as a no-show --
// each reported as done, with its message to the patient behind it.
//
// So a write says what it believes about the visit, and a row that no longer
// matches is not touched: the update matches nothing, which every caller
// already reads as "not changed".

export interface VisitAsSeen {
  status: string
  starts_at: string
  deleted_at?: string | null
}

interface Filterable<Q> {
  eq: (column: string, value: string) => Q
  is: (column: string, value: null) => Q
}

/** Narrows an update on `appointments` to the visit as this screen showed it. */
export function ifStillAsSeen<Q>(query: Q, seen: VisitAsSeen): Q {
  let q = (query as Filterable<Q>).eq('status', seen.status)
  q = (q as Filterable<Q>).eq('starts_at', seen.starts_at)
  return seen.deleted_at ? q : (q as Filterable<Q>).is('deleted_at', null)
}
