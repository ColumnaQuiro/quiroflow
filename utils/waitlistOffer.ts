// The rules for offering a freed slot to the waitlist, shared by the server
// that makes the offer (server/utils/waitlistOffer.ts) and the cancel step
// that shows staff who will get it and until when -- so the screen cannot
// promise one person or one deadline while the server picks another.
import { DEFAULT_CLINIC_TIMEZONE, wallClock } from './clinicClock'

// How long a waitlisted patient has to claim an offered slot before it's
// released back to the pool (expire-cron.post.ts) and re-offered to the
// next match. Short enough that a freed slot doesn't sit unusable for long,
// long enough that someone can see a WhatsApp message and respond.
export const WAITLIST_OFFER_TTL_HOURS = 2

// ...but never past this close to the visit. A slot starting in 50 minutes
// offered with a two-hour window could be claimed after it had begun; 20
// minutes is the least that still lets someone get to the clinic.
export const WAITLIST_OFFER_CUTOFF_MINUTES = 20

/**
 * When an offer made at `now` for a slot starting at `startsAt` lapses:
 * min(now + TTL, startsAt - cutoff). null when that is already past -- the
 * slot starts too soon for anyone to take it, so no offer should go out.
 */
export function offerExpiresAt(now: Date, startsAt: Date): Date | null {
  const ttl = now.getTime() + WAITLIST_OFFER_TTL_HOURS * 60 * 60 * 1000
  const cutoff = startsAt.getTime() - WAITLIST_OFFER_CUTOFF_MINUTES * 60 * 1000
  const at = Math.min(ttl, cutoff)
  return at > now.getTime() ? new Date(at) : null
}

/** When a waitlisted patient can come (waitlist_entries.preferred_time_*), as the database returns it: "11:00:00", or null for any time. */
export interface WaitlistTimeWindow {
  preferred_time_from?: string | null
  preferred_time_to?: string | null
}

/** "11:00" or "11:00:00" as minutes since midnight; null when it is not a time. */
function clockMinutes(value: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec((value ?? '').trim())
  if (!m) return null
  const hours = Number(m[1])
  const minutes = Number(m[2])
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) return null
  return hours * 60 + minutes
}

/** "11:00:00" -> "11:00": how a stored time is shown and put back in a time input. */
export function waitlistTimeHHMM(value: string | null | undefined): string {
  const mins = clockMinutes(value)
  if (mins === null) return ''
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
}

/**
 * Whether a freed slot falls in the hours a waitlisted patient said they can
 * come, read on the clinic's clock (`timeZone`, clinics.timezone):
 *
 *   no window            any time -- what every entry was before there were hours.
 *   from = to ("11:00")  the slot STARTS at exactly that time.
 *   from < to            the whole visit fits: it starts at or after `from`
 *                        and is over by `to`. "De 11 a 13" is when they are
 *                        free, so 12:30-13:00 fits and 12:45-13:15 does not.
 *
 * Only one end set (which the database refuses) counts as no window.
 */
export function waitlistTimeFits(entry: WaitlistTimeWindow, slot: { startsAt: string | Date; endsAt: string | Date }, timeZone: string | null | undefined): boolean {
  const from = clockMinutes(entry.preferred_time_from)
  const to = clockMinutes(entry.preferred_time_to)
  if (from === null || to === null) return true
  const start = new Date(slot.startsAt)
  const { hour, minute } = wallClock(start, timeZone || DEFAULT_CLINIC_TIMEZONE)
  const startMinutes = hour * 60 + minute
  if (from === to) return startMinutes === from
  // The end as the start plus the visit's length, not the end's own clock
  // reading: a visit that runs past midnight then reads as past `to` rather
  // than as early morning.
  const endMinutes = startMinutes + Math.round((new Date(slot.endsAt).getTime() - start.getTime()) / 60000)
  return startMinutes >= from && endMinutes <= to
}

/**
 * Whether a waiting entry fits a freed slot: its preferences are either
 * "any" (null) or exactly this slot's type and practitioner, and the slot
 * falls in the hours it names, if it names any (waitlistTimeFits). Candidates
 * are taken oldest first -- first come, first served.
 */
