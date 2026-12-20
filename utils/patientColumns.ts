// The patient list's optional columns (components/patients/ColumnsMenu.vue).
// The patient's own column is always shown and is not one of these.
export type PatientColumn = 'dob' | 'contact' | 'status' | 'lastVisit' | 'nextVisit' | 'carePlan' | 'tags' | 'balance'

export const PATIENT_COLUMN_ORDER: readonly PatientColumn[] = ['dob', 'contact', 'status', 'lastVisit', 'nextVisit', 'carePlan', 'tags', 'balance']

/** What a new browser shows (canvas «Lista de pacientes», B, 20 Dec 2026). */
export const DEFAULT_PATIENT_COLUMNS: readonly PatientColumn[] = ['contact', 'lastVisit', 'nextVisit', 'balance']

/** A stored choice, read back: unknown keys dropped, the table's order kept. */
export function parsePatientColumns(raw: string | null): PatientColumn[] {
  if (!raw) return [...DEFAULT_PATIENT_COLUMNS]
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_PATIENT_COLUMNS]
    return PATIENT_COLUMN_ORDER.filter((k) => parsed.includes(k))
  } catch {
    return [...DEFAULT_PATIENT_COLUMNS]
  }
}
