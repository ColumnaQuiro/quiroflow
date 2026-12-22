// The calendar on paper (canvas XtMqJBHB, sheets A and E, 21 Dec 2026).
//
// What the calendar has on screen -- its day or its week, under the clinic and
// the practitioner it is filtered to -- split into the sheets that get
// printed:
//
//   A  the day: one A4 portrait sheet per practitioner, a line per visit with
//      the visit's note and the patient's sticky note, which is the sheet a
//      chiropractor takes into the room;
//   E  the week: one A4 landscape sheet, a row per practitioner and a column
//      per day, a line per visit (time and patient) and no notes.
//
// Pure: the page hands in visits it has already read and shaped, so this is
// testable without a browser (tests/unit/calendar-print.test.ts).
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.
import { toDateKey } from './localDates'

export interface PrintVisit {
  id: string
  startsAt: string
  endsAt: string
  practitionerId: string | null
  /** The name the visit carries for its practitioner, for one the picker no longer lists. */
  practitionerName: string | null
  patientName: string
  /** "Lucía Ferrer": the first name and the first word of the surname, for the week's one-line cells. */
  shortName: string
  typeName: string | null
  typeColor: string | null
  /** The appointment's own note. */
  note: string | null
  /** The patient's sticky note, the one the file keeps across visits. */
  patientNote: string | null
  age: number | null
  phone: string | null
  /** The bono the visit comes out of, or how many it could (choices > 1). */
  bono: { packageName: string; remaining: number; total: number; choices: number } | null
  owesCents: number
}

/** A row of the week, or a sheet of the day: a practitioner, or the visits with nobody. */
export interface PrintPerson {
  /** null: the visits no practitioner is assigned to. */
  id: string | null
  /** '' for the visits with nobody: the sheet names them in the reader's language. */
  name: string
}

/** A line on the day sheet: a visit, or a stretch of an hour and a half or more with none. */
export type PrintDayLine = { kind: 'visit'; visit: PrintVisit } | { kind: 'gap'; from: string; to: string }

export interface PrintDaySheet {
  person: PrintPerson
  lines: PrintDayLine[]
  count: number
  /** Visits starting before 14:00, and from 14:00 on. */
  morning: number
  afternoon: number
}

/** A gap this long between one visit's end and the next one's start is written in ("No appointments from 12:30 to 16:30"). */
export const PRINT_GAP_MINUTES = 90

/** "Lucía Ferrer" from "Lucía" and "Ferrer Llop". */
export function printShortName(firstName: string | null | undefined, lastName: string | null | undefined): string {
  const first = firstName?.trim() ?? ''
  const surname = lastName?.trim().split(/\s+/)[0] ?? ''
  return [first, surname].filter(Boolean).join(' ')
}

function byStart(a: PrintVisit, b: PrintVisit): number {
  return a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : a.patientName.localeCompare(b.patientName, 'es')
}

/**
 * Who gets a sheet (the day) or a row (the week), in the picker's order.
 *
 * On one practitioner's tab (`only`), that practitioner, even with nothing
 * booked: an empty sheet says the day is free. On the whole clinic, everyone
 * with a visit in it, then the visits with nobody. Someone with nothing booked
 * gets no sheet, or a clinic of eight prints eight pages for a day three work.
 */
export function printPeople(
  visits: readonly PrintVisit[],
  members: readonly { id: string; full_name: string }[],
  only: PrintPerson | null,
): PrintPerson[] {
  if (only) return [only]
  const booked = new Set(visits.map((v) => v.practitionerId))
  const people: PrintPerson[] = members.filter((m) => booked.has(m.id)).map((m) => ({ id: m.id, name: m.full_name }))
  // Someone with a visit here whom the picker does not list (assigned to
  // another clinic since) still gets a sheet, under the name the visit carries.
  const listed = new Set(people.map((p) => p.id))
  for (const v of visits) {
    if (!v.practitionerId || listed.has(v.practitionerId)) continue
    listed.add(v.practitionerId)
    people.push({ id: v.practitionerId, name: v.practitionerName ?? '' })
  }
  if (booked.has(null)) people.push({ id: null, name: '' })
  return people
}

/** The day sheet's lines: its visits by time, with the long gaps between them written in. */
export function printDayLines(visits: readonly PrintVisit[]): PrintDayLine[] {
  const sorted = [...visits].sort(byStart)
  const lines: PrintDayLine[] = []
  let latestEnd: string | null = null
  for (const visit of sorted) {
    if (latestEnd && new Date(visit.startsAt).getTime() - new Date(latestEnd).getTime() >= PRINT_GAP_MINUTES * 60_000) {
      lines.push({ kind: 'gap', from: latestEnd, to: visit.startsAt })
    }
    lines.push({ kind: 'visit', visit })
    if (!latestEnd || new Date(visit.endsAt) > new Date(latestEnd)) latestEnd = visit.endsAt
  }
  return lines
}

/** Sheet A: the day's visits, a sheet per person. */
export function printDaySheets(visits: readonly PrintVisit[], people: readonly PrintPerson[]): PrintDaySheet[] {
  return people.map((person) => {
    const mine = visits.filter((v) => v.practitionerId === person.id)
    const morning = mine.filter((v) => new Date(v.startsAt).getHours() < 14).length
    return { person, lines: printDayLines(mine), count: mine.length, morning, afternoon: mine.length - morning }
  })
}

export interface PrintWeekRow {
  person: PrintPerson
  count: number
  /** The person's visits on each day, by dateKey, by time. */
  days: Record<string, PrintVisit[]>
}

/** Sheet E: a row per person, a cell per day. */
export function printWeekRows(visits: readonly PrintVisit[], people: readonly PrintPerson[], days: readonly Date[]): PrintWeekRow[] {
  const sorted = [...visits].sort(byStart)
  return people.map((person) => {
    const cells: Record<string, PrintVisit[]> = {}
    for (const d of days) cells[toDateKey(d)] = []
    let count = 0
    for (const v of sorted) {
      if (v.practitionerId !== person.id) continue
      const cell = cells[toDateKey(new Date(v.startsAt))]
      if (!cell) continue
      cell.push(v)
      count++
    }
    return { person, count, days: cells }
  })
}

/** The appointment types on the sheet, once each, for the week's legend. */
export function printLegend(visits: readonly PrintVisit[]): { name: string; color: string }[] {
  const seen = new Map<string, string>()
  for (const v of visits) if (v.typeName && v.typeColor && !seen.has(v.typeName)) seen.set(v.typeName, v.typeColor)
  return [...seen].map(([name, color]) => ({ name, color })).sort((a, b) => a.name.localeCompare(b.name, 'es'))
}