export function waitlistEntryMatches(
  entry: { appointment_type_id: string | null; practitioner_id: string | null } & WaitlistTimeWindow,
  slot: { appointmentTypeId: string | null; practitionerId: string | null; startsAt: string | Date; endsAt: string | Date; timeZone?: string | null },
): boolean {
  return (
    (!entry.appointment_type_id || entry.appointment_type_id === slot.appointmentTypeId) &&
    (!entry.practitioner_id || entry.practitioner_id === slot.practitionerId) &&
    waitlistTimeFits(entry, slot, slot.timeZone)
  )
}

/** The three ways staff can say when someone can come. */
export type WaitlistTimeMode = 'any' | 'at' | 'between'

/** Which of the three an entry's stored window is, for editing it. */
export function waitlistTimeMode(entry: WaitlistTimeWindow): WaitlistTimeMode {
  const from = clockMinutes(entry.preferred_time_from)
  const to = clockMinutes(entry.preferred_time_to)
  if (from === null || to === null) return 'any'
  return from === to ? 'at' : 'between'
}

/**
 * The columns to write from the form's choice. An error key when the choice
 * is incomplete or backwards; "between" two equal times is the same as "at".
 */
export function waitlistTimeFromForm(
  mode: WaitlistTimeMode,
  from: string,
  to: string,
): { preferred_time_from: string | null; preferred_time_to: string | null } | { error: 'missing' | 'order' } {
  if (mode === 'any') return { preferred_time_from: null, preferred_time_to: null }
  const a = waitlistTimeHHMM(from)
  if (!a) return { error: 'missing' }
  if (mode === 'at') return { preferred_time_from: a, preferred_time_to: a }
  const b = waitlistTimeHHMM(to)
  if (!b) return { error: 'missing' }
  if (clockMinutes(a)! > clockMinutes(b)!) return { error: 'order' }
  return { preferred_time_from: a, preferred_time_to: b }
}

/**
 * The window in a few words for a list: "11:00–13:00", "at 11:00" / "a las
 * 11:00", or null for any time (the caller says "Any time" if it wants to).
 */
export function waitlistTimeLabel(entry: WaitlistTimeWindow, t: (en: string, es: string) => string): string | null {
  const mode = waitlistTimeMode(entry)
  if (mode === 'any') return null
  const from = waitlistTimeHHMM(entry.preferred_time_from)
  if (mode === 'at') return t(`at ${from}`, `a las ${from}`)
  return `${from}–${waitlistTimeHHMM(entry.preferred_time_to)}`
}

/**
 * The window the AI receptionist's add_to_waitlist asks for, from the hours
 * the patient gave: "a partir de las 11" is only `from` (11:00 to the end of
 * the day), "antes de la 1" only `to` (from the start of the day to 13:00),
 * "de 11 a 1" both, "solo a las 11" the same time twice. Nothing given: any
 * time. An error message, for the model, when a time is not HH:MM or the two
 * are the wrong way round.
 */
export function waitlistTimeFromReceptionist(
  from: unknown,
  to: unknown,
): { preferred_time_from: string | null; preferred_time_to: string | null } | { error: string } {
  const read = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
  const rawFrom = read(from)
  const rawTo = read(to)
  if (!rawFrom && !rawTo) return { preferred_time_from: null, preferred_time_to: null }
  const a = rawFrom ? waitlistTimeHHMM(rawFrom) : '00:00'
  const b = rawTo ? waitlistTimeHHMM(rawTo) : '23:59'
  if (!a || !b || a === '24:00' || b === '24:00') return { error: 'Give time_from and time_to as HH:MM on a 24-hour clock, e.g. "11:00" and "13:00".' }
  if (clockMinutes(a)! > clockMinutes(b)!) return { error: `time_from (${a}) is after time_to (${b}). Give the earliest time first.` }
  return { preferred_time_from: a, preferred_time_to: b }
}
