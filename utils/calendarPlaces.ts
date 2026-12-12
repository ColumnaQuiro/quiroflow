// Rows mode, one row per place: a type that takes several people at once
// (appointment_types.places_per_slot, 20261202164523_places_per_slot.sql)
// gets as many rows at each of its start times as it has places, so the desk
// sees at a glance how many are booked at 17:00 and how many places are left.
// Booked places hold the visit; free ones are rows of their own, clickable to
// book that type with that practitioner at that time. Quirocitas drew its
// diary that way, and a clinic coming from it counted free places by eye
// (Espacio Quiropráctico Jerez, Dec 2026; design canvas NGTk1F9vaRZpqRaCB19GF8,
// option A1).
//
// The rules are the booking's own (appointment_slot_taken): N places are
// shared by visits of the SAME type at the SAME start with the SAME
// practitioner. Any other type overlapping is a clash, so:
//
//   - the places a slot shows are those of what is booked in it: a Primera
//     visita (1 place) makes it 1/1, though Ajuste takes 4;
//   - an empty slot shows the most places any type offered then has;
//   - a slot inside a longer visit offers nothing and says the visit goes on;
//   - more than fit (a fifth by hand, or two types at once) are drawn in
//     full and marked, never folded away.
//
// Pure, with no `~` imports: the app auto-imports this directory too.
import { gridHourOf } from './calendarRows'

/** What the plan needs of an appointment type. */
export interface PlaceTypeInfo {
  name: string
  /** places_per_slot; anything below 1 counts as 1. */
  places: number
  /** appointment_type_overrides.places_per_slot: a practitioner's own, instead of `places`. */
  byPractitioner?: Record<string, number>
}

/** A visit drawn in the column, in minutes from the grid's first hour. */
export interface PlaceVisit<K> {
  key: K
  start: number
  end: number
  typeId: string | null
  practitionerId: string | null
  /** Whether it takes a place: a cancelled visit, a class or a marker does not. */
  counts: boolean
  /** Who it is, for "Sigue … hasta" under it. */
  label: string
}

/** A start at which a type with places can be booked: where empty places are drawn. */
export interface PlaceOffer {
  start: number
  places: number
  typeId: string
  practitionerId: string
}

export type PlaceTone = 'part' | 'full' | 'empty' | 'over'

/** The count beside one start's rows: "2/4". */
export interface PlaceRail {
  band: number
  /** Rows above it in its band. */
  offset: number
  rows: number
  start: number
  practitionerId: string | null
  typeId: string | null
  places: number
  booked: number
  tone: PlaceTone
  /** Two types at one start: only ever by hand, and a clash. */
  mixed: boolean
}

/** One free place. */
export interface PlaceFree {
  band: number
  offset: number
  start: number
  practitionerId: string | null
  typeId: string | null
}

/** A start with places, inside a visit that started before it. */
export interface PlaceCont {
  band: number
  offset: number
  start: number
  label: string
  until: number
}

export interface PlaceVisitRow<K> {
  key: K
  band: number
  offset: number
  /** Has a count beside it, so it is drawn inset from the column's edge. */
  railed: boolean
  /** Past the places of its start. */
  over: boolean
}

export interface PlacePlan<K> {
  rowsPerBand: number[]
  visits: PlaceVisitRow<K>[]
  rails: PlaceRail[]
  free: PlaceFree[]
  conts: PlaceCont[]
}

/** The places of a type at one start with one practitioner: theirs, where they have their own. */
export function placesOf(types: Map<string, PlaceTypeInfo>, typeId: string | null, practitionerId?: string | null): number {
  const t = typeId ? types.get(typeId) : undefined
  const own = practitionerId ? t?.byPractitioner?.[practitionerId] : undefined
  return Math.max(1, Math.floor((own ?? t?.places ?? 1) || 1))
}

/** Whether any type on the list takes more than one person at a time, with anyone. */
export function hasPlaceTypes(types: Map<string, PlaceTypeInfo>): boolean {
  for (const t of types.values()) {
    if (t.places > 1) return true
    if (t.byPractitioner && Object.values(t.byPractitioner).some((n) => n > 1)) return true
  }
  return false
}

