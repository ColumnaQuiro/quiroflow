// Same shape clinics.business_hours already uses for the public booking page
// (pages/settings/clinics.vue) -- reused here so the staff Calendar and the
// booking page agree on what "open" means, instead of a second definition.
export type BusinessHours = Record<string, [string, string][]>

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export function dayKeyFor(date: Date): string {
  return DAY_KEYS[date.getDay()]
}

export function windowsForDay(date: Date, hours: BusinessHours | null | undefined): [string, string][] {
  if (!hours) return []
  return hours[dayKeyFor(date)] ?? []
}

// --- One day's hours (shift_days, 20261125125008) ---------------------------
//
// A person's hours on ONE date, instead of their week's: "open a practitioner on
// Friday the 11th", or [] for a day off. They ride on the same hours object as
// the week, under the date itself ('2026-12-11'), which no weekday key can be
// mistaken for -- so everything that already takes a practitioner's hours
// carries them without a second parameter, and practitionerWindowsForDay
// reads them first whenever it is told the date.
//
// Only ever merged into a COPY for reading (withDayHours). Never into what a
// settings screen saves back to team_members.business_hours.

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

export function isDateKey(key: string): boolean {
  return DATE_KEY.test(key)
}

/** A Date's local calendar day as 'YYYY-MM-DD', the key withDayHours files a day under. */
export function dateKeyFor(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** A shift_days row as read: the day, and its hours ([] = not working). */
export interface DayHoursRow {
  day: string
  ranges: [string, string][]
  /**
   * The weekday whose special slots (an appointment type's online windows) the
   * day takes: the Wednesday opened "like a Thursday". Null or missing for its
   * own weekday. 20261221115204_special_day_like_weekday.sql.
   */
  like_weekday?: string | null
}

const WEEKDAY_KEYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])

/**
 * `hours` with these days filed under their dates. Null hours stay "no week of
 * their own" (hasBusinessHoursConfigured ignores date keys), so the clinic's
 * week still stands in on every other day.
 *
 * A worked day that stands in for another weekday also files an empty entry
 * under '<date>~<weekday>' (likeWeekdayOn). Empty, so nothing that reads hours
 * as windows -- or counts whether any are set -- sees anything in it, and no
 * weekday or date lookup can land on it.
 */
export function withDayHours(hours: BusinessHours | null | undefined, days: DayHoursRow[] | null | undefined): BusinessHours | null {
  if (!days?.length) return hours ?? null
  const out: BusinessHours = { ...(hours ?? {}) }
  for (const d of days) {
    out[d.day] = d.ranges ?? []
    if (d.like_weekday && WEEKDAY_KEYS.has(d.like_weekday) && d.ranges?.length) out[`${d.day}~${d.like_weekday}`] = []
  }
  return out
}

/**
 * The weekday a one-off day stands in for (withDayHours), or undefined when it
 * keeps its own. What an appointment type's online windows are read for on
 * that date; assert_booking_type_window reads shift_days.like_weekday the same way.
 */
export function likeWeekdayOn(hours: BusinessHours | null | undefined, dateKey: string | null | undefined): string | undefined {
  if (!hours || !dateKey) return undefined
  const prefix = `${dateKey}~`
  for (const key of Object.keys(hours)) {
    if (key.startsWith(prefix)) return key.slice(prefix.length)
  }
  return undefined
}

/** The hours set for this one date, or undefined when the week applies. */
export function dayHoursOn(hours: BusinessHours | null | undefined, dateKey: string | null | undefined): [string, string][] | undefined {
  if (!hours || !dateKey) return undefined
  const day = hours[dateKey]
  return Array.isArray(day) ? day : undefined
}

