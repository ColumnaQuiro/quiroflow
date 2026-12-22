// What online booking reads to know when a practitioner is free: their week
// per location, their one-off days, the type's online windows, the clinic's
// minimum notice, and the busy and blocked times of a range. The public page
// (pages/book/[slug].vue) and the patient app (mobile/pages/book.vue) read
// the same six RPCs; the slots themselves are worked out in bookingSlots.ts.
//
// Every read but the busy and blocked times answers "nothing" when it fails:
// the page then offers what it offered before that setting existed, and the
// booking functions on the server still refuse a time outside it. Busy and
// blocked times say whether they failed, because a failed read is not a free
// day -- each page decides what to show.
//
// No `~` imports: the patient app auto-imports this directory too.
import type { DayHoursRow } from './businessHours'
import type { BookingBusyRange, OnlineBookingWindows } from './bookingSlots'

/** A practitioner's week at one location (get_practitioner_location_hours). */
export interface LocationHoursRow {
  team_member_id: string
  clinic_id: string
  business_hours: Record<string, [string, string][]> | null
}

/** A one-off day of a practitioner's (get_practitioner_day_hours). */
export type PractitionerDayHoursRow = DayHoursRow & { team_member_id: string }

/** A closure or time blocked off; no practitioner = the whole clinic. */
export interface BookingBlockedRange {
  starts_at: string
  ends_at: string
  practitioner_id: string | null
}

/**
 * The weeks per location of `teamMemberIds` -- only worth asking for those
 * who work at more than one. Nothing asked for, nothing read.
 */
export async function readPractitionerLocationHours(supabase: any, teamMemberIds: string[]): Promise<LocationHoursRow[]> {
  if (!teamMemberIds.length) return []
  const { data } = await supabase.rpc('get_practitioner_location_hours', { p_team_member_ids: teamMemberIds })
  return (data as LocationHoursRow[] | null) ?? []
}

/** The one-off days of `teamMemberIds` from `fromDay` to `toDay` (YYYY-MM-DD). */
export async function readPractitionerDayHours(supabase: any, teamMemberIds: string[], fromDay: string, toDay: string): Promise<PractitionerDayHoursRow[]> {
  if (!teamMemberIds.length) return []
  const { data } = await supabase.rpc('get_practitioner_day_hours', { p_team_member_ids: teamMemberIds, p_from: fromDay, p_to: toDay })
  return (data as PractitionerDayHoursRow[] | null) ?? []
}

/** Each type's online booking windows, by type id. */
export async function readTypeBookingWindows(supabase: any, typeIds: string[]): Promise<Record<string, OnlineBookingWindows>> {
  if (!typeIds.length) return {}
  const { data } = await supabase.rpc('get_appointment_type_booking_windows', { p_type_ids: typeIds })
  return Object.fromEntries(((data ?? []) as { appointment_type_id: string; online_booking_windows: unknown }[]).map((r) => [r.appointment_type_id, r.online_booking_windows as OnlineBookingWindows]))
}

/** The clinics each type is offered at (offeredAtClinic), by type id: only the types that are not offered at all of them. */
export async function readTypeClinics(supabase: any, typeIds: string[]): Promise<Record<string, string[]>> {
  if (!typeIds.length) return {}
  const { data } = await supabase.rpc('get_appointment_type_clinics', { p_type_ids: typeIds })
  return Object.fromEntries(((data ?? []) as { appointment_type_id: string; clinic_ids: string[] }[]).map((r) => [r.appointment_type_id, r.clinic_ids]))
}

/** Hours of notice an online booking needs. Every location is the same account, so any of them answers. */
export async function readOnlineBookingMinNotice(supabase: any, clinicId: string): Promise<number> {
  const { data } = await supabase.rpc('get_online_booking_min_notice', { p_clinic_id: clinicId })
  return typeof data === 'number' ? data : 0
}

/**
 * One practitioner's busy times in a range, for the type being booked: a
 * visit of it with a place left at its start (appointment_types.places_per_slot)
 * comes back `joinable`.
 */
export async function readBookingBusyTimes(
  supabase: any,
  range: { clinicId: string; teamMemberId: string; appointmentTypeId: string; from: string; to: string },
): Promise<{ rows: BookingBusyRange[]; failed: boolean }> {
  const { data, error } = await supabase.rpc('get_booking_busy_times_for_type', {
    p_clinic_id: range.clinicId,
    p_team_member_id: range.teamMemberId,
    p_from: range.from,
    p_to: range.to,
    p_appointment_type_id: range.appointmentTypeId,
  })
  return { rows: (data as BookingBusyRange[] | null) ?? [], failed: !!error }
}

/** A clinic's closures and blocked-off time in a range, everyone's. */
export async function readBookingBlockedTimes(supabase: any, clinicId: string, from: string, to: string): Promise<{ rows: BookingBlockedRange[]; failed: boolean }> {
  const { data, error } = await supabase.rpc('get_booking_blocked_times', { p_clinic_id: clinicId, p_from: from, p_to: to })
  return { rows: (data as BookingBlockedRange[] | null) ?? [], failed: !!error }
}

/** The blocks that count for `memberId`: theirs, and the whole clinic's. */
export function blockedRangesFor(blocked: BookingBlockedRange[], memberId: string): BookingBlockedRange[] {
  return blocked.filter((b) => b.practitioner_id === null || b.practitioner_id === memberId)
}
