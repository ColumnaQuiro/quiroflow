// The times a patient is offered on a day: the public booking page
// (pages/book/[slug].vue) and the patient app (mobile/pages/book.vue) both
// build them here, so the two cannot drift apart -- and so they agree with
// what the booking functions accept (assert_booking_slot_open in
// 20260930141539_online_booking_obeys_the_calendar.sql).
//
// Everything is read in the CLINIC's time zone. Both screens used to build
// slots with Date#setHours, which is the DEVICE's zone: a patient booking a
// Madrid clinic from the Canaries was offered 09:00 Canaries time as the
// clinic's 09:00 (really 10:00 in Madrid), and one abroad was offered hours
// the clinic is shut. The weekday came from getDay(), the device's weekday,
// which near midnight is not the clinic's.
//
// Pure, with no `~` imports: the app auto-imports this directory too, and in
// its build `~` resolves to mobile/.
import { likeWeekdayOn, practitionerWindowsForDay, type BusinessHours } from './businessHours'
import { DEFAULT_CLINIC_TIMEZONE, wallClock, wallClockToUtc } from './clinicClock'

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export interface BookingBusyRange {
  starts_at: string
  ends_at: string
  /**
   * A visit of the type being booked, which has places left at this start
   * (appointment_types.places_per_slot): a slot starting exactly here joins
   * it instead of clashing. Any other start overlapping it still clashes.
   */
  joinable?: boolean
  /**
   * A first visit may start in its last this-many minutes
   * (team_members.first_visit_overlap_minutes, for the type being booked):
   * get_booking_busy_times_for_type's tail_minutes. Absent or 0: never.
   */
  tail_minutes?: number | null
}

/**
 * Who a patient books with when they are not asked: the only practitioner
 * there is, or -- for a type that skips the choice
 * (appointment_types.online_bypass_practitioner) and has several -- 'any', so
 * every one of their diaries is offered and the time picked says whose visit
 * it is. Null when the patient chooses.
 *
 * Skipping the choice used to take the first practitioner listed, so the
 * page offered that one person's week and never anybody else's: a clinic's
 * first-visit offer showed one chiropractor's full week while the other had
 * free times (12 Dec 2026).
 */
export function bookingPractitionerUnasked(practitionerIds: string[], bypass: boolean): string | 'any' | null {
  if (practitionerIds.length === 1) return practitionerIds[0]!
  if (bypass && practitionerIds.length > 1) return 'any'
  return null
}

/** A visit as the slot builders read it, with its type when it is known. */
export interface TypedBusyRange extends BookingBusyRange {
  typeId?: string | null
  /**
   * How much of the practitioner's capacity it takes
   * (appointment_types.capacity_units). Absent, all of it: a held time or
   * time on duty shares with nothing.
   */
  units?: number | null
}

/**
 * The busy times for booking one type: its visits that still have a place at
 * their start become joinable, as get_booking_busy_times_for_type marks them
 * and appointment_slot_taken (20261202164523_places_per_slot.sql) accepts.
 * A type with one place per slot gets the list back unchanged.
 */
export function busyForType(busy: TypedBusyRange[], type: { id: string; placesPerSlot?: number | null }): BookingBusyRange[] {
  const places = Math.max(1, Math.floor(Number(type.placesPerSlot) || 1))
  if (places <= 1) return busy
  const taken = new Map<number, number>()
  for (const b of busy) {
    if (b.typeId !== type.id) continue
    const at = Date.parse(b.starts_at)
    taken.set(at, (taken.get(at) ?? 0) + 1)
  }
  return busy.map((b) => (b.typeId === type.id && (taken.get(Date.parse(b.starts_at)) ?? 0) < places ? { ...b, joinable: true } : b))
}

/**
 * A practitioner's visits as busy for booking `type`: with tail_minutes when
 * it is a first visit and they allow one in the last minutes of another
 * (team_members.first_visit_overlap_minutes), as get_booking_busy_times_for_type
 * marks them. Visits only -- blocked time is never started into.
 */
export function visitsWithFirstVisitTail<T extends BookingBusyRange>(visits: T[], type: { stage?: string | null }, overlapMinutes: number | null | undefined): (T & Pick<BookingBusyRange, 'tail_minutes'>)[] {
  const minutes = Math.max(0, Math.floor(Number(overlapMinutes) || 0))
  if (!minutes || (type.stage !== 'first_visit' && type.stage !== 'first_visit_offer')) return visits
  return visits.map((v) => ({ ...v, tail_minutes: minutes }))
}