function gcd(a: number, b: number): number {
  a = Math.abs(Math.round(a))
  b = Math.abs(Math.round(b))
  while (b) [a, b] = [b, a % b]
  return a
}

/** The band rows mode cuts the grid into once places are drawn: one that
 *  divides the hour, the clinic's slot and every place type's length, so each
 *  start with places has a band of its own and its line on the grid. */
export function placeBandMinutes(slotMin: number, stepMinutes: number[]): number {
  let band = gcd(60, slotMin > 0 ? slotMin : 60)
  for (const s of stepMinutes) if (s > 0) band = gcd(band, s)
  return band || 60
}

/** The starts a type is booked at inside working windows (minutes from the
 *  grid's first hour): every `duration` from each window's opening, the whole
 *  visit inside it -- the starts the booking page offers (bookingSlotsForDay). */
export function placeOfferStarts(windows: [number, number][], duration: number): number[] {
  const out: number[] = []
  if (!(duration > 0)) return out
  for (const [open, close] of windows) for (let at = open; at + duration <= close; at += duration) out.push(at)
  return out
}

/** One start with places, as the week shows it: a row with its count. */
export interface PlaceSummary<K> {
  /** Its visits, in the order given; the first is drawn for the row. */
  keys: K[]
  start: number
  practitionerId: string | null
  /** null when two types share the start. */
  typeId: string | null
  places: number
  booked: number
  tone: PlaceTone
  mixed: boolean
}

/**
 * The week's rows, places folded: every start with places becomes one row
 * carrying its count ("17:00 · 3/4 Ajuste"), placed where its first visit was;
 * every other visit stays a row of its own. A week of 15-minute starts four
 * rows deep would not fit a screen, and what a week is read for is how full
 * each afternoon is -- the names are a click away, in the day.
 */
export function summarisePlaces<K>(visits: PlaceVisit<K>[], types: Map<string, PlaceTypeInfo>): ({ visit: K } | { summary: PlaceSummary<K> })[] {
  const groups = new Map<string, PlaceVisit<K>[]>()
  for (const v of visits) {
    if (!v.counts) continue
    const k = `${v.start}|${v.practitionerId ?? ''}`
    const list = groups.get(k)
    if (list) list.push(v)
    else groups.set(k, [v])
  }
  const out: ({ visit: K } | { summary: PlaceSummary<K> })[] = []
  const done = new Set<string>()
  for (const v of visits) {
    const k = `${v.start}|${v.practitionerId ?? ''}`
    const list = v.counts ? groups.get(k) : undefined
    const typeIds = list ? [...new Set(list.map((x) => x.typeId))] : []
    if (!list || Math.max(...typeIds.map((t) => placesOf(types, t, v.practitionerId))) <= 1) {
      out.push({ visit: v.key })
      continue
    }
    if (done.has(k)) continue
    done.add(k)
    const mixed = typeIds.length > 1
    const places = Math.min(...typeIds.map((t) => placesOf(types, t, v.practitionerId)))
    const booked = list.length
    out.push({
      summary: {
        keys: list.map((x) => x.key),
        start: v.start,
        practitionerId: v.practitionerId,
        typeId: mixed ? null : typeIds[0],
        places,
        booked,
        tone: booked > places ? 'over' : booked === places ? 'full' : 'part',
        mixed,
      },
    })
  }
  return out
}

interface Entry<K> {
  start: number
  pid: string
  order: number
  rows: number
  rail?: Omit<PlaceRail, 'band' | 'offset'>
  visits: { key: K; over: boolean; railed: boolean }[]
  free: { typeId: string | null; practitionerId: string | null }[]
  cont?: { label: string; until: number }
}

/**
 * Where every row of one column goes, band by band.
 *
 * `visits` are those drawn in the column, in start order; `offers` the starts
 * with places that may be empty (none: only what is booked gets its places);
 * `bands` and `bandMin` the grid's bands (HourTops). A start that takes one
 * person and is offered nothing more is a row like any other, so a diary
 * without types of several places comes out exactly as rows mode drew it.
 */
