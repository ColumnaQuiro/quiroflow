import { practitionerHoursAt, practitionerWindowsForDay, withDayHours, type BusinessHours, type DayHoursRow } from '~/utils/businessHours'
import { clinicDateOf, nextDate, wallClockToUtc } from '~/utils/clinicClock'
import { isRoomBlock, readClinicRoomsClosed } from '~/server/utils/clinicClosures'
import { readOpenRoomNeeds, readOpenRoomSlots } from '~/server/utils/openRoomSlots'
import { ApiError, badRequest } from '~/server/utils/publicApi'
import { assertBelongsToAccount } from '~/server/utils/publicApiHandlers'
import { assertTypeOfferedAt } from '~/server/utils/publicApiAppointments'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'

// Free slots for booking, for GET /api/public/v1/availability and the clinic
// MCP server's find_free_slots (server/utils/clinicMcp.ts): one reading of
// the diary, so an assistant is never offered a time the API would refuse.
// The rules are described where the API endpoint is declared.
//
// `supabase` is a service-role client and every read is scoped to accountId
// by hand: busy time has to include appointments the caller may not be
// allowed to see (a practitioner whose role shows only their own), or
// somebody else's patient would read as a free slot. Only times come back.

const MAX_RANGE_DAYS = 62
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

interface BusyInterval {
  start: number
  end: number
}

export interface AvailabilityQuery {
  clinicId: string
  appointmentTypeId: string
  practitionerId?: string
  /** YYYY-MM-DD, in the clinic's own calendar. */
  from: string
  to: string
}