/**
 * A practitioner's visits as busy for booking `type` when they have a
 * capacity (team_members.appointments_at_once): not each visit, but each
 * stretch with no room left for one more of the type -- the units on at once
 * plus the type's own pass the capacity, or the type is at its own
 * places_per_slot. As get_booking_busy_times_for_type gives them and
 * appointment_slot_taken judges them (20261224101500_practitioner_capacity.sql).
 *
 * A stretch made only of visits of the type starting at its start can still
 * be joined while a place is left, and one in the last minutes of its visits
 * (visitsWithFirstVisitTail) can still be started into, whatever the capacity.
 */
export function busyForCapacity(visits: TypedBusyRange[], type: { id: string; placesPerSlot?: number | null; capacityUnits?: number | null }, atOnce: number): BookingBusyRange[] {
  const places = Math.max(1, Math.floor(Number(type.placesPerSlot) || 1))
  const own = Math.max(1, Math.floor(Number(type.capacityUnits) || 1))
  const on = visits.map((v) => ({ start: Date.parse(v.starts_at), end: Date.parse(v.ends_at), same: v.typeId === type.id, units: v.units ?? Infinity, tail: Math.max(0, Number(v.tail_minutes) || 0) }))
  const bounds = [...new Set(on.flatMap((v) => [v.start, v.end]))].sort((a, b) => a - b)
  const out: BookingBusyRange[] = []
  for (let i = 0; i + 1 < bounds.length; i++) {
    const from = bounds[i]!
    const to = bounds[i + 1]!
    const covering = on.filter((v) => v.start <= from && v.end > from)
    if (covering.length === 0) continue
    const full = covering.reduce((sum, v) => sum + v.units, own) > atOnce || (places > 1 && covering.filter((v) => v.same).length >= places)
    if (!full) continue
    const lastEnd = Math.max(...covering.map((v) => v.end))
    const tail = Math.min(...covering.map((v) => v.tail)) - Math.ceil((lastEnd - to) / 60000)
    out.push({
      starts_at: new Date(from).toISOString(),
      ends_at: new Date(to).toISOString(),
      ...(covering.length < places && covering.every((v) => v.same && v.start === from) ? { joinable: true } : {}),
      ...(tail > 0 ? { tail_minutes: tail } : {}),
    })
  }
  return out
}

/** "2026-10-05" for the calendar cell a Date stands for (its own y/m/d, as the grid built it). */
export function calendarDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Weekday key ('mon'…) of a calendar date -- the date's own, whatever zone the device is in. */
export function weekdayKeyOf(date: string): string {
  return DAY_KEYS[new Date(`${date}T00:00:00Z`).getUTCDay()]
}

/**
 * appointment_types.online_booking_windows: the times a type can be booked
 * online (20261122184746_appointment_type_booking_windows.sql), PracticeHub's
 * "special" slots. Null for whenever the practitioner is free.
 *
 * A practitioner with a week of their own in `practitioners` uses it; everyone
 * else uses `all`. Each week is the shape of clinics.business_hours, and a day
 * with no window is a day the type is not offered online.
 */
export interface OnlineBookingWindows {
  all?: BusinessHours | null
  practitioners?: Record<string, BusinessHours> | null
}

/** Which practitioner, on which type's windows: what narrows the hours to a type's online times. */
export interface TypeWindowsFor {
  windows: OnlineBookingWindows | null | undefined
  practitionerId: string | null | undefined
}

/**
 * The windows a type can be booked online on one weekday for one practitioner,
 * or null when it has none (no restriction). online_booking_windows_on in the
 * migration is the same rule.
 */
export function typeWindowsOn(windows: OnlineBookingWindows | null | undefined, day: string, practitionerId: string | null | undefined): [string, string][] | null {
  if (!windows || typeof windows !== 'object') return null
  const own = practitionerId ? windows.practitioners?.[practitionerId] : undefined
  const week = own && typeof own === 'object' ? own : (windows.all ?? {})
  const today = week[day]
  return Array.isArray(today) ? today : []
}

/** Where two lists of "HH:MM" windows overlap, in order. */
export function intersectWindows(a: [string, string][], b: [string, string][]): [string, string][] {
  const out: [string, string][] = []
  for (const [s1, e1] of a) {
    for (const [s2, e2] of b) {
      const s = s1 > s2 ? s1 : s2
      const e = e1 < e2 ? e1 : e2
      if (s < e) out.push([s, e])
    }
  }
  return out.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
}

