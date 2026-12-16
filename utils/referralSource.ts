// Whether a referral source means "someone sent them", so the patient record
// asks which patient did.
//
// Every account has ONE fixed option for it, flagged is_patient_referral
// (20261216090332_patient_referral_source.sql): it can be renamed but not
// switched off or deleted, and choosing it is what asks "which patient". The
// flag is the answer wherever the account's options are loaded
// (isPatientReferral). The names below are the fallback for a value read
// without them, and what the migration matched when it picked each account's
// existing option to flag -- the two lists must stay the same.
//
// Sources are per-account free text, and patients.referral_source holds the
// NAME. The record used to ask for an exact "Patient" only, then for this
// list, and clinics kept naming theirs "Otro paciente" or "referido por un
// paciente de la consulta" and never got the question.
const REFERRAL_SOURCE_NAMES = new Set([
  'patient',
  'paciente',
  'referral',
  'referred',
  'referido',
  'referida',
  'referido por paciente',
  'recommendation',
  'recomendacion',
  'recomendacion de paciente',
  'word of mouth',
  'boca a boca',
])

function normalise(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ')
}

export function isPatientReferralSource(name: string | null | undefined): boolean {
  if (!name) return false
  const key = normalise(name)
  return REFERRAL_SOURCE_NAMES.has(key) || key.includes('pacient') || key.includes('patient')
}

interface ReferralSourceOption {
  name: string
  is_patient_referral?: boolean | null
}

/** The account's fixed patient option among its loaded options, by name. */
export function patientReferralSourceName(sources: readonly ReferralSourceOption[]): string | null {
  return sources.find((s) => s.is_patient_referral)?.name ?? null
}

/**
 * Whether a patient's source is the account's patient option: the flagged one
 * when the options are loaded, else (or for an older value such as the
 * "Patient" the receptionist wrote) a name that means it.
 */
export function isPatientReferral(name: string | null | undefined, sources: readonly ReferralSourceOption[]): boolean {
  if (!name) return false
  const flagged = patientReferralSourceName(sources)
  if (flagged && normalise(flagged) === normalise(name)) return true
  return isPatientReferralSource(name)
}

/**
 * The channel a lead's source names: "Meta Ads · Spring promo" -> "Meta Ads".
 * What goes on a patient's referral source when they came in through a lead
 * -- the campaign stays on the lead, so the origin report gets one row per
 * channel rather than one per campaign. Same rule as lead_source_channel() in
 * 20261021093015_lead_source_on_patient.sql.
 */
export function leadSourceChannel(source: string | null | undefined): string | null {
  const channel = (source ?? '').split('·')[0]?.trim()
  return channel || null
}