export async function computeAvailability(supabase: SupabaseClient<Database>, accountId: string, query: AvailabilityQuery) {
  const { clinicId, appointmentTypeId, from, to } = query
  const practitionerFilter = query.practitionerId
  if (to < from) throw badRequest('"to" must be on or after "from".', 'to')
  const dayCount = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1
  if (dayCount > MAX_RANGE_DAYS) {
    throw badRequest(`Range is ${dayCount} days; the maximum is ${MAX_RANGE_DAYS}. Request a shorter window.`, 'to')
  }

  const clinic = await assertBelongsToAccount(supabase, 'clinics', clinicId, accountId, 'clinic_id')
  // Not an archived type: availability is asked for in order to book, and an
  // archived type is not offered for booking anywhere else either.
  const appointmentType = await assertBelongsToAccount(supabase, 'appointment_types', appointmentTypeId, accountId, 'appointment_type_id', { archived_at: null })
  // Not offered there (appointment_types.clinic_ids): said, not an empty list.
  assertTypeOfferedAt(appointmentType, clinicId)
  const timezone = (clinic.timezone as string) || 'Europe/Madrid'

  // Practitioners considered: those who work at THIS clinic (Settings ->
  // Team -> Clinics), as the booking page offers them. Every practitioner in
  // the account used to be listed, so a clinic's availability offered people
  // who are never there -- and POST /appointments booked them.
  //
  // Unlike the public booking page this does not require
  // online_booking_enabled: an authenticated integration acts for the clinic,
  // so it can see practitioners the clinic doesn't publish to patients.
  // online_booking_enabled is returned per practitioner so a caller building
  // a patient-facing widget can filter on it.
  let practitionerQuery = supabase
    .from('team_members')
    .select('id, full_name, business_hours, online_booking_enabled, team_member_clinics!inner(clinic_id)')
    .eq('account_id', accountId)
    .eq('is_practitioner', true)
    .is('deleted_at', null)
    .eq('team_member_clinics.clinic_id', clinicId)
  if (practitionerFilter) practitionerQuery = practitionerQuery.eq('id', practitionerFilter)
  // A type only some practitioners do (appointment_types.practitioner_ids)
  // has times only with them, as on the booking page and with the AI
  // receptionist.
  const onlyThese = ((appointmentType as { practitioner_ids?: string[] | null }).practitioner_ids ?? []).filter(Boolean)
  if (onlyThese.length) practitionerQuery = practitionerQuery.in('id', onlyThese)

  const { data: practitioners, error: practitionerError } = await practitionerQuery
  if (practitionerError) throw new ApiError('server_error', practitionerError.message)
  if (practitionerFilter && !practitioners?.length) {
    throw badRequest(
      onlyThese.length && !onlyThese.includes(practitionerFilter)
        ? `Practitioner "${practitionerFilter}" does not do this appointment type.`
        : `No active practitioner with id "${practitionerFilter}" works at this clinic.`,
      'practitioner_id',
    )
  }

  // The week each of them works at each location, for those who have one per
  // location: somebody here two evenings a week is offered those evenings,
  // not the whole week they work elsewhere (practitionerHoursAt).
  const { data: locationRows } = (practitioners ?? []).length
    ? await supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours').in('team_member_id', (practitioners ?? []).map((p) => p.id))
    : { data: [] }
  const locationHours = (locationRows ?? []) as unknown as { team_member_id: string; clinic_id: string; business_hours: BusinessHours | null }[]

  // Their one-off days in the range (shift_days): that date's hours instead
  // of the week's, as online booking's check (assert_booking_slot_open) reads
  // them.
  const { data: dayRows } = (practitioners ?? []).length
    ? await supabase.from('shift_days').select('team_member_id, day, ranges, like_weekday').in('team_member_id', (practitioners ?? []).map((p) => p.id)).gte('day', from).lte('day', to)
    : { data: [] }
  const dayHours = (dayRows ?? []) as unknown as (DayHoursRow & { team_member_id: string })[]

  const rangeStart = new Date(`${from}T00:00:00Z`)
  // Wide enough to cover the whole last day in any timezone, so a slot late
  // on the final day isn't missed because the window closed at 00:00 UTC.
  const rangeEnd = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86400000)

  const [{ data: appointments }, { data: blocks }, { data: overrides }] = await Promise.all([
    // Every clinic's appointments, not only this one's: a practitioner who
    // works at two is busy here while they are seeing somebody at the other.
    // POST /appointments checks clashes across clinics, so a slot offered
    // here on this clinic's diary alone was refused when booked.
    supabase
      .from('appointments')
      .select('practitioner_id, starts_at, ends_at')
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .neq('status', 'cancelled')
      .lt('starts_at', rangeEnd.toISOString())
      .gt('ends_at', rangeStart.toISOString()),
    // This clinic's blocks, and every practitioner's own blocks at any
    // clinic: a morning blocked off for them at the other one is a morning
    // they are not here either. Another clinic's closure is its own.
    supabase
      .from('availability_blocks')
      .select('practitioner_id, room_id, starts_at, ends_at')
      .eq('account_id', accountId)
      .or(`clinic_id.eq.${clinicId},practitioner_id.not.is.null`)
      .lt('starts_at', rangeEnd.toISOString())
      .gt('ends_at', rangeStart.toISOString()),
    supabase
      .from('appointment_type_overrides')
      .select('team_member_id, duration_minutes')
      .eq('account_id', accountId)
      .eq('appointment_type_id', appointmentTypeId),
  ])

  const busyByPractitioner = new Map<string, BusyInterval[]>()
  for (const row of appointments ?? []) {
    if (!row.practitioner_id) continue
    push(busyByPractitioner, row.practitioner_id, row)
  }
  // Needed on duty by people already booked with whoever is there («Sala
  // abierta»), at whichever clinic: not free for a visit of their own.
  for (const row of await readOpenRoomNeeds(supabase, (practitioners ?? []).map((p) => p.id), rangeStart.toISOString(), rangeEnd.toISOString())) push(busyByPractitioner, row.practitionerId, row)
  // A block with no practitioner_id and no room closes the clinic for everyone
  // (a bank holiday, say), so it applies to every practitioner rather than
  // none. A room's own takes that room away, and closes the clinic only while
  // every room is blocked.
  const clinicWideBlocks: BusyInterval[] = []
  if ((blocks ?? []).some(isRoomBlock)) {
    for (const row of await readClinicRoomsClosed(supabase, clinicId, rangeStart.toISOString(), rangeEnd.toISOString())) {
      clinicWideBlocks.push({ start: Date.parse(row.starts_at), end: Date.parse(row.ends_at) })
    }
  }
  for (const row of blocks ?? []) {
    if (row.practitioner_id) push(busyByPractitioner, row.practitioner_id, row)
    else if (!isRoomBlock(row)) clinicWideBlocks.push({ start: Date.parse(row.starts_at), end: Date.parse(row.ends_at) })
  }

  const overrideDuration = new Map<string, number>()
  for (const row of overrides ?? []) {
    if (row.duration_minutes) overrideDuration.set(row.team_member_id, row.duration_minutes)
  }

  const clinicHours = clinic.business_hours as BusinessHours | null
  const now = Date.now()
  const days: { date: string; slots: { starts_at: string; ends_at: string; practitioner_id: string | null }[] }[] = []

  // «Sala abierta»: a type seen by whoever is on duty has places at the
  // clinic, not in anybody's diary, so its slots name nobody -- unless one
  // practitioner was asked about. Its online windows are not applied, as
  // below: an integration books for the clinic.
  const onDuty = Boolean(clinic.open_room && appointmentType.on_duty && appointmentType.class_capacity == null)
  const dutySlots = onDuty
    ? await readOpenRoomSlots(supabase, {
        clinicId,
        appointmentTypeId,
        from: new Date(Math.max(now, wallClockToUtc(from, '00:00', timezone))).toISOString(),
        to: new Date(wallClockToUtc(nextDate(to), '00:00', timezone)).toISOString(),
        teamMemberId: practitionerFilter,
        online: false,
      })
    : []

  for (let offset = 0; offset < dayCount; offset++) {
    const dayMs = Date.parse(`${from}T00:00:00Z`) + offset * 86400000
    const date = new Date(dayMs).toISOString().slice(0, 10)
    // Weekday of the calendar date itself -- computed in UTC on a UTC
    // midnight, so it's the plain "what day is 2026-03-14" answer and not
    // subject to the server's own offset.
    const dayKey = DAY_KEYS[new Date(dayMs).getUTCDay()]
    const clinicWindows = clinicHours?.[dayKey] ?? []

    const slots: { starts_at: string; ends_at: string; practitioner_id: string | null }[] = dutySlots
      .filter((slot) => clinicDateOf(new Date(slot.starts_at), timezone) === date)
      .map((slot) => ({ starts_at: new Date(slot.starts_at).toISOString(), ends_at: new Date(slot.ends_at).toISOString(), practitioner_id: practitionerFilter ?? null }))

    for (const practitioner of onDuty ? [] : (practitioners ?? [])) {
      const duration = overrideDuration.get(practitioner.id) ?? (appointmentType.duration_minutes as number)
      const hoursHere = withDayHours(
        practitionerHoursAt(clinicId, clinicHours, practitioner.business_hours as BusinessHours | null, locationHours.filter((l) => l.team_member_id === practitioner.id)),
        dayHours.filter((d) => d.team_member_id === practitioner.id),
      )
      const windows = practitionerWindowsForDay(clinicWindows, hoursHere, dayKey, date)
      const busy = [...(busyByPractitioner.get(practitioner.id) ?? []), ...clinicWideBlocks]

      for (const [openAt, closeAt] of windows) {
        const windowStart = wallClockToUtc(date, openAt, timezone)
        const windowEnd = wallClockToUtc(date, closeAt, timezone)

        for (let cursor = windowStart; cursor + duration * 60000 <= windowEnd; cursor += duration * 60000) {
          const slotEnd = cursor + duration * 60000
          if (cursor <= now) continue
          if (busy.some((b) => b.start < slotEnd && b.end > cursor)) continue
          slots.push({
            starts_at: new Date(cursor).toISOString(),
            ends_at: new Date(slotEnd).toISOString(),
            practitioner_id: practitioner.id,
          })
        }
      }
    }

    slots.sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    days.push({ date, slots })
  }

  return {
    data: {
      clinic_id: clinicId,
      timezone,
      appointment_type_id: appointmentTypeId,
      practitioners: (practitioners ?? []).map((p) => ({
        id: p.id,
        full_name: p.full_name,
        online_booking_enabled: p.online_booking_enabled,
      })),
      days,
    },
  }
}

function push(map: Map<string, BusyInterval[]>, key: string, row: { starts_at: string; ends_at: string }) {
  const list = map.get(key) ?? []
  list.push({ start: Date.parse(row.starts_at), end: Date.parse(row.ends_at) })
  map.set(key, list)
}
