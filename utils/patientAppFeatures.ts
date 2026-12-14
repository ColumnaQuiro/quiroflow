// What a clinic can show or hide in the patient app: Settings › App de
// pacientes › Visibilidad (canvas «Ajustes 7», 12 Dec 2026), stored in
// accounts.patient_app_features (20261212160000_patient_app_settings.sql).
//
// A key that is missing means ON -- what every clinic had before these
// switches existed -- so only `false` hides anything. Read on the phone through
// get_patient_app_extras (composables/usePatientAppExtras.ts).
//
// These are what the app SHOWS, not what a patient may do: the data behind
// each part is still guarded by RLS, which does not read them. Booking,
// cancelling and moving a visit are refused by the database when off, and
// keep their own columns (patient_app_booking_enabled and the rest).
//
// No imports: loaded by the mobile build too.

export const PATIENT_APP_FEATURE_KEYS = [
  // Citas
  'past_cancelled',
  'check_in',
  // Not a switch of its own on this screen: false only when the clinic has
  // switched "Pain on arrival" off under Settings › Clinic type, which
  // get_patient_app_extras folds in (20261214081530_clinic_type_modules.sql).
  'pain',
  // Su ficha y pagos
  'bonos',
  'wallet',
  // Cuidarme
  'care',
  'exercises',
  'exercise_reminder',
  'own_habits',
  'clinic_tips',
  'streak',
  // Su progreso
  'care_plan',
  'posture',
  // Documentos
  'documents',
  // Familia
  'family',
  // Contacto
  'messages',
] as const

export type PatientAppFeature = (typeof PATIENT_APP_FEATURE_KEYS)[number]
export type PatientAppFeatures = Record<PatientAppFeature, boolean>

/** Every part on: what an account with nothing stored gets. */
export function allPatientAppFeatures(): PatientAppFeatures {
  return Object.fromEntries(PATIENT_APP_FEATURE_KEYS.map((k) => [k, true])) as PatientAppFeatures
}

/** The stored map read as switches: anything but an explicit false is on. */
export function readPatientAppFeatures(raw: unknown): PatientAppFeatures {
  const stored = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out = allPatientAppFeatures()
  for (const k of PATIENT_APP_FEATURE_KEYS) out[k] = stored[k] !== false
  // Cuidarme off hides the tab and everything inside it.
  if (!out.care) {
    out.exercises = false
    out.exercise_reminder = false
    out.own_habits = false
    out.clinic_tips = false
    out.streak = false
  }
  return out
}
