// What a calendar needs before it can draw a week, read in one request
// (calendar_reference): the appointment types, the practitioners, their
// per-practitioner prices and durations, every location's links with its
// week, the clinic's rooms, and the one-off days around today. The web
// calendar (pages/calendar.vue) and the app's (mobile/pages/calendar/index.vue)
// read it the same way; each keeps what it does with it.
//
// It is one function, not six reads, so it either answers whole or throws:
// the calendars show their own "could not load" rather than a team with no
// hours. The clinic's own hours are not in it -- the web has them in its store
// and the app reads them beside it.
//
// No `~` imports: the patient app auto-imports this directory too.
import type { AppointmentTypeOverride } from './appointmentOverrides'
import type { BusinessHours, DayHoursRow } from './businessHours'
import type { OnlineBookingWindows } from './bookingSlots'

export interface CalendarReferenceType {
  id: string
  name: string
  duration_minutes: number
  color: string
  default_price_cents: number
  sort_order: number | null
  archived_at: string | null
  class_capacity?: number | null
  online_booking_enabled?: boolean | null
  online_booking_windows?: OnlineBookingWindows | null
  practitioner_ids?: string[] | null
  places_per_slot?: number | null
  /** Seen by whoever is on duty, at the locations in open_room_clinic_ids. */
  on_duty?: boolean | null
  on_duty_choice?: boolean | null
}

/** A practitioner who is not deleted, ordered by name. */
export interface CalendarReferenceMember {
  id: string
  full_name: string
  color: string
  business_hours: BusinessHours | null
}

/** Every location's links, not only this clinic's: a week somebody works at their other location takes that time out of this one. */
export interface CalendarReferenceLink {
  team_member_id: string
  clinic_id: string
  business_hours?: BusinessHours | null
}

export interface CalendarReferenceRoom { id: string; name: string }

/** A one-off day (shift_days), from 120 days back to 400 ahead. */
export type CalendarReferenceDay = DayHoursRow & { team_member_id: string }

export interface CalendarReference {
  appointment_types: CalendarReferenceType[]
  team_members: CalendarReferenceMember[]
  overrides: AppointmentTypeOverride[]
  team_member_clinics: CalendarReferenceLink[]
  rooms: CalendarReferenceRoom[]
  day_hours: CalendarReferenceDay[]
  /** The locations with Sala abierta switched on (utils/openRoom.ts). */
  open_room_clinic_ids: string[]
}

/** The reference data of `clinicId` (rooms are that clinic's; the rest is the account's). Throws when the read fails. */
export async function readCalendarReference(supabase: any, clinicId: string | null): Promise<CalendarReference> {
  const { data, error } = await supabase.rpc('calendar_reference', { p_clinic_id: clinicId })
  if (error) throw error
  const ref = (data ?? {}) as Partial<CalendarReference>
  return {
    appointment_types: ref.appointment_types ?? [],
    team_members: ref.team_members ?? [],
    overrides: ref.overrides ?? [],
    team_member_clinics: ref.team_member_clinics ?? [],
    rooms: ref.rooms ?? [],
    day_hours: ref.day_hours ?? [],
    open_room_clinic_ids: ref.open_room_clinic_ids ?? [],
  }
}