/**
 * The hours a practitioner works on a calendar date: practitionerWindowsForDay,
 * keyed by the date itself. With `type`, only the part of them that type can be
 * booked online in -- the slots then step from the start of that overlap, as
 * assert_booking_type_window accepts them.
 */
export function bookingWindowsFor(date: string, clinicHours: BusinessHours | null | undefined, practitionerHours: BusinessHours | null | undefined, type?: TypeWindowsFor | null): [string, string][] {
  const day = weekdayKeyOf(date)
  // `date` is the clinic's calendar date, the key a one-off day is filed under
  // (withDayHours), so a day set for that date wins over the week.
  const working = practitionerWindowsForDay(clinicHours?.[day] ?? [], practitionerHours, day, date)
  // A one-off day opened "like a Thursday" offers a Thursday's special slots.
  const only = type ? typeWindowsOn(type.windows, likeWeekdayOn(practitionerHours, date) ?? day, type.practitionerId) : null
  return only ? intersectWindows(working, only) : working
}

export interface BookingSlotQuery {
  /** The clinic's calendar date, YYYY-MM-DD. */
  date: string
  timeZone: string | null | undefined
  clinicHours: BusinessHours | null | undefined
  practitionerHours: BusinessHours | null | undefined
  durationMinutes: number
  /** Their appointments and the blocks that apply to them (whole clinic or theirs). */
  busy: BookingBusyRange[]
  /** Only starts strictly after this. Defaults to now. */
  notBefore?: Date
  /** Only starts at or before this, when set (the booking horizon). */
  notAfter?: Date
  /**
   * The appointment type's online windows and whose slots these are, for what
   * a patient is offered. Staff screens leave it out: the desk books a type at
   * any time.
   */
  type?: TypeWindowsFor | null
}

/**
 * The starts offered on one day: stepped by the visit's own length from the
 * start of each working window, and the moment each busy stretch inside it
 * ends -- the whole visit inside the window, clear of everything busy.
 *
 * The ends because the step alone misses them: a 45-minute visit steps 15:00,
 * 15:45 … 18:45, 19:30, so with somebody booked 18:00-19:00 and the day ending
 * at 20:00, 19:00-19:45 was free and nobody was ever offered it -- not the
 * receptionist, not the booking page (4 Dec 2026: a patient asked for 19:00
 * and was sent to the following week). Right after another visit is also the
 * time that leaves the diary without a gap.
 */
export function bookingSlotsForDay(q: BookingSlotQuery): Date[] {
  const timeZone = q.timeZone || DEFAULT_CLINIC_TIMEZONE
  const duration = q.durationMinutes * 60000
  if (duration <= 0) return []
  const notBefore = (q.notBefore ?? new Date()).getTime()
  const notAfter = q.notAfter?.getTime()
  const busy = q.busy.map((b) => ({ start: Date.parse(b.starts_at), end: Date.parse(b.ends_at), joinable: b.joinable === true, tail: Math.max(0, Number(b.tail_minutes) || 0) * 60000 }))
  const out = new Set<number>()
  for (const [open, close] of bookingWindowsFor(q.date, q.clinicHours, q.practitionerHours, q.type)) {
    const windowStart = wallClockToUtc(q.date, open, timeZone)
    const windowEnd = wallClockToUtc(q.date, close, timeZone)
    const candidates: number[] = []
    for (let cursor = windowStart; cursor + duration <= windowEnd; cursor += duration) candidates.push(cursor)
    for (const b of busy) if (b.end > windowStart && b.end + duration <= windowEnd) candidates.push(b.end)
    // And where a visit's last minutes open, when a first visit may start in
    // them (tail_minutes): an adjustment 18:00-18:15 offers 18:00.
    for (const b of busy) {
      if (!b.tail) continue
      const at = Math.max(b.start, b.end - b.tail)
      if (at >= windowStart && at + duration <= windowEnd) candidates.push(at)
    }
    for (const cursor of candidates) {
      if (cursor <= notBefore) continue
      if (notAfter !== undefined && cursor > notAfter) continue
      const end = cursor + duration
      // Overlapping anything busy clashes, except joining a visit of this
      // type at its own start while it has a place left, or starting in a
      // visit's last minutes when a first visit may (appointment_slot_taken).
      if (busy.some((b) => b.start < end && b.end > cursor && !(b.joinable && b.start === cursor) && !(b.tail && cursor >= b.end - b.tail))) continue
      out.add(cursor)
    }
  }
  return [...out].sort((a, b) => a - b).map((at) => new Date(at))
}