// A clinic that has never touched business hours has every day empty --
// treated as "not configured" rather than "closed every day", so the
// working-hours check stays opt-in until a clinic actually sets hours.
// One-off days (date keys) are not a week and do not count.
export function hasBusinessHoursConfigured(hours: BusinessHours | null | undefined): boolean {
  if (!hours) return false
  return Object.entries(hours).some(([key, windows]) => !isDateKey(key) && windows.length > 0)
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

// The hours a practitioner actually works on one day.
//
// A practitioner's own schedule is authoritative -- it is NOT narrowed by the
// clinic's hours. This mirrors PracticeHub, which has no global schedule at
// all: each practitioner carries their own, and that is the only thing that
// decides when they can be seen.
//
// Intersecting the two (which this used to do) meant a stale clinic record
// silently clipped real schedules. One practitioner works Monday 15:00-20:00,
// but the clinic record claimed a 13:00-16:00 closure, so their Monday came out as
// 16:00-20:00 and the first hour vanished. That closure was not real: 284
// appointments in the previous 120 days fell inside it.
//
// clinicWindows stays as the fallback for a practitioner who has never set
// hours -- an account that only fills in clinic hours keeps working, and the
// "any practitioner" booking option still has something to offer. Once a
// practitioner has hours of their own, the clinic's stop applying to them,
// and a day they left empty is a day off rather than "no restriction".
//
// With `dateKey`, a one-off day set for that date (withDayHours) wins over
// both, the same order assert_booking_slot_open reads them in.
export function practitionerWindowsForDay(
  clinicWindows: [string, string][],
  practitionerHours: BusinessHours | null | undefined,
  dayKey: string,
  dateKey?: string | null,
): [string, string][] {
  const day = dayHoursOn(practitionerHours, dateKey)
  if (day) return day
  if (!hasBusinessHoursConfigured(practitionerHours)) return clinicWindows
  return practitionerHours?.[dayKey] ?? []
}

/** practitionerWindowsForDay for a calendar Date: its weekday and its one-off day, if any. */
export function practitionerWindowsOn(
  date: Date,
  clinicHours: BusinessHours | null | undefined,
  practitionerHours: BusinessHours | null | undefined,
): [string, string][] {
  return practitionerWindowsForDay(windowsForDay(date, clinicHours), practitionerHours, dayKeyFor(date), dateKeyFor(date))
}

/**
 * Whether anything says when this person works on this date: a one-off day,
 * their week, or the clinic's. False is "no restriction", the opt-in rule
 * hasBusinessHoursConfigured keeps for a clinic that never set hours.
 */
export function hoursKnownOn(
  date: Date,
  clinicHours: BusinessHours | null | undefined,
  practitionerHours: BusinessHours | null | undefined,
): boolean {
  return !!dayHoursOn(practitionerHours, dateKeyFor(date)) || hasBusinessHoursConfigured(clinicHours) || hasBusinessHoursConfigured(practitionerHours)
}

/** One row of team_member_clinics: the week somebody works at one location, when they have one. */
export interface LocationHours {
  clinic_id: string
  business_hours?: BusinessHours | null
}

// "Has a schedule, and it is empty": practitionerWindowsForDay reads a week
// with no window anywhere as "never set, use the clinic's", which is the
// opposite of what practitionerHoursAt means when every hour somebody would
// work here is spent at their other location. The key is no weekday, so no
// day ever reads it.
const NO_HOURS_HERE: BusinessHours = { none: [['00:00', '00:00']] }

/** `windows` with every stretch of `taken` cut out of them. */
function subtractWindows(windows: [string, string][], taken: [string, string][]): [string, string][] {
  let left = windows.map(([s, e]) => [toMinutes(s), toMinutes(e)] as [number, number])
  for (const [ts, te] of taken.map(([s, e]) => [toMinutes(s), toMinutes(e)] as [number, number])) {
    left = left.flatMap(([s, e]) => {
      if (te <= s || ts >= e) return [[s, e] as [number, number]]
      const parts: [number, number][] = []
      if (ts > s) parts.push([s, ts])
      if (te < e) parts.push([te, e])
      return parts
    })
  }
  return left.map(([s, e]) => [toHhmm(s), toHhmm(e)])
}

// The week somebody works AT ONE LOCATION, to hand to anything that takes a
// practitioner's hours (practitionerWindowsForDay, bookingSlotsForDay…).
//
// A person has one week of their own (team_members.business_hours), and that
// is all there is for somebody at one location. Somebody at two can have a
// week per location (team_member_clinics.business_hours):
//
//   - set for THIS location: those are their hours here, nothing else counts;
//   - not set here but set at ANOTHER: their usual hours (their own, or this
//     location's for somebody with none) minus the time they are down to be
//     there. Filling in "the gym, Tuesday and Thursday evenings" is enough;
//     the clinic stops offering those evenings by itself.
//
// With no per-location week anywhere -- every account before 20261119124321
// -- this returns memberHours untouched. assert_booking_slot_open applies the
// same rule in the database.
//
// One-off days are not carried through: merge them in (withDayHours) AFTER
// this, onto what it returns.
export function practitionerHoursAt(
  clinicId: string | null | undefined,
  clinicHours: BusinessHours | null | undefined,
  memberHours: BusinessHours | null | undefined,
  locations: LocationHours[] | null | undefined,
): BusinessHours | null {
  const set = (locations ?? []).filter((l) => hasBusinessHoursConfigured(l.business_hours))
  if (!clinicId || set.length === 0) return memberHours ?? null
  const here = set.find((l) => l.clinic_id === clinicId)
  if (here) return here.business_hours ?? null
  const base = hasBusinessHoursConfigured(memberHours) ? memberHours : clinicHours
  // Nothing says when they work at all: nothing to take the other location out of.
  if (!hasBusinessHoursConfigured(base)) return memberHours ?? null
  const out: BusinessHours = {}
  for (const day of DAY_KEYS) {
    const elsewhere = set.flatMap((l) => l.business_hours?.[day] ?? [])
    const windows = subtractWindows(base?.[day] ?? [], elsewhere)
    if (windows.length) out[day] = windows
  }
  return hasBusinessHoursConfigured(out) ? out : NO_HOURS_HERE
}

// The whole week somebody works, wherever they are: for what is about the
// PERSON rather than one location -- their shift against what they clocked,
// the days a holiday uses up, when a push would reach them off duty.
//
// Their usual hours (their own, or clinicHours for a practitioner with none)
// plus the week set for each location. An evening at a second location that
// their usual hours do not cover is still an evening at work. With no
// per-location week anywhere this returns memberHours untouched.
export function wholeWeek(
  clinicHours: BusinessHours | null | undefined,
  memberHours: BusinessHours | null | undefined,
  locations: { business_hours: BusinessHours | null }[] | null | undefined,
): BusinessHours | null {
  const set = (locations ?? []).filter((l) => hasBusinessHoursConfigured(l.business_hours))
  if (set.length === 0) return memberHours ?? null
  const base = hasBusinessHoursConfigured(memberHours) ? memberHours : clinicHours
  const out: BusinessHours = {}
  for (const day of DAY_KEYS) {
    const windows = mergeWindows([...(base?.[day] ?? []), ...set.flatMap((l) => l.business_hours?.[day] ?? [])])
    if (windows.length) out[day] = windows
  }
  return out
}

function toHhmm(mins: number): string {
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
}

/** Overlapping or touching windows folded together, in order. */
export function mergeWindows(windows: [string, string][]): [string, string][] {
  const ranges = windows.map(([s, e]) => [toMinutes(s), toMinutes(e)] as [number, number]).sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const r of ranges) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out.map(([s, e]) => [toHhmm(s), toHhmm(e)])
}

