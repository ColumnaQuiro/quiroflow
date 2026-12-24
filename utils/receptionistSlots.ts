// The free times the AI receptionist may offer, and the prompt that lists them.
//
// The Booking section used to say "you may offer up to N times within the
// next X days" while nothing gave the model the calendar or even today's
// date, so every time it offered was invented and a colleague had to take it
// back (#691 stopped it offering any). This computes the real ones, with the
// same per-day function the booking page and the patient app use
// (bookingSlotsForDay), from rows the server has already read.
//
// Pure, with no `~` imports: the app auto-imports this directory too, and in
// its build `~` resolves to mobile/.
import { bookingSlotsForDay, bookingWindowsFor, busyForCapacity, busyForType, clinicTimeLabel, visitsWithFirstVisitTail, type BookingBusyRange, type OnlineBookingWindows, type TypedBusyRange } from './bookingSlots'
import { practitionerHoursAt, withDayHours, type BusinessHours, type DayHoursRow, type LocationHours } from './businessHours'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, nextDate, startOfLocalDate } from './clinicClock'
import type { PromptType } from './receptionistTypes'
import { offeredAtClinic } from './typeClinics'

export interface SlotClinic {
  id: string
  name: string
  timeZone: string | null
  businessHours: BusinessHours | null
}

export interface SlotPractitioner {
  id: string
  businessHours: BusinessHours | null
  /** The clinics they work at (team_member_clinics). */
  clinicIds: string[]
  /** Their week at each location, where they have one per location (team_member_clinics.business_hours). */
  locationHours?: LocationHours[]
  /** Their one-off days (shift_days): those dates' hours instead of the week's, [] = not working. */
  dayHours?: DayHoursRow[]
  /** team_members.first_visit_overlap_minutes: a first visit may start in the last this-many minutes of another visit of theirs. */
  firstVisitOverlapMinutes?: number | null
  /** team_members.appointments_at_once: how much they can have on at once; null for no capacity. */
  appointmentsAtOnce?: number | null
}

export interface SlotType extends PromptType {
  id: string
  /** appointment_type_overrides.duration_minutes, by practitioner. */
  durationByPractitioner?: Record<string, number>
  /** appointment_types.practitioner_ids: only these do it; empty or absent for everyone. */
  practitionerIds?: string[] | null
  /** appointment_types.clinic_ids: offered at these only; empty or absent for every clinic (offeredAtClinic). */
  clinicIds?: string[] | null
  /**
   * appointment_types.online_booking_windows: offered only at these times, as
   * on the booking page; null or absent for any free time.
   */
  onlineWindows?: OnlineBookingWindows | null
  /** appointment_types.places_per_slot: how many of it one practitioner takes at one start; absent for one. */
  placesPerSlot?: number | null
  /** appointment_types.capacity_units: how much of a practitioner's capacity it takes; absent for one. */
  capacityUnits?: number | null
  /** appointment_type_overrides.places_per_slot, by practitioner: theirs instead of the type's. */
  placesByPractitioner?: Record<string, number>
  /**
   * «Sala abierta»: at these clinics (by id) the type is seen by whoever is on
   * duty, and these are its starts with a place left, already counted by the
   * database -- nobody's diary is read for it there. Null: seen on duty, but
   * nobody in particular can be asked for, so not listed for the person named.
   */
  dutyStarts?: Record<string, string[] | null>
}

export interface SlotAppointment extends BookingBusyRange {
  practitionerId: string | null
  /** Its appointment type, so a type with several places a slot can join it; absent for a hold. */
  typeId?: string | null
  /** How much of the practitioner's capacity it takes (TypedBusyRange.units); absent for a hold, which takes it all. */
  units?: number | null
}

export interface SlotBlock extends BookingBusyRange {
  clinicId: string
  practitionerId: string | null
}

export interface SlotDay {
  /** The clinic's calendar date, YYYY-MM-DD. */
  date: string
  /** "09:30", on the clinic's clock. */
  times: string[]
  /**
   * Those of `times` that start as a visit with the same practitioner ends,
   * or end as one starts: offered first, so the day is booked in a block
   * rather than in islands (cluster booking). Absent when none.
   */
  nextTo?: string[]
}

