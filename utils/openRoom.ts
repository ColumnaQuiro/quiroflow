// «Sala abierta» (clinics.open_room, 20261222131000_open_room.sql): types seen
// by whoever is on duty are booked at the clinic, not with a person. The day
// view then stops being a column per room and becomes «De turno» plus a column
// per practitioner (design canvas WKR1feYffPRc38wdWyRzSv, option 2A, approved
// 22 Dec 2026).
//
// How many fit at each start is the database's answer (get_open_room_calendar),
// never worked out again here: this only says which rows to draw for it.
//
// Pure, with no `~` imports: the app auto-imports this directory too.
import type { PlacePlan, PlaceVisit } from './calendarPlaces'
import { gridHourOf } from './calendarRows'

/** The column of the visits seen by whoever is on duty. */
export const DUTY_COLUMN = '__duty'
const PRACTITIONER_PREFIX = '__prac:'

export function practitionerColumn(id: string): string {
  return `${PRACTITIONER_PREFIX}${id}`
}
/** Whose column it is; null for any other. */
export function practitionerOfColumn(columnId: string): string | null {
  return columnId.startsWith(PRACTITIONER_PREFIX) ? columnId.slice(PRACTITIONER_PREFIX.length) : null
}

/** One start of a type on duty, in minutes from the grid's first hour. */
export interface DutySlot {
  typeId: string
  start: number
  places: number
  /** Booked, as the database counts it: more than is drawn when some are hidden. */
  taken: number
  /** Working then and free for it. */
  freeIds: string[]
  /** Working then, on something of their own. */
  busyIds: string[]
}

/** One start as it is drawn: its count, and the rows it has. */
export interface DutyStart {
  band: number
  /** Rows above it in its band. */
  offset: number
  rows: number
  start: number
  typeId: string | null
  places: number
  booked: number
  over: boolean
  /** Only on a start's first type: said once per start. */
  busyIds: string[]
}

export interface DutyPlan<K> extends PlacePlan<K> {
  starts: DutyStart[]
}

/**
 * The type whose free places a start draws. Types on duty share the same
 * people, so the free places of two of them at one start are the same places
 * twice: only the type that takes most is drawn empty (the first of the
 * clinic's list on a tie), and the others show what is booked of them.
 */
export function mainDutySlots(slots: DutySlot[], typeOrder: string[]): Map<number, DutySlot> {
  const rank = (id: string) => {
    const i = typeOrder.indexOf(id)
    return i < 0 ? typeOrder.length : i
  }
  const main = new Map<number, DutySlot>()
  for (const s of slots) {
    const had = main.get(s.start)
    if (!had || s.places > had.places || (s.places === had.places && rank(s.typeId) < rank(had.typeId))) main.set(s.start, s)
  }
  return main
}

/** Where every row of the «De turno» column goes, band by band. */
export function planDuty<K>(visits: PlaceVisit<K>[], slots: DutySlot[], typeOrder: string[], bands: number, bandMin: number): DutyPlan<K> {
  const plan: DutyPlan<K> = { rowsPerBand: new Array<number>(bands).fill(0), visits: [], rails: [], free: [], conts: [], starts: [] }
  const main = mainDutySlots(slots, typeOrder)
  const slotAt = new Map(slots.map((s) => [`${s.start}|${s.typeId}`, s]))
  const booked = new Map<string, PlaceVisit<K>[]>()
  const loose: PlaceVisit<K>[] = []
  for (const v of visits) {
    if (!v.counts) {
      loose.push(v)
      continue
    }
    const k = `${v.start}|${v.typeId ?? ''}`
    const list = booked.get(k)
    if (list) list.push(v)
    else booked.set(k, [v])
  }

  const starts = [...new Set([...main.keys(), ...visits.map((v) => v.start)])].sort((a, b) => a - b)
  for (const start of starts) {
    const band = gridHourOf(start, bands, bandMin)
    const lead = main.get(start)
    // The type drawn with its free places first, then what is booked of others.
    const typeIds = [...new Set([...(lead ? [lead.typeId] : []), ...[...booked.keys()].filter((k) => k.startsWith(`${start}|`)).map((k) => k.slice(k.indexOf('|') + 1))])]
    let said = false
    for (const typeId of typeIds) {
      const list = booked.get(`${start}|${typeId}`) ?? []
      const slot = slotAt.get(`${start}|${typeId}`)
      const places = slot?.places ?? 0
      const taken = Math.max(list.length, slot?.taken ?? 0)
      const free = lead?.typeId === typeId ? Math.max(0, places - taken) : 0
      const rows = Math.max(1, list.length + free)
      const offset = plan.rowsPerBand[band]
      plan.starts.push({ band, offset, rows, start, typeId: typeId || null, places, booked: taken, over: taken > places, busyIds: said ? [] : (lead ?? slot)?.busyIds ?? [] })
      said = true
      list.forEach((v, i) => plan.visits.push({ key: v.key, band, offset: offset + i, railed: true, over: i >= places }))
      for (let i = 0; i < free; i++) plan.free.push({ band, offset: offset + list.length + i, start, practitionerId: null, typeId: typeId || null })
      plan.rowsPerBand[band] += rows
    }
    // A cancelled visit or the mark of a moved one takes no place.
    for (const v of loose) if (v.start === start) plan.visits.push({ key: v.key, band, offset: plan.rowsPerBand[band]++, railed: true, over: false })
  }
  return plan
}

/** The starts at which one practitioner is seeing whoever is on duty. */
export function dutyStartsOf(slots: DutySlot[], practitionerId: string): number[] {
  return [...new Set(slots.filter((s) => s.freeIds.includes(practitionerId)).map((s) => s.start))].sort((a, b) => a - b)
}

/** One start of the week, folded: how many are booked and how many fit. */
export interface DutyFold<K> {
  keys: K[]
  typeId: string | null
  booked: number
  places: number
}

/** The week's rows: each start of a type on duty is one row with its count. */
export function foldDuty<K>(visits: PlaceVisit<K>[], isDuty: (key: K) => boolean, slots: DutySlot[]): ({ visit: K } | { fold: DutyFold<K> })[] {
  const slotAt = new Map(slots.map((s) => [`${s.start}|${s.typeId}`, s]))
  const folds = new Map<string, DutyFold<K>>()
  const out: ({ visit: K } | { fold: DutyFold<K> })[] = []
  for (const v of visits) {
    if (!v.counts || !isDuty(v.key)) {
      out.push({ visit: v.key })
      continue
    }
    const k = `${v.start}|${v.typeId ?? ''}`
    const had = folds.get(k)
    if (had) {
      had.keys.push(v.key)
      had.booked = Math.max(had.booked, had.keys.length)
      continue
    }
    const slot = slotAt.get(k)
    const fold: DutyFold<K> = { keys: [v.key], typeId: v.typeId, booked: Math.max(1, slot?.taken ?? 0), places: slot?.places ?? 0 }
    folds.set(k, fold)
    out.push({ fold })
  }
  return out
}

/** «16–20 h», «10–14 y 16:30–20 h»: the hours beside a practitioner's name. */
export function shortHours(windows: [string, string][], and: string): string {
  const at = (hhmm: string) => {
    const [h, m] = hhmm.split(':')
    return m === '00' ? String(Number(h)) : `${Number(h)}:${m}`
  }
  return windows.map(([a, b]) => `${at(a)}–${at(b)}`).join(` ${and} `)
}
