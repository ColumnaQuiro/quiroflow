// The hours a clinic keeps for online booking, as the calendar shows them.
//
// An appointment type can be limited to set times online
// (appointment_types.online_booking_windows: "first visits only Tuesday and
// Thursday 18:00-19:30"). The booking page offers that type only inside those
// windows, but the calendar showed nothing of them, so the front desk could
// not tell at a glance which hours were being kept for which kind of visit --
// and filled them by hand with something else.
//
// The calendar tints each window in its type's colour. A window counts only
// where a practitioner on screen actually works, because that is the only
// part the booking page offers (bookingWindowsFor in bookingSlots.ts): a
// window set for 18:00-20:00 on a day the practitioner leaves at 19:00 is
// tinted to 19:00.
//
// Pure, with no `~` imports: the app auto-imports this directory too.
import { intersectWindows, typeWindowsOn, type OnlineBookingWindows } from './bookingSlots'
import { mergeWindows } from './businessHours'

/** What the calendar needs of an appointment type to tint its online windows. */
export interface BookingWindowType {
  id: string
  name: string
  color: string
  archived_at?: string | null
  online_booking_enabled?: boolean | null
  online_booking_windows?: OnlineBookingWindows | null
  /** Who may be booked for it; empty or missing means anyone. */
  practitioner_ids?: string[] | null
}

/**
 * A practitioner on screen and the hours they work that day: null when
 * nothing says when they are off (no hours of theirs or the clinic's), which
 * leaves the type's windows as they are.
 */
export interface PractitionerDay {
  id: string
  working: [string, string][] | null
  /**
   * The weekday whose windows they keep that day, when it is a one-off day
   * opened "like a Thursday" (likeWeekdayOn); missing for the day's own.
   */
  typeDay?: string | null
}

/** One tinted stretch of a day, and every type kept for all of it. */
export interface BookingWindowBand {
  from: string
  to: string
  /** The types kept for this whole stretch, in the order they were given. */
  types: { id: string; name: string; color: string }[]
}

/**
 * The online-booking windows of one weekday ('mon'...'sun') for the
 * practitioners on screen: one practitioner on their own tab, everyone
 * assigned to the clinic on the whole-clinic tab.
 *
 * Only types switched on for online booking, not archived and limited to set
 * times are tinted: a type bookable whenever the practitioner is free has no
 * window to show.
 *
 * The bands never overlap. Two types kept for exactly the same window share
 * one band, and two whose windows only partly overlap -- first visits
 * 12:00-12:30, free assessments 12:00-13:00 -- are cut where either starts or
 * ends: 12:00-12:30 for both, 12:30-13:00 for the assessment alone. Drawn as
 * they were, two bands began at 12:00 and printed both names in the same
 * place, one over the other, which read as a smudge (Vera, 4 Dec 2026).
 */
export function onlineBookingBands(types: BookingWindowType[], dayKey: string, practitioners: PractitionerDay[]): BookingWindowBand[] {
  const kept: { from: string; to: string; type: BookingWindowBand['types'][number] }[] = []
  for (const type of types) {
    if (type.archived_at || !type.online_booking_enabled || !type.online_booking_windows) continue
    const allowed = type.practitioner_ids && type.practitioner_ids.length > 0 ? new Set(type.practitioner_ids) : null
    const windows: [string, string][] = []
    for (const p of practitioners) {
      if (allowed && !allowed.has(p.id)) continue
      const own = typeWindowsOn(type.online_booking_windows, p.typeDay ?? dayKey, p.id) ?? []
      windows.push(...(p.working === null ? own : intersectWindows(own, p.working)))
    }
    for (const [from, to] of mergeWindows(windows)) kept.push({ from, to, type: { id: type.id, name: type.name, color: type.color } })
  }
  // 'HH:MM' strings sort as times. Every start and end cuts the day; each
  // stretch between two cuts carries the types whose window covers it, in
  // the order the types were given.
  const cuts = [...new Set(kept.flatMap((k) => [k.from, k.to]))].sort()
  const bands: BookingWindowBand[] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const from = cuts[i]
    const to = cuts[i + 1]
    const here = kept.filter((k) => k.from <= from && k.to >= to).map((k) => k.type)
    if (!here.length) continue
    const last = bands[bands.length - 1]
    if (last && last.to === from && last.types.length === here.length && last.types.every((x, j) => x.id === here[j].id)) last.to = to
    else bands.push({ from, to, types: here })
  }
  return bands
}

/** 'HH:MM' as minutes since midnight. */
export function hhmmMinutes(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + (m || 0)
}
