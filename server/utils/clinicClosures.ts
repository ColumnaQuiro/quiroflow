// When a clinic has nowhere to see anybody because every one of its rooms is
// blocked at once, worked out by the database (clinic_rooms_closed), the same
// reading that refuses the visit when it is written.
//
// A block with a room and no practitioner takes that room away and nothing
// else; only one with neither closes the clinic. So whoever lists free times
// leaves single rooms' blocks out and adds these instead.
//
// `service` is the service-role client: the function is granted to nobody else.
export async function readClinicRoomsClosed(service: unknown, clinicId: string, from: string, to: string): Promise<{ starts_at: string; ends_at: string }[]> {
  const { data, error } = await (service as any).rpc('clinic_rooms_closed', { p_clinic_id: clinicId, p_from: from, p_to: to })
  // Not "none": a failed read would offer times with no room to be seen in.
  if (error) throw new Error(`clinic_rooms_closed could not be read: ${error.message}`)
  return (data ?? []) as { starts_at: string; ends_at: string }[]
}

/** A room's own block: out of use, whoever would be in it. */
export function isRoomBlock(b: { practitioner_id: string | null; room_id: string | null }): boolean {
  return b.practitioner_id === null && b.room_id !== null
}
