import { describe, expect, it } from 'vitest'
import { patientStatusLabel, patientStatusOf } from '../../utils/patientActivity'
import { filtersToForm, filtersToQuery, normalizeFilters } from '../../utils/patientFilters'

// Active or inactive is `patients.status`, set by hand (utils/patientActivity.ts).
describe('patient status', () => {
  it('is what was set, and anything but inactive is active', () => {
    expect(patientStatusOf('inactive')).toBe('inactive')
    expect(patientStatusOf('active')).toBe('active')
    expect(patientStatusOf(null)).toBe('active')
  })

  it('agrees with the patient in Spanish', () => {
    const es = (_en: string, s: string) => s
    expect(patientStatusLabel('active', 'female', es)).toBe('Activa')
    expect(patientStatusLabel('active', 'male', es)).toBe('Activo')
    expect(patientStatusLabel('inactive', 'male', es)).toBe('Inactivo')
    expect(patientStatusLabel('inactive', 'female', es)).toBe('Inactiva')
  })
})

// The 60-day `activity` filter is gone: a link or a segment that still
// carries it opens on the status it names, and nothing more.
describe('the old activity filter', () => {
  it('is dropped from the URL, the form and a saved segment', () => {
    expect(normalizeFilters({ activity: 'active' })).toEqual({})
    expect(filtersToQuery(normalizeFilters({ activity: 'inactive' }))).toEqual({})
    expect(filtersToForm(normalizeFilters({ status: 'inactive', activity: 'active' })).status).toBe('inactive')
  })
})
