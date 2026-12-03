import { describe, it, expect } from 'vitest'
import { automationFiltersToPatientFilters, patientFiltersToAutomationFilters, PATIENT_FILTER_LABELS } from '../../utils/automationFiltersToPatientFilters'
import { emptyFilterForm } from '../../utils/patientFilters'
import { asAudienceChannels, audienceRowInTab, audienceSearchMatches, reachChannel } from '../../utils/automationAudienceList'

// "Guardar como segmento" and "Copiar sus condiciones": only what means the
// same on both sides crosses, and everything else is named, never guessed.

const clinicA = '6f0c7d1e-2b3a-4c5d-8e9f-0a1b2c3d4e5f'
const clinicB = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'

describe('automation filters to a segment', () => {
  it('converts the keys both understand', () => {
    expect(automationFiltersToPatientFilters({ has_future_appointment: false, balance: 'debit', clinic_ids: [clinicA] })).toEqual({
      filters: { clinic: clinicA, futureAppointment: 'no', balance: 'owing' },
      unsupported: [],
    })
    expect(automationFiltersToPatientFilters({ has_future_appointment: true, balance: 'credit' }).filters).toEqual({ clinic: 'all', futureAppointment: 'yes', balance: 'credit' })
  })

  it('says every location outright, as an automation without a location filter means', () => {
    expect(automationFiltersToPatientFilters({}).filters).toEqual({ clinic: 'all' })
    expect(automationFiltersToPatientFilters({ clinic_ids: [] })).toEqual({ filters: { clinic: 'all' }, unsupported: [] })
    expect(automationFiltersToPatientFilters(null).filters).toEqual({ clinic: 'all' })
  })

  it('names what a segment cannot say, in the order the editor shows the rows', () => {
    const { filters, unsupported } = automationFiltersToPatientFilters({
      tag_contains: 'vip',
      clinic_ids: [clinicA, clinicB],
      care_plan_overdue_days: 7,
      min_visits: 2,
      has_future_appointment: false,
      last_visit_before_days: 90,
    })
    // A rolling day count is not a calendar date, a tag substring is not a
    // whole tag, and a segment holds one location.
    expect(unsupported).toEqual(['last_visit', 'min_visits', 'care_plan_overdue', 'tag_contains', 'clinics'])
    expect(filters).toEqual({ clinic: 'all', futureAppointment: 'no' })
  })

  it('ignores a row just added and still empty: it filters nobody out', () => {
    expect(automationFiltersToPatientFilters({ tag_contains: '', visit_type_ids: [] })).toEqual({ filters: { clinic: 'all' }, unsupported: [] })
    expect(automationFiltersToPatientFilters({ tag_contains: '  ' }).unsupported).toEqual([])
  })

  it('never carries who may be contacted: every send applies that itself', () => {
    const { filters } = automationFiltersToPatientFilters({ balance: 'debit' })
    expect(filters.doNotContact).toBeUndefined()
    expect(filters.minors).toBeUndefined()
    expect(filters.marketing).toBeUndefined()
  })

  it('reports an appointment filter, which no group of patients has', () => {
    expect(automationFiltersToPatientFilters({ appointment_type_ids: [clinicA] }).unsupported).toEqual(['appointment_types'])
  })
})

describe('a segment to automation filters', () => {
  it('converts the keys both understand', () => {
    expect(patientFiltersToAutomationFilters({ futureAppointment: 'no', balance: 'owing', clinic: clinicA })).toEqual({
      filters: { has_future_appointment: false, balance: 'debit', clinic_ids: [clinicA] },
      unsupported: [],
    })
    expect(patientFiltersToAutomationFilters({ futureAppointment: 'yes', balance: 'credit', clinic: 'all' })).toEqual({
      filters: { has_future_appointment: true, balance: 'credit' },
      unsupported: [],
    })
  })

  it('names the rest, and drops nothing silently', () => {
    const { filters, unsupported } = patientFiltersToAutomationFilters({ tags: ['VIP'], lastVisitTo: '2026-08-01', birthdayThisMonth: true, balance: 'owing', doNotContact: true, status: 'any' })
    expect(filters).toEqual({ balance: 'debit' })
    expect([...unsupported].sort()).toEqual(['birthdayThisMonth', 'doNotContact', 'lastVisitTo', 'status', 'tags'])
  })

  it('reads a stored segment as normalizeFilters does: malformed values are no filter', () => {
    expect(patientFiltersToAutomationFilters({ futureAppointment: 'maybe', clinic: 'not-a-uuid' } as never)).toEqual({ filters: {}, unsupported: [] })
  })

  it('goes there and back unchanged for what both understand', () => {
    const start = { has_future_appointment: false, balance: 'credit', clinic_ids: [clinicB] }
    const there = automationFiltersToPatientFilters(start)
    expect(patientFiltersToAutomationFilters(there.filters).filters).toEqual(start)
  })

  it('has a label for every key a segment can hold', () => {
    for (const key of Object.keys(emptyFilterForm())) expect(PATIENT_FILTER_LABELS[key as keyof typeof PATIENT_FILTER_LABELS], key).toBeDefined()
  })
})

describe('how the list reaches each patient', () => {
  const both = { isMarketing: false, channels: asAudienceChannels(undefined) }

  it('tries the flow channels in order, WhatsApp first by default', () => {
    expect(both.channels).toEqual(['whatsapp', 'email'])
    expect(reachChannel({ hasPhone: true, hasEmail: true, marketing: [] }, both)).toBe('whatsapp')
    expect(reachChannel({ hasPhone: false, hasEmail: true, marketing: [] }, both)).toBe('email')
    expect(reachChannel({ hasPhone: false, hasEmail: false, marketing: [] }, both)).toBe('none')
    expect(reachChannel({ hasPhone: true, hasEmail: false, marketing: [] }, { isMarketing: false, channels: ['email'] })).toBe('none')
  })

  it('a marketing send only uses the channels each accepted', () => {
    const m = { isMarketing: true, channels: asAudienceChannels(['whatsapp', 'email']) }
    expect(reachChannel({ hasPhone: true, hasEmail: true, marketing: ['email'] }, m)).toBe('email')
    expect(reachChannel({ hasPhone: true, hasEmail: false, marketing: ['email'] }, m)).toBe('none')
  })

  it('puts each row in its tabs', () => {
    expect(audienceRowInTab({ included: true, channel: 'whatsapp' }, 'receive')).toBe(true)
    expect(audienceRowInTab({ included: true, channel: 'whatsapp' }, 'email')).toBe(false)
    expect(audienceRowInTab({ included: true, channel: 'none' }, 'no_contact')).toBe(true)
    expect(audienceRowInTab({ included: false, channel: null }, 'receive')).toBe(false)
    expect(audienceRowInTab({ included: false, channel: null }, 'left_out')).toBe(true)
  })

  it('finds someone by name without accents, by email or by phone digits', () => {
    const p = { name: 'Íñigo Prueba', email: 'inigo@example.com', phoneSearch: '600111222' }
    expect(audienceSearchMatches('inigo pru', p)).toBe(true)
    expect(audienceSearchMatches('EXAMPLE.com', p)).toBe(true)
    expect(audienceSearchMatches('600 111', p)).toBe(true)
    expect(audienceSearchMatches('12', { ...p, name: 'Ana', email: null })).toBe(false)
    expect(audienceSearchMatches('', p)).toBe(true)
  })
})
