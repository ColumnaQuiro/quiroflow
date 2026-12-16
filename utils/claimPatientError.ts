// Why claim_patient_profile() refused to link a login to a patient record,
// read from its error. The function raises plain exceptions, so the message
// is the contract; the wording lives in
// supabase/migrations/20261216162715_claim_says_when_record_is_under_18.sql
// (and 20261106053857_family_accounts.sql before it).
//
// - 'shared': several adults' records at the clinic have the email.
// - 'several-clinics': records at more than one clinic have it, and no
//   clinic code said which.
// - 'minor': the only record with it is under 18 by is_minor or its date of
//   birth -- a child's with the parent's email, or an adult's with the year
//   typed wrong. Never claimed, so the clinic has to look at it.
// - 'unmatched': anything else, an email no record has included.
export type ClaimErrorKind = 'shared' | 'several-clinics' | 'minor' | 'unmatched'

export function claimErrorKind(message: string | null | undefined): ClaimErrorKind {
  const m = message ?? ''
  if (/share this email/.test(m)) return 'shared'
  if (/Multiple clinics/.test(m)) return 'several-clinics'
  if (/under 18/.test(m)) return 'minor'
  return 'unmatched'
}
