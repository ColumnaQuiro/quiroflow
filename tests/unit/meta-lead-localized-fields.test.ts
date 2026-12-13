import { describe, expect, it, vi } from 'vitest'
import { leadFromMeta, type MetaLead } from '../../server/utils/metaLeadAds'
import { contactFieldOf, isQuestionKey } from '../../server/utils/leadIngest'

// Hoisted by vitest above the imports: publicApi.ts imports it at load time.
vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))

const page = { formSubmissionIsConsent: true, defaultPhoneCountry: 'ES' }

// What Meta returned for a lead on a form built in Spanish: the contact
// questions keyed by their Spanish labels, not email / full_name / phone_number.
const spanishForm: MetaLead = {
  id: '1000000000000001',
  created_time: '2026-12-13T17:34:10+0000',
  form_id: '2000000000000002',
  field_data: [
    { name: '¿qué_tipo_de_clínica_tienes?', values: ['quiropráctica'] },
    { name: '¿cuántos_profesionales_atienden_en_tu_clínica?', values: ['solo_yo'] },
    { name: 'correo_electrónico', values: ['Laura.Ejemplo@example.com'] },
    { name: 'nombre_y_apellidos', values: ['Laura Ejemplo'] },
    { name: 'número_de_teléfono', values: ['600 111 222'] },
  ],
}

describe('Meta lead forms keyed in Spanish', () => {
  it('files the lead with its name, email and phone', () => {
    const lead = leadFromMeta(spanishForm, 'Formulario', page)
    if ('skip' in lead) throw new Error(lead.skip)
    expect(lead.fullName).toBe('Laura Ejemplo')
    expect(lead.email).toBe('laura.ejemplo@example.com')
    expect(lead.phone).toBe('34600111222')
  })

  it('keeps the contact fields out of the answers and the questions in', () => {
    const lead = leadFromMeta(spanishForm, 'Formulario', page)
    if ('skip' in lead) throw new Error(lead.skip)
    expect(lead.answers?.map((a) => a.question)).toEqual([
      '¿qué tipo de clínica tienes?',
      '¿cuántos profesionales atienden en tu clínica?',
    ])
  })

  it('still reads the English keys', () => {
    const lead = leadFromMeta({
      id: '1',
      field_data: [
        { name: 'full_name', values: ['Pablo Prueba'] },
        { name: 'email', values: ['pablo@example.com'] },
        { name: 'phone_number', values: ['+34600333444'] },
      ],
    }, null, page)
    if ('skip' in lead) throw new Error(lead.skip)
    expect([lead.fullName, lead.email, lead.phone]).toEqual(['Pablo Prueba', 'pablo@example.com', '34600333444'])
  })

  it('still skips a lead with no way to reach the person', () => {
    expect(leadFromMeta({ id: '1', field_data: [{ name: 'nombre_y_apellidos', values: ['Sin Contacto'] }] }, null, page))
      .toEqual({ skip: 'the form gave neither a phone number nor an email' })
  })
})

describe('contactFieldOf', () => {
  it('ignores accents, case and separators', () => {
    expect(contactFieldOf('Número de Teléfono')).toBe('phone')
    expect(contactFieldOf('CORREO-ELECTRONICO')).toBe('email')
    expect(contactFieldOf('phoneNumber')).toBe('phone')
    expect(contactFieldOf('apellidos')).toBe('last_name')
    expect(contactFieldOf('¿qué_programa_usas?')).toBeNull()
  })

  it('treats contact fields and addresses as not being questions', () => {
    expect(isQuestionKey('correo_electrónico')).toBe(false)
    expect(isQuestionKey('city')).toBe(false)
    expect(isQuestionKey('¿qué_tipo_de_clínica_tienes?')).toBe(true)
  })
})
