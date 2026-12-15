import { describe, expect, it } from 'vitest'
import { isFormButton, templateComponents, templateDraftProblems } from '~/utils/whatsappTemplateDraft'
import {
  FORM_SEND_TEMPLATE_LANGUAGES,
  FORM_SEND_TEMPLATE_NAME,
  formSendComponents,
  formSendPreview,
  formSendTemplateDraft,
  formSendTemplateLanguage,
  isFormSendTemplate,
} from '~/utils/whatsappFormTemplate'

const ORIGIN = 'https://app.quiroflow.com'

describe('formSendTemplateDraft', () => {
  it.each(FORM_SEND_TEMPLATE_LANGUAGES)('passes the checks Meta applies, in %s', (language) => {
    expect(templateDraftProblems(formSendTemplateDraft(language, ORIGIN))).toEqual([])
  })

  it('is a utility template under its fixed name, naming the person and the form', () => {
    const draft = formSendTemplateDraft('es', ORIGIN)
    expect(draft.name).toBe(FORM_SEND_TEMPLATE_NAME)
    expect(draft.category).toBe('UTILITY')
    expect(draft.body).toContain('{{1}}')
    expect(draft.body).toContain('{{2}}')
    expect(draft.examples).toHaveLength(2)
  })

  it('links its button to the patient’s own copy of the form, the path every form link opens', () => {
    const components = templateComponents(formSendTemplateDraft('es', `${ORIGIN}/`), null, ORIGIN)
    const buttons = components.find((c) => c.type === 'BUTTONS') as { buttons: { type: string; url: string; example: string[] }[] }
    expect(buttons.buttons).toHaveLength(1)
    expect(buttons.buttons[0]!.url).toBe(`${ORIGIN}/doc/{{1}}`)
    expect(buttons.buttons[0]!.example).toEqual([`${ORIGIN}/doc/ejemplo`])
    expect(isFormButton(buttons.buttons[0]!)).toBe(true)
  })
})

describe('formSendTemplateLanguage', () => {
  it('uses the form’s own language when there is a template in it', () => {
    expect(formSendTemplateLanguage('en')).toBe('en')
    expect(formSendTemplateLanguage('ca')).toBe('ca')
    expect(formSendTemplateLanguage('fr')).toBe('fr')
  })

  it('falls back to Spanish for a Spanish form (no language) and any other', () => {
    expect(formSendTemplateLanguage(null)).toBe('es')
    expect(formSendTemplateLanguage('de')).toBe('es')
  })
})

describe('formSendComponents', () => {
  it('fills the name, the form’s title and the link’s end', () => {
    expect(formSendComponents('Ana', 'Historial de salud', 'tok123')).toEqual([
      {
        type: 'body',
        parameters: [
          { type: 'text', text: 'Ana' },
          { type: 'text', text: 'Historial de salud' },
        ],
      },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok123' }] },
    ])
  })

  it('never sends an empty blank, which Meta refuses', () => {
    const [body] = formSendComponents('  ', '', 'tok') as [{ parameters: { text: string }[] }]
    expect(body.parameters.every((p) => p.text.trim().length > 0)).toBe(true)
  })
})

describe('formSendPreview', () => {
  it('is what the patient reads, for the thread', () => {
    expect(formSendPreview('es', 'Ana', 'Consentimiento informado')).toBe(
      'Hola Ana, te enviamos «Consentimiento informado» para que lo rellenes. Son un par de minutos, desde el móvil.',
    )
  })
})

describe('isFormSendTemplate', () => {
  it('recognises only its own name', () => {
    expect(isFormSendTemplate(FORM_SEND_TEMPLATE_NAME)).toBe(true)
    expect(isFormSendTemplate('new_patient_arrived_utility_2')).toBe(false)
    expect(isFormSendTemplate(null)).toBe(false)
  })
})
