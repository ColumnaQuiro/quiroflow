import { roomNameKey, type PHPlacedAppointment, type PHV3Resource } from '~/utils/practicehubImport/rooms'

// Which clinic here each PracticeHub location's appointments go into. Pure;
// the Appointments planner (./appointments.ts) reads the lists and the
// account's clinics.
//
// A clinic with several PracticeHub locations is one QuiroFlow account with
// several clinics, and the import used to put every appointment into the one
// clinic the job ran from (the sidebar's): 33,600 visits at seven PracticeHub
// locations landed in one clinic's calendar (Dec 2026). Every Classic
// appointment carries `location_id`, so each now goes to its location's clinic.
//
// Which clinic that is, in this order:
//
// - The one chosen in Settings > Import > PracticeHub ("PracticeHub
//   locations"), kept in import_jobs.options.locationClinics. A choice naming
//   a clinic that is gone or archived is ignored.
// - Else the clinic whose name is the location's (2.0's /locations, when the
//   copy has it), or failing that the one its rooms are named after -- a
//   location whose calendar columns are "LAURA GYM" and "LAURA GYM 2" is the
//   clinic called "Laura Gym". Only when exactly one clinic answers.
// - Else the job's clinic, which is where everything went before.
//
// Names compare as rooms do (roomNameKey: case, accents and spacing ignored),
// and a trailing number is dropped from a room's name ("laura gym 2").

/** A PracticeHub 2.0 /locations record, as far as the import reads it. */
export interface PHV3Location {
  id: number | string
  name?: string | null
}

/** What the import knows about one PracticeHub location. */
export interface PracticeHubLocationSummary {
  id: string
  /** From 2.0's /locations; null when the copy has none. */
  name: string | null
  /** Its appointments in the copy. */
  visits: number
  /** Its rooms' names (2.0's /resources), as a hint to which clinic it is. */
  rooms: string[]
}

export type LocationClinicHow = 'chosen' | 'name' | 'default'

const idText = (v: number | string | null | undefined) => (v === null || v === undefined ? '' : String(v))

/** Every location that holds appointments, busiest first. */
export function practiceHubLocationSummaries(input: {
  appointments: readonly PHPlacedAppointment[]
  resources?: readonly PHV3Resource[] | null
  locations?: readonly PHV3Location[] | null
}): PracticeHubLocationSummary[] {
  const visits = new Map<string, number>()
  for (const a of input.appointments) {
    const loc = idText(a.location_id)
    if (loc) visits.set(loc, (visits.get(loc) ?? 0) + 1)
  }
  const names = new Map((input.locations ?? []).map((l) => [idText(l.id), (l.name ?? '').trim()]))
  const rooms = new Map<string, string[]>()
  for (const r of input.resources ?? []) {
    const loc = idText(r.location_id)
    const name = (r.name ?? '').trim()
    if (!loc || !name) continue
    const list = rooms.get(loc) ?? []
    if (!list.includes(name)) list.push(name)
    rooms.set(loc, list)
  }
  return [...visits]
    .map(([id, n]) => ({ id, name: names.get(id) || null, visits: n, rooms: rooms.get(id) ?? [] }))
    .sort((a, b) => b.visits - a.visits || Number(a.id) - Number(b.id) || a.id.localeCompare(b.id))
}

/** A room or location name as compared with a clinic's: roomNameKey without a trailing number. */
function placeKey(name: string | null | undefined): string {
  return roomNameKey(name).replace(/ ?\d+$/, '').trim()
}

/** The one clinic whose name matches any of `names`, or undefined when none or several do. */
function clinicNamed<C extends { id: string; name: string }>(clinics: readonly C[], names: readonly (string | null)[]): C | undefined {
  const found = new Set<C>()
  for (const name of names) {
    const exact = roomNameKey(name)
    const loose = placeKey(name)
    if (!exact) continue
    for (const c of clinics) {
      const key = roomNameKey(c.name)
      if (key && (key === exact || key === loose)) found.add(c)
    }
  }
  return found.size === 1 ? [...found][0] : undefined
}

/**
 * The clinic each location's appointments go into, and why. `clinics` are the
 * account's clinics that are not archived; `chosen` is
 * import_jobs.options.locationClinics.
 */
export function practiceHubLocationClinics<C extends { id: string; name: string }>(input: {
  locations: readonly PracticeHubLocationSummary[]
  clinics: readonly C[]
  chosen?: Record<string, string> | null
  defaultClinicId: string
}): Map<string, { clinicId: string; how: LocationClinicHow }> {
  const known = new Set(input.clinics.map((c) => c.id))
  const out = new Map<string, { clinicId: string; how: LocationClinicHow }>()
  for (const loc of input.locations) {
    const chosen = input.chosen?.[loc.id]
    if (chosen && known.has(chosen)) {
      out.set(loc.id, { clinicId: chosen, how: 'chosen' })
      continue
    }
    const byName = clinicNamed(input.clinics, [loc.name]) ?? clinicNamed(input.clinics, loc.rooms)
    out.set(loc.id, byName ? { clinicId: byName.id, how: 'name' } : { clinicId: input.defaultClinicId, how: 'default' })
  }
  return out
}
