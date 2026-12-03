import { describe, expect, it } from 'vitest'
import {
  cleanServiceTranslations,
  mergeServiceTranslations,
  parseServiceTranslations,
  serviceTextIn,
  translationsAreCurrent,
  type ServiceTranslations,
} from '../../utils/serviceTranslations'

// A service's name and description in the booking page's other languages
// (appointment_types.online_translations).

const firstVisit: ServiceTranslations = {
  from: { name: 'Primera visita', description: 'Primera valoración.' },
  en: { name: 'First visit', description: 'First assessment.' },
  fr: { name: 'Première visite', description: 'Premier bilan.' },
}
const type = { name: 'Primera visita', online_description: 'Primera valoración.' }

describe('a service in the booking page\'s language', () => {
  it('shows the translation for the name it was made from, and Spanish as it is', () => {
    expect(serviceTextIn('en', type, firstVisit)).toEqual({ name: 'First visit', description: 'First assessment.' })
    expect(serviceTextIn('fr', type, firstVisit)).toEqual({ name: 'Première visite', description: 'Premier bilan.' })
    expect(serviceTextIn('es', type, firstVisit)).toEqual({ name: 'Primera visita', description: 'Primera valoración.' })
    // Whitespace the clinic left around the name is not a rename.
    expect(serviceTextIn('en', { ...type, name: ' Primera visita ' }, firstVisit).name).toBe('First visit')
  })

  it('shows the clinic\'s own words once the name or description has changed', () => {
    expect(serviceTextIn('en', { ...type, name: 'Primera consulta' }, firstVisit).name).toBe('Primera consulta')
    expect(serviceTextIn('en', { ...type, online_description: 'Otra cosa.' }, firstVisit)).toEqual({ name: 'Primera visita', description: 'Otra cosa.' })
    expect(translationsAreCurrent(firstVisit, 'Primera consulta', 'Primera valoración.')).toBe(false)
    expect(translationsAreCurrent(firstVisit, 'Primera visita', 'Primera valoración.')).toBe(true)
  })

  it('falls back language by language, and never invents a description', () => {
    const englishOnly: ServiceTranslations = { from: firstVisit.from, en: firstVisit.en }
    expect(serviceTextIn('fr', type, englishOnly).name).toBe('Primera visita')
    expect(translationsAreCurrent(englishOnly, type.name, type.online_description)).toBe(false)
    // A translation without a description keeps the clinic's.
    expect(serviceTextIn('en', type, { ...firstVisit, en: { name: 'First visit', description: null } }).description).toBe('Primera valoración.')
    // A service without one shows none, whatever the translation says.
    const bare = { name: 'Ajuste', online_description: null }
    expect(serviceTextIn('en', bare, { from: { name: 'Ajuste', description: null }, en: { name: 'Adjustment', description: 'stray' } }).description).toBeNull()
  })

  it('reads only the stored shape it expects', () => {
    expect(parseServiceTranslations(null)).toBeNull()
    expect(parseServiceTranslations([])).toBeNull()
    expect(parseServiceTranslations({ en: { name: 'First visit' } })).toBeNull()
    expect(parseServiceTranslations({ from: { name: 'Ajuste' }, en: { name: '  ' }, fr: { name: 'Ajustement', description: '' } })).toEqual({
      from: { name: 'Ajuste', description: null },
      fr: { name: 'Ajustement', description: null },
    })
  })

  it('keeps a language the clinic corrected when the other one is filled in', () => {
    const corrected: ServiceTranslations = { from: firstVisit.from, en: { name: 'Initial consultation', description: 'First assessment.' } }
    expect(mergeServiceTranslations(firstVisit, corrected)).toEqual({ ...firstVisit, en: corrected.en })
    // Made from another name, everything stored is of the old one.
    expect(mergeServiceTranslations(firstVisit, { ...corrected, from: { name: 'Visita', description: null } })).toEqual(firstVisit)
  })

  it('takes the model\'s answer in order, dropping an incomplete entry and a description the service lacks', () => {
    const services = [
      { name: 'Primera visita', description: 'Primera valoración.' },
      { name: 'Ajuste', description: null },
      { name: 'Revisión', description: null },
    ]
    const answer = {
      services: [
        { en: { name: 'First visit', description: 'First assessment.' }, fr: { name: 'Première visite', description: 'Premier bilan.' } },
        { en: { name: 'Adjustment', description: 'made up' }, fr: { name: 'Ajustement', description: '' } },
        { en: { name: 'Review', description: '' } },
      ],
    }
    const [a, b, c] = cleanServiceTranslations(answer, services)
    expect(a).toEqual(firstVisit)
    expect(b).toEqual({ from: { name: 'Ajuste', description: null }, en: { name: 'Adjustment', description: null }, fr: { name: 'Ajustement', description: null } })
    expect(c).toBeNull()
    expect(cleanServiceTranslations(null, services)).toEqual([null, null, null])
  })
})
