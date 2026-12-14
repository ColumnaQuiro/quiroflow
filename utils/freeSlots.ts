// "Can she come Thursday at six?" -- the two answers the create panel gives
// while a booking is being made: whether the time asked for clashes with
// something already booked, and if it does (or anyway), the next times that
// do not. Pure, so the rules are pinned without a database.

import { withinWindows } from './businessHours'

export interface Busy {
  start: number
  end: number
  /** Who is in it, for "Javier tiene a Clara Vidal a las 20:30". */
  label?: string
}

/** The first booking overlapping [start, end), if any. */
export function firstClash(start: number, end: number, busy: Busy[]): Busy | null {
  return busy.filter((b) => b.start < end && b.end > start).sort((a, b) => a.start - b.start)[0] ?? null
}

export interface FreeSlotSearch {
  /** Search from here onwards. */
  from: Date
  durationMin: number
  /** Candidate starts are on this grid (the clinic's slot size). */
  stepMin: number
  /** When the practitioner works on a day; null = no hours configured, any time. */
  windowsFor: (day: Date) => [string, string][] | null
  busy: Busy[]
  count: number
  /** How many days ahead to look before giving up. */
  days: number
  /** The calendar's visible hours, for days with no configured windows. */
  dayStartHour?: number
  dayEndHour?: number
  /** Nothing earlier than this is offered (defaults to `from`). */
  notBefore?: Date
}

/**
 * The next `count` starts, from `from`, that fit the duration inside working
 * hours and overlap nothing booked.
 */
export function findFreeSlots(q: FreeSlotSearch): Date[] {
  const out: Date[] = []
  const notBefore = (q.notBefore ?? q.from).getTime()
  const dayStart = (q.dayStartHour ?? 8) * 60
  const dayEnd = (q.dayEndHour ?? 20) * 60
  for (let d = 0; d < q.days && out.length < q.count; d++) {
    const day = new Date(q.from)
    day.setDate(day.getDate() + d)
    day.setHours(0, 0, 0, 0)
    const windows = q.windowsFor(day)
    if (windows && windows.length === 0) continue
    for (let m = dayStart; m + q.durationMin <= dayEnd && out.length < q.count; m += q.stepMin) {
      const start = new Date(day)
      start.setMinutes(m)
      const s = start.getTime()
      if (s < notBefore) continue
      const e = s + q.durationMin * 60000
      // The whole visit inside the hours, not just its start.
      if (windows && (!withinWindows(m, windows) || !withinWindows(m + q.durationMin - 1, windows))) continue
      if (firstClash(s, e, q.busy)) continue
      out.push(start)
    }
  }
  return out
}

export interface CheckoutDayQuery {
  /** The day, at midnight. */
  day: Date
  durationMin: number
  stepMin: number
  /**
   * When the visit's practitioner works that day: null = no hours configured
   * anywhere, so the calendar's visible hours stand in; [] = not working.
   */
  windows: [string, string][] | null
  /** The calendar's visible hours, for a day with no configured windows. */
  dayStartHour: number
  dayEndHour: number
  /** The visit's own time of day, in minutes: most patients keep their slot. */
  anchorMin: number
  busy: Busy[]
  now: number
  max: number
  /**
   * Chosen by the desk -- on the calendar or in the week -- one time or
   * several (a patient booked for more than one visit at once): always in,
   * wherever they fall.
   */
  picked?: Date | readonly Date[] | null
  /** The plan's suggestion: in only when it is inside the hours. */
  plan?: Date | null
}

/**
 * The times the checkout's "Próxima cita" offers on one day, in minutes since
 * midnight: the visit's own time of day (even when taken, so it can be shown
 * struck through) and the free times nearest to it, at least a visit's length
 * apart. Every one of them fits the whole visit inside the practitioner's
 * hours -- it used to be the calendar's visible hours (08:00-21:00), so a
 * clinic open 10-14 and 16-20 was offered 08:30, 14:15 and 20:30.
 */
export function checkoutDayTimes(q: CheckoutDayQuery): number[] {
  const { windows, durationMin: dur } = q
  const sameDay = (d: Date) => d.getFullYear() === q.day.getFullYear() && d.getMonth() === q.day.getMonth() && d.getDate() === q.day.getDate()
  const picks = (q.picked == null ? [] : Array.isArray(q.picked) ? q.picked : [q.picked as Date]).filter(sameDay)
  if (windows && windows.length === 0 && !picks.length) return []
  const first = windows ? 0 : q.dayStartHour * 60
  const last = windows ? 24 * 60 : q.dayEndHour * 60
  const fits = (m: number) => m >= first && m + dur <= last && (!windows || (withinWindows(m, windows) && withinWindows(m + dur - 1, windows)))
  const at = (m: number) => {
    const d = new Date(q.day)
    d.setMinutes(m)
    return d.getTime()
  }
  const isFree = (m: number) => !firstClash(at(m), at(m) + dur * 60000, q.busy)
  const gap = Math.max(q.stepMin, dur)
  const chosen: number[] = []
  if (fits(q.anchorMin) && at(q.anchorMin) >= q.now) chosen.push(q.anchorMin)
  const free: number[] = []
  for (let m = first; m + dur <= last; m += q.stepMin) {
    if (fits(m) && at(m) >= q.now && isFree(m)) free.push(m)
  }
  free.sort((x, y) => Math.abs(x - q.anchorMin) - Math.abs(y - q.anchorMin) || x - y)
  for (const m of free) {
    if (chosen.length >= q.max) break
    if (chosen.every((c) => Math.abs(c - m) >= gap)) chosen.push(m)
  }
  const kept = new Set<number>()
  const musts: [Date, boolean][] = [...picks.map((d) => [d, true] as [Date, boolean]), ...(q.plan && sameDay(q.plan) ? [[q.plan, false] as [Date, boolean]] : [])]
  for (const [must, always] of musts) {
    const m = must.getHours() * 60 + must.getMinutes()
    if (chosen.includes(m)) {
      kept.add(m)
      continue
    }
    if (!always && !fits(m)) continue
    // In place of the time furthest from the visit's own -- never one picked.
    if (chosen.length >= q.max) {
      const out = chosen.filter((c) => !kept.has(c)).sort((x, y) => Math.abs(y - q.anchorMin) - Math.abs(x - q.anchorMin))[0]
      if (out !== undefined) chosen.splice(chosen.indexOf(out), 1)
    }
    chosen.push(m)
    kept.add(m)
  }
  return chosen.sort((x, y) => x - y)
}

