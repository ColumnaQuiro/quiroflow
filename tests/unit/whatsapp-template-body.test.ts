import { describe, expect, it } from 'vitest'
import { appointmentBodyField, appointmentBodyVariables, bodySlotCount, fillBody, languageServes, translationFor } from '../../utils/whatsappTemplateBody'
import { withClinicChoices } from '../../utils/whatsappTemplateDraft'

// What an appointment confirmation or reminder puts in each {{n}}. Invented
// values throughout: no real patient or clinic.
const VALUES = {
  first_name: 'Ana',
  last_name: 'López',
  date: '10 March 2026',
  time: '10:30',
  appointment_type: 'Adjustment',
  practitioner: 'Dr. Martín',
  clinic_name: 'Clínica Demo',
  clinic_address: 'Calle Mayor 1',
  clinic_phone: '600 000 000',
}

// A clinic's own wording, in the order it wrote it -- not QuiroFlow's.
const PRACTITIONER_FIRST = 'Hello {{1}}, your appointment with {{2}} is reserved for {{3}} at {{4}}h.'
const DEFAULT_ORDER = 'Hola {{1}} 👋, te recordamos tu cita quiropráctica el día {{2}} a las {{3}}h.'

describe('the blanks of an appointment template', () => {
  it('are filled in the old fixed order when the clinic has said nothing', () => {
    expect(appointmentBodyVariables(DEFAULT_ORDER, VALUES, null)).toEqual(['Ana', '10 March 2026', '10:30'])
    expect(appointmentBodyVariables(PRACTITIONER_FIRST, VALUES, undefined)).toEqual(['Ana', '10 March 2026', '10:30', 'Adjustment'])
  })

  it('carry what the clinic chose for each one', () => {
    const chosen = ['first_name', 'practitioner', 'date', 'time']
    const variables = appointmentBodyVariables(PRACTITIONER_FIRST, VALUES, chosen)
    expect(variables).toEqual(['Ana', 'Dr. Martín', '10 March 2026', '10:30'])
    expect(fillBody(PRACTITIONER_FIRST, variables)).toBe('Hello Ana, your appointment with Dr. Martín is reserved for 10 March 2026 at 10:30h.')
  })

  it('fall back to the old order for a gap or a field it does not know', () => {
    expect(appointmentBodyField(1, [null, null])).toBe('date')
    expect(appointmentBodyField(1, ['first_name', 'favourite_colour'])).toBe('date')
    expect(appointmentBodyField(7, [])).toBe('first_name')
  })

  it('never send an empty value, which Meta refuses', () => {
    expect(appointmentBodyVariables(PRACTITIONER_FIRST, { ...VALUES, practitioner: '' }, ['first_name', 'practitioner', 'date', 'time'])[1]).toBe('Ana')
  })

  it('are counted once each, however often they appear', () => {
    expect(bodySlotCount('{{1}} and {{1}} then {{2}}')).toBe(2)
    expect(bodySlotCount('No blanks')).toBe(0)
  })
})

describe('the same message in another language', () => {
  const links = [
    { name: 'appointment_confirm_es', language: 'es' },
    { name: 'appointment_confirm_pt', language: 'pt_PT' },
  ]

  it('is the linked template for the patient’s language, exact or by base language', () => {
    expect(translationFor(links, 'es')).toEqual(links[0])
    expect(translationFor(links, 'pt')).toEqual(links[1])
    expect(translationFor(links, 'de')).toBeNull()
    expect(translationFor(links, null)).toBeNull()
  })

  it('counts a regional variant as serving its base language', () => {
    expect(languageServes('en_US', 'en')).toBe(true)
    expect(languageServes('en', 'en_GB')).toBe(true)
    expect(languageServes('es', 'en')).toBe(false)
  })
})

describe('editing a template in the creator', () => {
  it('keeps what the clinic said about its blanks and languages', () => {
    const existing = { buttons: [{ payload: 'Sí' }], body: ['first_name', 'practitioner'], translations: [{ name: 'x_es', language: 'es' }] }
    expect(withClinicChoices({ buttons: [{ payload: 'Yes' }] }, existing)).toEqual({
      buttons: [{ payload: 'Yes' }],
      body: ['first_name', 'practitioner'],
      translations: [{ name: 'x_es', language: 'es' }],
    })
    expect(withClinicChoices(null, null)).toBeNull()
    expect(withClinicChoices(null, { body: ['date'] })).toEqual({ body: ['date'] })
  })
})