/** One list in the prompt: the free times of one or more types at one clinic. */
export interface SlotGroup {
  /** Which clinic the times are at -- what a booking from them is made at. */
  clinicId: string
  /** Set only when the account has more than one clinic. */
  clinicName: string | null
  types: PromptType[]
  /** Days with at least one free time; a day with none is left out. */
  days: SlotDay[]
  /** Seen by whoever is on duty («Sala abierta»): the times are with nobody in particular. */
  onDuty?: boolean
  /** The last day listed, when the list was cut short; later days are not shown. */
  truncatedAfter: string | null
}

export interface ReceptionistAvailability {
  groups: SlotGroup[]
}

/**
 * Whether there is any time at all to offer. A list that could not be
 * computed (null) has none, and so does one whose every type is full: what a
 * practitioner on leave looks like, their calendar blocked for the days
 * (loadPatientCalendar then offers the team's instead).
 */
export function hasFreeTimes(availability: ReceptionistAvailability | null): boolean {
  return Boolean(availability?.groups.some((group) => group.days.length > 0))
}

/**
 * How many times one list may hold. Each reply pays for every token of the
 * prompt (about three a time), and a 90-day window can produce over a
 * thousand starts; the earliest days are the ones a patient is choosing
 * between. 240 covers the default 14-day window for one practitioner seeing
 * 30-minute visits 08:00-19:00 on weekdays, which is 220. Whole days are
 * dropped, never part of one, so a listed day is always complete and an
 * absent afternoon really is taken.
 */
export const MAX_TIMES_PER_LIST = 240

export interface ReceptionistSlotQuery {
  now: Date
  clinics: SlotClinic[]
  practitioners: SlotPractitioner[]
  types: SlotType[]
  appointments: SlotAppointment[]
  blocks: SlotBlock[]
  bookingWindowDays: number
  minimumNoticeMinutes: number
  /**
   * Where the window starts, when not now: the find_free_times tool looking
   * at a later week. The window is then bookingWindowDays from here, and the
   * minimum notice still counts from `now`.
   */
  from?: Date
  /** Overrides MAX_TIMES_PER_LIST. */
  maxTimesPerList?: number
  /**
   * Name the clinic over each list even when only one of them is here: the
   * account has others, and "at 10:00" without saying where is half an answer.
   */
  nameClinics?: boolean
}

/**
 * The free starts for each offered type, per clinic.
 *
 * Practitioners and blocks are read the way the public API's availability
 * does: a practitioner's appointments and own blocks keep them away at every
 * clinic, a block naming nobody closes only its own clinic, and a
 * practitioner's duration override for a type is the length of their slots.
 * Times are merged across practitioners -- the patient is choosing a time,
 * and the colleague who confirms it chooses who.
 *
 * Returns null when there is nothing to compute from: no clinic, nobody who
 * can be booked, or no working hours anywhere in the window. That is a setup
 * gap, not a full calendar, and the prompt must not tell a patient "nothing
 * is free" when the truth is "unknown".
 */