/**
 * At most `perDay` of a day's times, spread across it: the first, the last and
 * evenly between (appointment_types.online_slots_per_day, the booking page's
 * "3 times a day" for first visits). Null, 0 or more than there are keeps them
 * all. In order, and the same picks for the same list, so a reload shows the
 * same times; when one is booked the list changes and another takes its place.
 */
export function spreadDaySlots<T>(slots: T[], perDay: number | null | undefined): T[] {
  const n = Math.floor(Number(perDay))
  if (!Number.isFinite(n) || n <= 0 || slots.length <= n) return slots
  if (n === 1) return [slots[0]!]
  const last = slots.length - 1
  return Array.from({ length: n }, (_, i) => slots[Math.round((i * last) / (n - 1))]!)
}

export type StaffTimeState = 'free' | 'busy' | 'closed'
export interface StaffTime {
  at: Date
  /** free: inside their hours and clear. busy: overlaps a visit or a block. closed: outside their hours. */
  state: StaffTimeState
}

/**
 * Every time of a day staff can put a visit at (the staff app's book and move
 * sheets). A patient is only ever offered the free ones, but the desk books
 * over a lunch break or on top of another visit on purpose, as the web
 * calendar lets it after asking -- so the taken and out-of-hours times are
 * listed too, marked, rather than left out.
 *
 * A grid every half hour (every visit, for one shorter than that) from the
 * first window back to `earliest` and on to `latest` or the last window's
 * close, plus the same steps from the start of every other window, so hours
 * that open off the grid (16:15) still start on time. `extra` adds starts off
 * the grid (a time held down on the agenda). Each is marked on its own, so a
 * start off the grid is still called free or not by the same rule.
 *
 * Not stepped by the visit's length, as a patient's slots are: the desk fills
 * a diary of mixed lengths, and a 60-minute visit stepped by the hour from a
 * 15:00 opening never offered 15:30 -- the one free hour a cancellation left
 * between 15:30 and 16:30 read as "no free times left" (30 Nov 2026). The web
 * calendar's new-visit panel steps every 30 minutes too.
 */
export function staffDayTimes(q: BookingSlotQuery & { extra?: Date[]; earliest?: string; latest?: string }): StaffTime[] {
  const timeZone = q.timeZone || DEFAULT_CLINIC_TIMEZONE
  const duration = q.durationMinutes * 60000
  if (duration <= 0) return []
  const notBefore = (q.notBefore ?? new Date()).getTime()
  const windows = bookingWindowsFor(q.date, q.clinicHours, q.practitionerHours).map(([open, close]) => ({
    open: wallClockToUtc(q.date, open, timeZone),
    close: wallClockToUtc(q.date, close, timeZone),
  }))
  const busy = q.busy.map((b) => ({ start: Date.parse(b.starts_at), end: Date.parse(b.ends_at) }))
  const step = Math.min(Math.max(q.durationMinutes, 10), 30) * 60000
  const earliest = wallClockToUtc(q.date, q.earliest ?? '08:00', timeZone)
  const latest = Math.max(wallClockToUtc(q.date, q.latest ?? '21:00', timeZone), ...windows.map((w) => w.close))
  let first = windows.length ? Math.min(...windows.map((w) => w.open)) : earliest
  while (first - step >= earliest) first -= step
  const starts = new Set<number>()
  for (let at = first; at + duration <= latest; at += step) starts.add(at)
  for (const w of windows) for (let at = w.open; at + duration <= w.close; at += step) starts.add(at)
  for (const d of q.extra ?? []) starts.add(d.getTime())
  return [...starts]
    .filter((at) => at > notBefore && (q.notAfter === undefined || at <= q.notAfter.getTime()))
    .sort((a, b) => a - b)
    .map((at) => {
      const end = at + duration
      const state: StaffTimeState = busy.some((b) => b.start < end && b.end > at) ? 'busy' : windows.some((w) => at >= w.open && end <= w.close) ? 'free' : 'closed'
      return { at: new Date(at), state }
    })
}

/** "09:30" -- a slot as the clinic's clock shows it. */
export function clinicTimeLabel(at: Date, timeZone: string | null | undefined): string {
  return at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: timeZone || DEFAULT_CLINIC_TIMEZONE })
}

/** The clinic's hour at `at`, for splitting a day into morning and afternoon. */
export function clinicHourOf(at: Date, timeZone: string | null | undefined): number {
  return wallClock(at, timeZone || DEFAULT_CLINIC_TIMEZONE).hour
}
