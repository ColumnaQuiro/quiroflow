import { describe, expect, it } from 'vitest'
import { templateLanguageToSend } from '../../utils/templateLanguage'

// A step set to 'es' while Meta holds the template only as 'es_ES' was sent
// as 'es' and refused with (#132001) "does not exist in the translation"
// (Sentry JAVASCRIPT-NUXT-4K). The code Meta holds is the one sent.

describe('the language a template step is sent in', () => {
  it('the step\'s own code when Meta has that variant', () => {
    expect(templateLanguageToSend([{ language: 'es' }, { language: 'es_ES' }], 'es')).toBe('es')
    expect(templateLanguageToSend([{ language: 'es', status: 'PENDING' }], 'es')).toBe('es')
  })

  it('an approved regional variant of the same language when the exact code is missing', () => {
    expect(templateLanguageToSend([{ language: 'es_ES', status: 'APPROVED' }], 'es')).toBe('es_ES')
    expect(templateLanguageToSend([{ language: 'en_US' }, { language: 'es' }], 'es_ES')).toBe('es')
  })

  it('never another language, and the step\'s code when nothing fits', () => {
    expect(templateLanguageToSend([{ language: 'en_US' }], 'es')).toBe('es')
    expect(templateLanguageToSend([{ language: 'es_ES', status: 'REJECTED' }], 'es')).toBe('es')
    expect(templateLanguageToSend([], 'es')).toBe('es')
  })
})