// When ANYONE is working on a day -- what the calendar leaves un-hatched when
// it is showing the whole clinic rather than one practitioner.
//
// Each practitioner contributes their own windows (practitionerWindowsForDay:
// their schedule, or the clinic's for someone who never set one). Returns
// null for "no restriction at all": if even one practitioner has no hours and
// the clinic has none to lend them, nothing says when that person is off, and
// hatching the day would claim a closure nobody configured -- the same
// opt-in rule hasBusinessHoursConfigured applies to a single schedule.
export function unionWorkingWindows(
  date: Date,
  clinicHours: BusinessHours | null | undefined,
  practitionerHours: (BusinessHours | null | undefined)[],
): [string, string][] | null {
  const clinicConfigured = hasBusinessHoursConfigured(clinicHours)
  const clinicWindows = windowsForDay(date, clinicHours)
  if (practitionerHours.length === 0) return clinicConfigured ? clinicWindows : null
  const dateKey = dateKeyFor(date)
  const all: [string, string][] = []
  for (const hours of practitionerHours) {
    if (!dayHoursOn(hours, dateKey) && !hasBusinessHoursConfigured(hours) && !clinicConfigured) return null
    all.push(...practitionerWindowsForDay(clinicWindows, hours, dayKeyFor(date), dateKey))
  }
  return mergeWindows(all)
}

/** Whether `mins` (minutes since midnight) falls inside any window. */
export function withinWindows(mins: number, windows: [string, string][]): boolean {
  return windows.some(([s, e]) => mins >= toMinutes(s) && mins < toMinutes(e))
}

// Is this instant outside the hours ONE named practitioner works?
//
// Their own schedule if they have one, the clinic's if they never set any
// (practitionerWindowsForDay above), and false -- "not outside" -- when
// neither is configured, so the check stays opt-in until a clinic fills hours
// in.
//
// It lives here because three callers need this exact question and two of
// them had their own copy of it: the appointment modal, the new-appointment
// panel, and the calendar's drag/reschedule. The calendar's version asked it
// of whichever practitioner's TAB was open -- or, on a room or all-staff tab,
// of the UNION of everyone working that day -- rather than of the
// practitioner the appointment belongs to. Those are different questions, and
// on a shared grid they routinely disagree: Lauren McCoy sat in Jordana's
// Wednesday morning, which Jordana does not work, because Natacha does, and
// neither the reassignment nor the move that followed said a word.
export function outsideWorkingHours(
  at: Date,
  clinicHours: BusinessHours | null | undefined,
  practitionerHours: BusinessHours | null | undefined,
): boolean {
  const dateKey = dateKeyFor(at)
  if (!dayHoursOn(practitionerHours, dateKey) && !hasBusinessHoursConfigured(clinicHours) && !hasBusinessHoursConfigured(practitionerHours)) return false
  const windows = practitionerWindowsForDay(windowsForDay(at, clinicHours), practitionerHours, dayKeyFor(at), dateKey)
  return !withinWindows(at.getHours() * 60 + at.getMinutes(), windows)
}
