// A visit on its way to another time on the calendar (pages/calendar.vue).

/** Picked up with «Mover…»: the next slot clicked is where it goes. */
export interface ReschedulingAppointment {
  id: string
  patientId: string
  patientName: string
  appointmentTypeName: string | null
  startsAt: string
  endsAt: string
  status: string
  // Whose hours the slot about to be picked has to be checked against. The
  // drag path reads it off the appointment row it is moving; this path has
  // navigated away from that row, so it is carried.
  practitionerId: string | null
  /** Where it is now, to tell a move to another clinic's column. */
  clinicId: string | null
  /** Kept when the column picked is not a room («Sala abierta»). */
  roomId: string | null
  onDuty: boolean
}

/** Put down somewhere, by drag or by click, and waiting for the confirm dialog. */
export interface PendingReschedule {
  appointmentId: string
  patientId: string
  patientName: string
  appointmentTypeName: string | null
  origStartsAt: string
  /** Its status when the move began: a visit cancelled or done since is not moved. */
  origStatus: string
  newStartsAt: string
  newEndsAt: string
  newRoomId: string | null
  /** Set when the visit moves to another clinic's column («Todas las clínicas»). */
  newClinicId?: string | null
  /** Set when it moves to another practitioner's column («Sala abierta»). */
  newPractitionerId?: string
  revert: () => void
}