export function receptionistSlotGroups(q: ReceptionistSlotQuery): ReceptionistAvailability | null {
  if (q.types.length === 0) return null
  const start = q.from && q.from > q.now ? q.from : q.now
  const notice = new Date(q.now.getTime() + q.minimumNoticeMinutes * 60000)
  const notBefore = notice > start ? notice : start
  const notAfter = new Date(start.getTime() + q.bookingWindowDays * 86400000)
  const maxTimes = q.maxTimesPerList ?? MAX_TIMES_PER_LIST

  const perClinic: { clinic: SlotClinic; lists: { types: PromptType[]; days: SlotDay[]; truncatedAfter: string | null; onDuty?: boolean }[] }[] = []
  for (const clinic of q.clinics) {
    const timeZone = clinic.timeZone || DEFAULT_CLINIC_TIMEZONE
    // With the hours each works at THIS clinic (practitionerHoursAt): somebody
    // here two evenings a week is offered those, not their whole week. Their
    // one-off days on top (withDayHours): an extra Friday is offered, a day
    // off is not, as assert_booking_slot_open judges them.
    const staff = q.practitioners
      .filter((p) => p.clinicIds.includes(clinic.id))
      .map((p) => ({ ...p, businessHours: withDayHours(practitionerHoursAt(clinic.id, clinic.businessHours, p.businessHours, p.locationHours), p.dayHours) }))
    const here = clinic.id
    // Not a full calendar but one with nothing of it here: no list at all, so
    // the prompt never says "no free times" of a clinic that does not offer it.
    const offeredHere = q.types.filter((type) => offeredAtClinic(type.clinicIds, here))
    const duty = offeredHere.some((type) => type.dutyStarts?.[here])
    if (offeredHere.length === 0 || (staff.length === 0 && !duty)) continue
    const visits = new Map(staff.map((p) => [p.id, q.appointments.filter((a) => a.practitionerId === p.id) as TypedBusyRange[]]))
    const blocked = new Map(staff.map((p) => [p.id, q.blocks.filter((b) => b.practitionerId === p.id || (b.practitionerId === null && b.clinicId === clinic.id)) as TypedBusyRange[]]))
    // Where each practitioner's visits start and end, for cluster booking:
    // their visits only, not blocks -- a time beside a lunch break is no gap
    // saved.
    const edges = new Map(staff.map((p) => {
      const own = q.appointments.filter((a) => a.practitionerId === p.id)
      return [p.id, { starts: new Set(own.map((a) => new Date(a.starts_at).getTime())), ends: new Set(own.map((a) => new Date(a.ends_at).getTime())) }]
    }))

    // Every day listed is listed whole. The window used to end at this
    // moment's clock time on its last day, so that day showed only its
    // morning -- while the prompt says a day's missing afternoon is taken,
    // and the model does not look up a day it already has (9 Nov 2026).
    const lastDate = clinicDateOf(new Date(notAfter.getTime() - 1), timeZone)
    const windowEnd = startOfLocalDate(nextDate(lastDate), timeZone)
    const dates: string[] = []
    for (let date = clinicDateOf(start, timeZone); date <= lastDate; date = nextDate(date)) dates.push(date)
    // Nobody works on any day of the window: hours not set up, not booked solid.
    const anyHours = dates.some((date) => staff.some((p) => bookingWindowsFor(date, clinic.businessHours, p.businessHours).length > 0))
    if (!anyHours && !duty) continue

    // Without hours, only what is on duty has times to speak of: a list for
    // the rest would read as full when it is unknown.
    const listed = offeredHere.filter((type) => (type.dutyStarts && here in type.dutyStarts ? type.dutyStarts[here] !== null : anyHours))
    const lists = listed.map((type) => {
      const onDuty = type.dutyStarts?.[here] ?? null
      const days: SlotDay[] = []
      let count = 0
      let truncatedAfter: string | null = null
      for (const date of dates) {
        const starts = new Set<number>()
        const packed = new Set<number>()
        if (onDuty) {
          for (const start of onDuty) {
            const at = new Date(start)
            if (at >= notBefore && at < windowEnd && clinicDateOf(at, timeZone) === date) starts.add(at.getTime())
          }
        }
        for (const p of onDuty ? [] : staff) {
          if (type.practitionerIds?.length && !type.practitionerIds.includes(p.id)) continue
          const durationMinutes = type.durationByPractitioner?.[p.id] ?? type.durationMinutes
          const edge = edges.get(p.id)!
          const theirs = visitsWithFirstVisitTail(visits.get(p.id) ?? [], type, p.firstVisitOverlapMinutes)
          const closed = blocked.get(p.id) ?? []
          const asked = { id: type.id, placesPerSlot: type.placesByPractitioner?.[p.id] ?? type.placesPerSlot }
          const slots = bookingSlotsForDay({
            date,
            timeZone,
            clinicHours: clinic.businessHours,
            practitionerHours: p.businessHours,
            durationMinutes,
            // A type taking several at once can join one of its own visits,
            // and a first visit may start in the last minutes of one, with a
            // practitioner who works that way (visitsWithFirstVisitTail).
            // With a capacity, only what leaves no room for one more is busy.
            busy: p.appointmentsAtOnce ? [...busyForCapacity(theirs, { ...asked, capacityUnits: type.capacityUnits }, p.appointmentsAtOnce), ...closed] : busyForType([...theirs, ...closed], asked),
            notBefore,
            notAfter: windowEnd,
            type: { windows: type.onlineWindows, practitionerId: p.id },
          })
          for (const at of slots) {
            starts.add(at.getTime())
            if (edge.ends.has(at.getTime()) || edge.starts.has(at.getTime() + durationMinutes * 60000)) packed.add(at.getTime())
          }
        }
        if (starts.size === 0) continue
        if (days.length > 0 && count + starts.size > maxTimes) {
          truncatedAfter = days[days.length - 1]!.date
          break
        }
        count += starts.size
        const label = (at: number) => clinicTimeLabel(new Date(at), timeZone)
        const nextTo = [...packed].sort((a, b) => a - b).map(label)
        days.push({ date, times: [...starts].sort((a, b) => a - b).map(label), ...(nextTo.length ? { nextTo } : {}) })
      }
      return { types: [{ name: type.name, durationMinutes: type.durationMinutes }], days, truncatedAfter, ...(onDuty ? { onDuty: true } : {}) }
    })

    if (lists.length === 0) continue

    // Types whose lists come out identical (the same length, say) are listed
    // once under all their names: the same times twice is tokens for nothing.
    const merged: typeof lists = []
    for (const list of lists) {
      const twin = merged.find((m) => m.truncatedAfter === list.truncatedAfter && m.onDuty === list.onDuty && JSON.stringify(m.days) === JSON.stringify(list.days))
      if (twin) twin.types.push(...list.types)
      else merged.push(list)
    }
    perClinic.push({ clinic, lists: merged })
  }

  if (perClinic.length === 0) return null
  const named = q.nameClinics || perClinic.length > 1
  return {
    groups: perClinic.flatMap(({ clinic, lists }) => lists.map((list) => ({ clinicId: clinic.id, clinicName: named ? clinic.name : null, ...list }))),
  }
}