/** One practitioner's side of a day, for checkoutDayTimesAny. */
export interface DayOf {
  id: string
  /** Their hours that day: null = none configured (the visible hours stand in), [] = not working. */
  windows: [string, string][] | null
  /** What is booked for them (or the room the visit would take). */
  busy: Busy[]
  /** The next visit's length with them (a per-practitioner override can differ). */
  durationMin: number
}

/**
 * The times the checkout's "Próxima cita" offers on one day under
 * «Cualquiera» (canvas "Profesional de la próxima cita", option B, chosen
 * 14 Dec 2026): the free times of every practitioner together, each with who
 * is free then, nearest the visit's own time of day first and at least a
 * visit's length apart -- the same rule checkoutDayTimes applies to one
 * person. A time someone has already ticked is always in, with whoever it was
 * ticked with. Unlike checkoutDayTimes, a taken time is never shown: struck
 * through, it would say nobody is free, which «Cualquiera» cannot tell.
 */
export function checkoutDayTimesAny(q: {
  day: Date
  people: DayOf[]
  stepMin: number
  dayStartHour: number
  dayEndHour: number
  anchorMin: number
  now: number
  max: number
  picked?: readonly { at: Date; who: string | null }[]
}): { min: number; who: string[] }[] {
  const at = (m: number) => {
    const d = new Date(q.day)
    d.setMinutes(m)
    return d.getTime()
  }
  const sameDay = (d: Date) => d.getFullYear() === q.day.getFullYear() && d.getMonth() === q.day.getMonth() && d.getDate() === q.day.getDate()
  const freeWho = new Map<number, string[]>()
  for (const p of q.people) {
    if (p.windows && p.windows.length === 0) continue
    const first = p.windows ? 0 : q.dayStartHour * 60
    const last = p.windows ? 24 * 60 : q.dayEndHour * 60
    for (let m = first; m + p.durationMin <= last; m += q.stepMin) {
      if (p.windows && !(withinWindows(m, p.windows) && withinWindows(m + p.durationMin - 1, p.windows))) continue
      if (at(m) < q.now || firstClash(at(m), at(m) + p.durationMin * 60000, p.busy)) continue
      freeWho.set(m, [...(freeWho.get(m) ?? []), p.id])
    }
  }
  const gap = Math.max(q.stepMin, Math.min(...q.people.map((p) => p.durationMin), Number.POSITIVE_INFINITY))
  const free = [...freeWho.keys()].sort((x, y) => Math.abs(x - q.anchorMin) - Math.abs(y - q.anchorMin) || x - y)
  const chosen: number[] = []
  for (const m of free) {
    if (chosen.length >= q.max) break
    if (chosen.every((c) => Math.abs(c - m) >= gap)) chosen.push(m)
  }
  const out = new Map<number, string[]>(chosen.map((m) => [m, freeWho.get(m)!]))
  for (const p of (q.picked ?? []).filter((x) => sameDay(x.at))) {
    const m = p.at.getHours() * 60 + p.at.getMinutes()
    if (out.has(m)) continue
    // In place of the time furthest from the visit's own -- never one picked.
    if (out.size >= q.max) {
      const pickedMins = new Set((q.picked ?? []).filter((x) => sameDay(x.at)).map((x) => x.at.getHours() * 60 + x.at.getMinutes()))
      const drop = [...out.keys()].filter((c) => !pickedMins.has(c)).sort((x, y) => Math.abs(y - q.anchorMin) - Math.abs(x - q.anchorMin))[0]
      if (drop !== undefined) out.delete(drop)
    }
    out.set(m, p.who ? [p.who] : (freeWho.get(m) ?? []))
  }
  return [...out.entries()].sort(([x], [y]) => x - y).map(([min, who]) => ({ min, who }))
}

/** Whether a visit starting at `at` fits inside the hours of its day (null: no hours configured). */
export function fitsWorkingWindows(at: Date, durationMin: number, windows: [string, string][] | null): boolean {
  if (!windows) return true
  const m = at.getHours() * 60 + at.getMinutes()
  return withinWindows(m, windows) && withinWindows(m + durationMin - 1, windows)
}