export function planPlaces<K>(visits: PlaceVisit<K>[], offers: PlaceOffer[], types: Map<string, PlaceTypeInfo>, bands: number, bandMin: number): PlacePlan<K> {
  const key = (start: number, pid: string | null) => `${start}|${pid ?? ''}`
  const offerAt = new Map<string, PlaceOffer>()
  for (const o of offers) {
    const k = key(o.start, o.practitionerId)
    const had = offerAt.get(k)
    if (!had || o.places > had.places) offerAt.set(k, o)
  }

  const entries: Entry<K>[] = []
  let order = 0
  const groups = new Map<string, PlaceVisit<K>[]>()
  for (const v of visits) {
    if (!v.counts) {
      entries.push({ start: v.start, pid: v.practitionerId ?? '', order: order++, rows: 1, visits: [{ key: v.key, over: false, railed: false }], free: [] })
      continue
    }
    const k = key(v.start, v.practitionerId)
    const list = groups.get(k)
    if (list) list.push(v)
    else groups.set(k, [v])
  }

  for (const [k, list] of groups) {
    const { start, practitionerId } = list[0]
    const offer = offerAt.get(k)
    const typeIds = [...new Set(list.map((v) => v.typeId))]
    const most = Math.max(...typeIds.map((t) => placesOf(types, t, practitionerId)))
    if (most <= 1 && !(offer && offer.places > 1)) {
      for (const v of list) entries.push({ start, pid: practitionerId ?? '', order: order++, rows: 1, visits: [{ key: v.key, over: false, railed: false }], free: [] })
      continue
    }
    const mixed = typeIds.length > 1
    const places = Math.min(...typeIds.map((t) => placesOf(types, t, practitionerId)))
    const n = list.length
    const free = Math.max(0, places - n)
    const typeId = mixed ? null : typeIds[0]
    entries.push({
      start,
      pid: practitionerId ?? '',
      order: order++,
      rows: n + free,
      rail: { rows: n + free, start, practitionerId, typeId, places, booked: n, tone: n > places ? 'over' : n === places ? 'full' : 'part', mixed },
      visits: list.map((v, i) => ({ key: v.key, over: i >= places, railed: true })),
      free: Array.from({ length: free }, () => ({ typeId, practitionerId })),
    })
  }

  for (const [k, o] of offerAt) {
    if (groups.has(k) || o.places <= 1) continue
    const running = visits.filter((v) => v.counts && v.practitionerId === o.practitionerId && v.start < o.start && v.end > o.start)
    if (running.length) {
      const sameType = running.every((v) => v.typeId === running[0].typeId)
      const label = running.length > 1 && sameType && running[0].typeId ? (types.get(running[0].typeId)?.name ?? running[0].label) : running[0].label
      entries.push({ start: o.start, pid: o.practitionerId, order: order++, rows: 1, visits: [], free: [], cont: { label, until: Math.max(...running.map((v) => v.end)) } })
      continue
    }
    entries.push({
      start: o.start,
      pid: o.practitionerId,
      order: order++,
      rows: o.places,
      rail: { rows: o.places, start: o.start, practitionerId: o.practitionerId, typeId: o.typeId, places: o.places, booked: 0, tone: 'empty', mixed: false },
      visits: [],
      free: Array.from({ length: o.places }, () => ({ typeId: o.typeId, practitionerId: o.practitionerId })),
    })
  }

  entries.sort((a, b) => a.start - b.start || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0) || a.order - b.order)

  const plan: PlacePlan<K> = { rowsPerBand: new Array<number>(bands).fill(0), visits: [], rails: [], free: [], conts: [] }
  for (const e of entries) {
    const band = gridHourOf(e.start, bands, bandMin)
    let offset = plan.rowsPerBand[band]
    if (e.rail) plan.rails.push({ ...e.rail, band, offset })
    if (e.cont) plan.conts.push({ band, offset, start: e.start, ...e.cont })
    for (const v of e.visits) plan.visits.push({ key: v.key, band, offset: offset++, railed: v.railed, over: v.over })
    for (const f of e.free) plan.free.push({ band, offset: offset++, start: e.start, ...f })
    plan.rowsPerBand[band] += e.rows
  }
  return plan
}