/** "Monday 2026-10-12" -- the date's own weekday, whatever zone this runs in. */
function dayLabel(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
  return `${weekday} ${date}`
}

/**
 * The current date and time at the clinic. Without it the model has no idea
 * what "tomorrow" or "el jueves" means, and dates it writes are guesses.
 */
export function receptionistClockSection(now: Date, timeZone: string | null | undefined): string {
  const zone = timeZone || DEFAULT_CLINIC_TIMEZONE
  const date = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: zone })
  return `# Now\nIt is ${date}, ${clinicTimeLabel(now, zone)} at the clinic (${zone}). Read "today", "tomorrow" and any weekday the patient mentions against this.\n\n${receptionistCalendarGuide(now, zone)}`
}

const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/**
 * The next two weeks with the words people use for each day, worked out here
 * rather than by the model. Left to work it out, it read "¿puede ser este
 * lunes?", written at 00:13 on a Saturday, as the Monday a week later and
 * answered about the wrong day (21 Nov 2026); "la semana que viene" had been
 * read as the week after before that (6 and 7 Nov). Spanish usage:
 * - "hoy", "mañana", "pasado mañana";
 * - "este lunes" or "el lunes": the first Monday after today;
 * - "la semana que viene" / "la próxima semana": Monday to Sunday after the
 *   current week -- on a Saturday or Sunday, the days just ahead;
 * - "el lunes que viene" / "el próximo lunes" when that Monday is still in
 *   the current week is the one point people disagree on: say the date and
 *   ask.
 */
export function receptionistCalendarGuide(now: Date, timeZone: string): string {
  const today = clinicDateOf(now, timeZone)
  const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()
  const days: string[] = [today]
  while (days.length < 15) days.push(nextDate(days[days.length - 1]))
  // Monday to Sunday of the current week ends on the first Sunday from today.
  const endOfWeek = days.find((d) => weekdayOf(d) === 0)!
  const nextWeek = days.slice(days.indexOf(endOfWeek) + 1, days.indexOf(endOfWeek) + 8)
  const label = (date: string) => `${WEEKDAYS_EN[weekdayOf(date)]} ${date}`
  const lines = days.map((date, i) => {
    const words: string[] = []
    if (i === 0) words.push('hoy')
    if (i === 1) words.push('mañana')
    if (i === 2) words.push('pasado mañana')
    const es = WEEKDAYS_ES[weekdayOf(date)]
    if (i >= 1 && i <= 7) words.push(`este ${es}`, `el ${es}`)
    if (date > endOfWeek && date <= nextWeek[nextWeek.length - 1]) words.push(`el ${es} que viene`, `el próximo ${es}`)
    return `- ${label(date)}${words.length ? `: ${[...new Set(words)].map((w) => `"${w}"`).join(', ')}` : ''}`
  })
  return [
    '# What their words mean',
    'Use this table for any day they name; never work a date out yourself. When you answer about a day, name it with its date ("el lunes 23 de noviembre"), so a misreading shows at once.',
    ...lines,
    `- "esta semana": ${label(today)} to ${label(endOfWeek)}.`,
    `- "la semana que viene", "la próxima semana": ${label(nextWeek[0])} to ${label(nextWeek[nextWeek.length - 1])}.`,
    'If what they wrote fits two days (a weekday "que viene" while that day is still this week, or a date that does not match its weekday), say both dates and ask which.',
  ].join('\n')
}

