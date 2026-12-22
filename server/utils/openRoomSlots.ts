import { readEveryPage } from '~/utils/bookingAvailability'

// The free starts of a type seen by whoever is on duty («Sala abierta»), for
// the server: the AI receptionist, the public API and the clinic's MCP. The
// counting is the database's (open_room_slots), the same one that refuses a
// full start when the visit is written.
//
// `service` is the service-role client: the function is not granted to anyone
// else, and says how many places there are.
export async function readOpenRoomSlots(
  service: unknown,
  range: {
    clinicId: string
    appointmentTypeId: string
    from: string
    to: string
    /** Only starts this person has a place at. */
    teamMemberId?: string | null
    /** Kept to the type's online booking windows. */
    online: boolean
  },
): Promise<{ starts_at: string; ends_at: string }[]> {
  const rows = await readEveryPage((from, to) =>
    (service as any)
      .rpc('open_room_slots', {
        p_clinic_id: range.clinicId,
        p_appointment_type_id: range.appointmentTypeId,
        p_from: range.from,
        p_to: range.to,
        p_online: range.online,
        ...(range.teamMemberId ? { p_team_member_id: range.teamMemberId } : {}),
      })
      .order('starts_at')
      .range(from, to),
  )
  if (rows.failed) throw new Error('open_room_slots could not be read')
  return (rows.rows as { starts_at: string; ends_at: string; free: boolean }[]).filter((r) => r.free)
}

/**
 * When each of these practitioners is needed on duty by people already booked
 * with whoever is there: busy, for a visit with them by name, as the booking
 * itself judges it (appointment_slot_taken). Empty for whoever works at no
 * location with «Sala abierta».
 */
export async function readOpenRoomNeeds(service: unknown, teamMemberIds: string[], from: string, to: string): Promise<{ practitionerId: string; starts_at: string; ends_at: string }[]> {
  const perPerson = await Promise.all(
    teamMemberIds.map(async (id) => {
      const { rows, failed } = await readEveryPage((a, b) =>
        (service as any).rpc('open_room_needs', { p_team_member_id: id, p_from: from, p_to: to }).order('starts_at').order('ends_at').range(a, b),
      )
      if (failed) throw new Error('open_room_needs could not be read')
      return (rows as { starts_at: string; ends_at: string }[]).map((r) => ({ practitionerId: id, starts_at: r.starts_at, ends_at: r.ends_at }))
    }),
  )
  return perPerson.flat()
}
