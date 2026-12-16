import { describe, expect, it } from 'vitest'
import { claimErrorKind } from '../../utils/claimPatientError'

// The messages claim_patient_profile() raises
// (20261216162715_claim_says_when_record_is_under_18.sql), read back into the
// reason the app and the portal show a patient who could not be linked.
describe('claimErrorKind', () => {
  it('reads each refusal the function raises', () => {
    expect(claimErrorKind('Several patient records share this email -- ask the clinic to link your account')).toBe('shared')
    expect(claimErrorKind('Multiple clinics match this email -- specify one')).toBe('several-clinics')
    expect(claimErrorKind('The record with this email is under 18 -- ask the clinic to check the date of birth')).toBe('minor')
    expect(claimErrorKind('No matching patient record found')).toBe('unmatched')
  })

  it('calls anything else unmatched', () => {
    expect(claimErrorKind('Unknown clinic')).toBe('unmatched')
    expect(claimErrorKind('')).toBe('unmatched')
    expect(claimErrorKind(undefined)).toBe('unmatched')
  })
})