/**
 * The free times as lists, one per type (or types with identical times) and
 * clinic. Shared by the Booking section and the find_free_times tool, so the
 * model reads a tool answer exactly the way it reads the prompt.
 */
export function availabilityLists(availability: ReceptionistAvailability, emptyWindow: string): string[] {
  return availability.groups.map((group) => {
    const names = group.types.map((type) => `${type.name} (${type.durationMinutes} min)`).join(', ')
    const heading = `## ${names}${group.clinicName ? ` at ${group.clinicName}` : ''}${group.onDuty ? ', seen by whoever is on duty' : ''}`
    if (group.days.length === 0) return `${heading}\nNo free times ${emptyWindow}.`
    const days = group.days.map((day) => `- ${dayLabel(day.date)}: ${day.times.map((time) => (day.nextTo?.includes(time) ? `${time}*` : time)).join(', ')}`).join('\n')
    const more = group.truncatedAfter ? `\n(This list stops at ${group.truncatedAfter}. Later days may have free times; they are just not shown.)` : ''
    return `${heading}\n${days}${more}`
  })
}

/**
 * The Booking section: the free times as a list to offer from when they could
 * be computed, and otherwise #691's "ask when suits, a colleague confirms" --
 * failing closed, since a model with no list can only invent.
 *
 * With `searchTool`, the model can also look further ahead than the list
 * (find_free_times), so a patient asking about December is answered from the
 * calendar rather than handed to a colleague. The list stays: most patients
 * want the next days, and answering them costs no extra round trip.
 */
