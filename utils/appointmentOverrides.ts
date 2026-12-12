export interface AppointmentTypeOverride {
  appointment_type_id: string
  team_member_id: string
  duration_minutes: number | null
  price_cents: number | null
  /** Patients they take at one start for the type; null or absent for the type's own places_per_slot. */
  places_per_slot?: number | null
}

export function effectiveDuration(
  typeDuration: number,
  appointmentTypeId: string,
  teamMemberId: string | null | undefined,
  overrides: AppointmentTypeOverride[],
): number {
  // Ternary, not `teamMemberId && ...` -- when teamMemberId is '' (unassigned),
  // `&&` short-circuits to '' itself rather than false/undefined, and `?? typeDuration`
  // below doesn't treat '' as missing, so the empty string used to leak straight
  // through as the "effective" value instead of falling back to the type default.
  const o = teamMemberId ? overrides.find((x) => x.appointment_type_id === appointmentTypeId && x.team_member_id === teamMemberId) : undefined
  return o?.duration_minutes ?? typeDuration
}

export function effectivePriceCents(
  typeDefaultPriceCents: number,
  appointmentTypeId: string,
  teamMemberId: string | null | undefined,
  overrides: AppointmentTypeOverride[],
): number {
  const o = teamMemberId ? overrides.find((x) => x.appointment_type_id === appointmentTypeId && x.team_member_id === teamMemberId) : undefined
  return o?.price_cents ?? typeDefaultPriceCents
}

/**
 * How many of a type one practitioner takes at one start: their own
 * (appointment_type_overrides.places_per_slot) or the type's, as
 * appointment_slot_taken reads it (20261212101500_places_per_slot_per_practitioner.sql).
 * Anything below 1 counts as 1.
 */
export function effectivePlacesPerSlot(
  typePlaces: number | null | undefined,
  appointmentTypeId: string,
  teamMemberId: string | null | undefined,
  overrides: AppointmentTypeOverride[],
): number {
  const o = teamMemberId ? overrides.find((x) => x.appointment_type_id === appointmentTypeId && x.team_member_id === teamMemberId) : undefined
  return Math.max(1, Math.floor(Number(o?.places_per_slot ?? typePlaces ?? 1) || 1))
}
