import { describe, expect, it } from 'vitest'
import { ACTIVE_PATIENT_DAYS, patientActivity, patientActivityLabel } from '../../utils/patientActivity'
import { filtersToForm, filtersToQuery, normalizeFilters } from '../../utils/patientFilters'

const now = new Date('2026-12-07T10:00:00Z')
const daysAgo = (n: number) => new Date(now.getTime() - n * 86400000).toISOString()
const daysAhead = (n: number) => new Date(now.getTime() + n * 86400000).toISOString()

// Still coming or not, read from the diary (utils/patientActivity.ts). The
// same rule as patients_matching's `activity` filter.
describe('patient activity', () => {
  it('a booked visit ahead makes someone active, however long since the last one', () => {
    expect(patientActivity({ status: 'active', lastVisitAt: daysAgo(400), nextVisitAt: daysAhead(3), now })).toBe('active')
    expect(patientActivity({ status: 'active', lastVisitAt: null, nextVisitAt: daysAhead(3), now })).toBe('active')
  })

  it(`a visit in the last ${ACTIVE_PATIENT_DAYS} days does too; one older does not`, () => {
    expect(patientActivity({ status: 'active', lastVisitAt: daysAgo(ACTIVE_PATIENT_DAYS - 1), nextVisitAt: null, now })).toBe('active')
    expect(patientActivity({ status: 'active', lastVisitAt: daysAgo(ACTIVE_PATIENT_DAYS + 1), nextVisitAt: null, now })).toBe('inactive')
  })

  it('someone who never came is inactive, and archived wins over everything', () => {
    expect(patientActivity({ status: 'active', lastVisitAt: null, nextVisitAt: null, now })).toBe('inactive')
    expect(patientActivity({ status: 'inactive', lastVisitAt: daysAgo(1), nextVisitAt: daysAhead(1), now })).toBe('archived')
  })

  it('a "next" visit already in the past does not count', () => {
    expect(patientActivity({ status: 'active', lastVisitAt: null, nextVisitAt: daysAgo(1), now })).toBe('inactive')
  })

  it('agrees with the patient in Spanish', () => {
    const es = (_en: string, s: string) => s
    expect(patientActivityLabel('active', 'female', es)).toBe('Activa')
    expect(patientActivityLabel('inactive', 'male', es)).toBe('Inactivo')
    expect(patientActivityLabel('archived', null, es)).toBe('Archivado')
  })
})

describe('the activity filter', () => {
  it('travels through the URL and the form', () => {
    expect(normalizeFilters({ activity: 'active' })).toEqual({ activity: 'active' })
    expect(filtersToQuery({ activity: 'inactive' })).toEqual({ activity: 'inactive' })
    expect(filtersToForm({ activity: 'active' }).activity).toBe('active')
    expect(filtersToForm({}).activity).toBe('')
  })

  it('is dropped for the archive, where nobody is still coming', () => {
    expect(normalizeFilters({ status: 'inactive', activity: 'active' })).toEqual({ status: 'inactive' })
  })

  it('ignores anything else', () => {
    expect(normalizeFilters({ activity: 'yes' })).toEqual({})
  })
})
