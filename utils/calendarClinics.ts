// «Todas las clínicas» in the calendar (canvas NNCbALrp…, option A, chosen
// 11 Dec 2026): the day view with one group of columns per clinic.
//
// Who is offered it: an account with more than one clinic, and a person who
// can reach more than one of them. An owner reaches every clinic. Anyone else
// reaches the clinics they are assigned to (team_member_clinics), and someone
// assigned to none works across all of them -- what the account page and the
// rest of the calendar already assume. A one-clinic account sees no menu at
// all, which was the owner's condition.

export interface CalendarClinicMember {
  team_member_id: string
  clinic_id: string
}

/** The clinics this person can put on the calendar, in the order given. */
export function reachableClinics<C extends { id: string }>(
  clinics: C[],
  me: { id: string; is_owner?: boolean | null } | null | undefined,
  memberships: CalendarClinicMember[],
): C[] {
  if (!me) return []
  if (me.is_owner) return clinics
  const mine = new Set(memberships.filter((m) => m.team_member_id === me.id).map((m) => m.clinic_id))
  if (mine.size === 0) return clinics
  return clinics.filter((c) => mine.has(c.id))
}

/** Whether the calendar's «Clínica» menu is shown at all. */
export function showsClinicMenu(accountClinics: number, reachable: number): boolean {
  return accountClinics > 1 && reachable > 1
}

// A day column is a room, or the «Sin asignar» column of visits with none.
// Room ids are unique across clinics; «Sin asignar» is not, so with several
// clinics on screen each has its own, named after the clinic.
export const NO_ROOM = '__none'
const NO_ROOM_PREFIX = `${NO_ROOM}:`

export function noRoomColumn(clinicId: string | null | undefined, grouped: boolean): string {
  return grouped && clinicId ? `${NO_ROOM_PREFIX}${clinicId}` : NO_ROOM
}
export function isNoRoomColumn(columnId: string): boolean {
  return columnId === NO_ROOM || columnId.startsWith(NO_ROOM_PREFIX)
}
/** The room a column stands for; null for «Sin asignar», and for the columns
 *  that are not rooms at all («De turno», a practitioner's: utils/openRoom). */
export function roomOfColumn(columnId: string): string | null {
  return columnId.startsWith('__') ? null : columnId
}
/** The column a visit with this room, at this clinic, is drawn in. */
export function columnOf(roomId: string | null | undefined, clinicId: string | null | undefined, grouped: boolean): string {
  return roomId || noRoomColumn(clinicId, grouped)
}
/** The clinic of a «Sin asignar» column of a grouped day; null otherwise. */
export function clinicOfNoRoomColumn(columnId: string): string | null {
  return columnId.startsWith(NO_ROOM_PREFIX) ? columnId.slice(NO_ROOM_PREFIX.length) : null
}
