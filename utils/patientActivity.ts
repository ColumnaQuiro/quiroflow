// Whether a patient is still coming, read from the diary rather than marked
// by anyone.
//
// `patients.status` only says archived or not, and almost nobody gets
// archived: on 7 Dec 2026 the six largest clinics had between 5 % and 27 % of
// their non-archived patients with a booking or a visit in the last 60 days.
// "Active" in the list therefore told the front desk nothing.
//
// Active = a booked visit ahead, or a completed visit in the last
// ACTIVE_PATIENT_DAYS days. Everyone else who is not archived is inactive,
// including people who never came. The list's `activity` filter asks
// patients_matching the same question
// (20261207090000_patients_matching_activity.sql); change the two together.

export const ACTIVE_PATIENT_DAYS = 60

export type PatientActivity = 'active' | 'inactive' | 'archived'

export function patientActivity(input: {
  status: string | null | undefined
  lastVisitAt: string | null | undefined
  nextVisitAt: string | null | undefined
  now?: Date
}): PatientActivity {
  if (input.status === 'inactive') return 'archived'
  const now = input.now ?? new Date()
  if (input.nextVisitAt && new Date(input.nextVisitAt).getTime() > now.getTime()) return 'active'
  if (input.lastVisitAt && now.getTime() - new Date(input.lastVisitAt).getTime() <= ACTIVE_PATIENT_DAYS * 86400000) return 'active'
  return 'inactive'
}

/** The word for a status, in the patient's grammatical gender in Spanish. */
export function patientActivityLabel(
  activity: PatientActivity,
  gender: string | null | undefined,
  t: (en: string, es: string) => string,
): string {
  const female = gender === 'female'
  if (activity === 'active') return female ? t('Active', 'Activa') : t('Active', 'Activo')
  if (activity === 'inactive') return female ? t('Inactive', 'Inactiva') : t('Inactive', 'Inactivo')
  return female ? t('Archived', 'Archivada') : t('Archived', 'Archivado')
}