export function receptionistBookingSection(opts: {
  availability: ReceptionistAvailability | null
  slotsPerReply: number
  bookingWindowDays: number
  searchTool?: boolean
  /** Set when the times are only this patient's own practitioner(s). */
  withWhom?: string[] | null
  /** Set when their own practitioner(s) had nothing and these are the team's (loadPatientCalendar). */
  insteadOf?: string[] | null
}): string {
  if (!opts.availability) {
    return `# Booking\nYou cannot see the clinic's calendar, so never propose a specific day or time and never say a time is free. Ask which days and whether mornings or afternoons suit them (within the next ${opts.bookingWindowDays} days), then say your colleague will confirm an exact time shortly.`
  }

  const lists = availabilityLists(opts.availability, `in the next ${opts.bookingWindowDays} days`)
  const n = opts.slotsPerReply
  const multiClinic = opts.availability.groups.some((group) => group.clinicName)
  const onDuty = opts.availability.groups.some((group) => group.onDuty)
  return [
    `# Booking\nThese are the free start times in the clinic's calendar for the next ${opts.bookingWindowDays} days, in the clinic's local time. A day missing from a list has nothing free for those appointments, unless the list says it stops before that day.`,
    // A returning patient is seen by their own practitioner, so the list is
    // theirs alone, and "con Natacha" is part of the answer.
    opts.withWhom?.length && !opts.availability.groups.every((group) => group.onDuty)
      ? `${onDuty ? 'The times in the lists that do not say "seen by whoever is on duty"' : 'These times'} are only with ${opts.withWhom.join(' or ')}, who sees this patient${opts.searchTool && !onDuty ? ', and so is everything find_free_times returns' : ''}. Say who ${onDuty ? 'those times are' : 'the time is'} with. If they ask to see someone else, say your colleague will arrange it.`
      : opts.insteadOf?.length
        ? `This patient is usually seen by ${opts.insteadOf.join(' or ')}, who has no free time in the next ${opts.bookingWindowDays} days, so these times are with other practitioners at the clinic. When you offer one, say plainly that ${opts.insteadOf.join(' or ')} has no free time these weeks and that this time is with a colleague -- never why, which you do not know. If they would rather wait for ${opts.insteadOf.join(' or ')}, say your colleague will arrange it.`
        : '',
    // «Sala abierta»: nobody's name goes with these times.
    onDuty
      ? `The lists headed "seen by whoever is on duty" are with nobody in particular, whoever usually sees this patient: never say or promise who will see them. If they ask who it is with, say whoever is on duty at that moment.`
      : '',
    ...lists,
    [
      `Offer times ONLY from this list${opts.searchTool ? ' or from what find_free_times returns' : ''}, at exactly the listed times, and at most ${n} time${n === 1 ? '' : 's'} per reply. Never offer a day, time or type that is not listed, never shift a listed time, and never say a time is free unless it is listed.`,
      // A first visit being moved was offered a time from the adjustments'
      // list, which a first visit does not fit (23 Oct 2026).
      `Each list is for the appointments in its heading: take times only from the list for the type you are booking or moving, since a time free for a short visit may not be free for a longer one.`,
      // Cluster booking: a time beside a visit already booked keeps the
      // practitioner's day in one block instead of islands with gaps nobody
      // can fill.
      `Choose times that fit what the patient has said about when suits them; if they have not said, offer the earliest ones, on different days where possible. A time marked * starts right as another visit ends, or ends right as one starts: among the times that suit them, offer those first, so the day has no gaps. The * is not part of the time -- never write it to the patient, and book the time without it.`,
      multiClinic ? `The clinic has several locations and each list is for one of them: a time is free only at the clinic in its heading. Offer times at the clinic they want, and ask which one if it is not clear. Always say which clinic a time is at, and give that clinic's name to the tools as clinic. A visit they already have moves only to times at its own clinic.` : '',
      opts.searchTool
        ? `If they ask about a date after this list, or the list stops before the day they want, call find_free_times for those dates before answering -- never say a later day is free or full without it. If nothing found suits them, ask which days and whether mornings or afternoons suit them, and say your colleague will confirm an exact time shortly.`
        : `If nothing listed suits them, or they want a day that is not listed, do not invent one: ask which days and whether mornings or afternoons suit them, and say your colleague will confirm an exact time shortly.`,
    ]
      .filter(Boolean)
      .join(' '),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** What offer_times says of the times it kept that are nobody's: seen by whoever is on duty («Sala abierta»). */
export const ON_DUTY_OFFER_NOTE = ' These are seen by whoever is on duty, not by anyone in particular: do not write who they are with, not even who usually sees this patient.'

/** At most this many days per find_free_times call: a month reads in one answer. */
export const FREE_TIMES_MAX_DAYS = 31
/** And no further ahead than this. A clinic's diary a year out is mostly guesswork. */
export const FREE_TIMES_HORIZON_DAYS = 365
/** Fewer than the prompt's list: a tool answer is read once, for one question. */
export const FREE_TIMES_MAX_TIMES = 120

export interface FreeTimesQuery {
  /** First clinic date to look at, YYYY-MM-DD, never before today. */
  from: string
  days: number
  /** Narrows to one of the person's types by name; null for all of them. */
  typeName: string | null
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function dayNumber(date: string): number | null {
  if (!ISO_DATE.test(date)) return null
  const ms = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
  // Rejects 2026-02-31, which Date.UTC would quietly roll into March.
  return new Date(ms).toISOString().slice(0, 10) === date ? ms / 86400000 : null
}

function dateOfDay(n: number): string {
  return new Date(n * 86400000).toISOString().slice(0, 10)
}

/**
 * What the model asked find_free_times for, checked. Returns an error the
 * model can act on rather than throwing: a bad date is the model's to fix,
 * and it reads the tool result.
 */
export function parseFreeTimesInput(input: unknown, today: string): FreeTimesQuery | { error: string } {
  const value = (input ?? {}) as { from_date?: unknown; to_date?: unknown; appointment_type?: unknown }
  const todayN = dayNumber(today)!
  const fromN = typeof value.from_date === 'string' ? dayNumber(value.from_date) : null
  if (fromN === null) return { error: 'from_date must be a date as YYYY-MM-DD.' }
  const toN = value.to_date === undefined || value.to_date === null || value.to_date === '' ? fromN : typeof value.to_date === 'string' ? dayNumber(value.to_date) : null
  if (toN === null) return { error: 'to_date must be a date as YYYY-MM-DD, or left out.' }
  if (toN < fromN) return { error: 'to_date is before from_date.' }
  if (toN < todayN) return { error: `Those dates are in the past; today is ${today}.` }
  const start = Math.max(fromN, todayN)
  if (start > todayN + FREE_TIMES_HORIZON_DAYS) return { error: `You can only look up to ${FREE_TIMES_HORIZON_DAYS} days ahead. Say your colleague will arrange a date that far out.` }
  const end = Math.min(toN, start + FREE_TIMES_MAX_DAYS - 1, todayN + FREE_TIMES_HORIZON_DAYS)
  const typeName = typeof value.appointment_type === 'string' && value.appointment_type.trim() ? value.appointment_type.trim() : null
  return { from: dateOfDay(start), days: end - start + 1, typeName }
}
