// Whether a patient is active or inactive: `patients.status`, set by hand.
//
// From 7 Dec 2026 the list computed it instead -- a booked visit ahead or a
// completed one in the last 60 days -- and called `status = 'inactive'`
// "Archived". On 20 Dec 2026 the owner asked for the front desk to decide it
// (canvas WDjRuWbN…): two states, and Inactive is what used to be Archived.
// So "Archive" is "Mark as inactive" everywhere and nothing reads the diary
// to decide it. patients_matching still understands the old `activity` key
// (20261207090000); the app no longer sends it.

export type PatientStatus = 'active' | 'inactive'

export function patientStatusOf(status: string | null | undefined): PatientStatus {
  return status === 'inactive' ? 'inactive' : 'active'
}

/** The word for a status, in the patient's grammatical gender in Spanish. */
export function patientStatusLabel(
  status: string | null | undefined,
  gender: string | null | undefined,
  t: (en: string, es: string) => string,
): string {
  const female = gender === 'female'
  if (patientStatusOf(status) === 'active') return female ? t('Active', 'Activa') : t('Active', 'Activo')
  return female ? t('Inactive', 'Inactiva') : t('Inactive', 'Inactivo')
}
