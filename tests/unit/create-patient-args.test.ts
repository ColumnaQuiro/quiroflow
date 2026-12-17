import { describe, expect, it } from 'vitest'
import { createPatientArgs } from '../../composables/useCreatePatient'

const patient = { account_id: 'acc', first_name: 'Ana' }

describe('createPatientArgs', () => {
  it('sends no number when there is none, or it is only spaces', () => {
    expect(createPatientArgs(patient).p_phone).toBeNull()
    expect(createPatientArgs(patient, { phone: null }).p_phone).toBeNull()
    expect(createPatientArgs(patient, { phone: { countryCode: 'ES', number: '   ' } }).p_phone).toBeNull()
  })

  it('trims the number and leaves the WhatsApp flag to the column unless given', () => {
    expect(createPatientArgs(patient, { phone: { countryCode: 'PT', number: ' 611 222 333 ' } }).p_phone).toEqual({ country_code: 'PT', number: '611 222 333' })
    expect(createPatientArgs(patient, { phone: { countryCode: 'ES', number: '600111222', isWhatsapp: true } }).p_phone).toEqual({ country_code: 'ES', number: '600111222', is_whatsapp: true })
    expect(createPatientArgs(patient, { phone: { countryCode: 'ES', number: '600111222', isWhatsapp: false } }).p_phone).toEqual({ country_code: 'ES', number: '600111222', is_whatsapp: false })
  })

  it('passes the patient through and an empty list of fields by default', () => {
    const args = createPatientArgs(patient)
    expect(args.p_patient).toEqual(patient)
    expect(args.p_attributes).toEqual([])
    const fields = [{ attribute_id: 'a1', value: 'x', updated_by: null }]
    expect(createPatientArgs(patient, { attributes: fields }).p_attributes).toEqual(fields)
  })
})
