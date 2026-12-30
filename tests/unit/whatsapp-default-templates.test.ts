import { describe, expect, it } from 'vitest'
import { DEPOSIT_TEMPLATE_BODIES, DEPOSIT_TEMPLATES } from '~/utils/depositRelease'
import { DEFAULT_APPOINTMENT_BODY, appointmentBodyVariables } from '~/utils/whatsappTemplateBody'
import { sendValuesFromDraft, templateComponents, templateDraftProblems } from '~/utils/whatsappTemplateDraft'
import {
  DEFAULT_LANGUAGES,
  DEFAULT_TEMPLATES,
  defaultTemplateBody,
  defaultTemplateDraft,
  defaultTemplateEditable,
  defaultTemplateFromEditable,
  defaultTemplatePreview,
  defaultTemplateProblems,
  findDefaultTemplate,
  type TemplateSlot,
} from '~/utils/whatsappDefaultTemplates'

const en = (slot: TemplateSlot) => slot.label.en
const es = (slot: TemplateSlot) => slot.label.es
const variables = (body: string) => [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))

describe('QuiroFlow’s own WhatsApp templates', () => {
  it('has one template per message, each under its own valid Meta name', () => {
    const names = DEFAULT_TEMPLATES.map((d) => d.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/^[a-z0-9_]{1,512}$/)
    expect(new Set(DEFAULT_TEMPLATES.map((d) => d.key)).size).toBe(DEFAULT_TEMPLATES.length)
  })

  it('passes Meta’s own rules in Spanish and English as written', () => {
    for (const d of DEFAULT_TEMPLATES) {
      for (const lang of DEFAULT_LANGUAGES) {
        const body = defaultTemplateBody(d, lang)
        expect(defaultTemplateProblems(d, lang, body), `${d.key} ${lang}`).toEqual([])
        expect(templateDraftProblems(defaultTemplateDraft(d, lang, body)), `${d.key} ${lang}`).toEqual([])
      }
    }
  })

  it('uses every slot once, numbered 1..n, in both languages', () => {
    for (const d of DEFAULT_TEMPLATES) {
      for (const lang of DEFAULT_LANGUAGES) {
        const used = [...new Set(variables(defaultTemplateBody(d, lang)))].sort((a, b) => a - b)
        expect(used, `${d.key} ${lang}`).toEqual(d.slots.map((_, i) => i + 1))
      }
    }
  })

  // The senders fill {{n}} by position, so a slot out of order sends the
  // date where the name should be.
  it('orders the appointment slots the way the confirmation and reminder senders fill them', () => {
    const order = { first_name: 'First name', date: 'Date', time: 'Time', appointment_type: 'Visit type', practitioner: 'Practitioner' }
    for (const key of ['confirmation', 'reminder']) {
      expect(findDefaultTemplate(key)!.slots.map(en)).toEqual(DEFAULT_APPOINTMENT_BODY.map((f) => order[f as keyof typeof order]))
    }
  })

  it('orders the deposit slots as the deposit sender fills them', () => {
    const keys = { deposit_pending: 'pending', deposit_released: 'released', deposit_paid: 'paid' } as const
    for (const [key, which] of Object.entries(keys)) {
      const d = findDefaultTemplate(key)!
      expect(d.name).toBe(DEPOSIT_TEMPLATES[which])
      expect(d.slots).toHaveLength(DEPOSIT_TEMPLATE_BODIES[which].sources.length)
      expect(defaultTemplateBody(d, 'es')).toBe(DEPOSIT_TEMPLATE_BODIES[which].body.es)
    }
  })

  it('sends the receipt template with a document header, and only that one', () => {
    expect(DEFAULT_TEMPLATES.filter((d) => d.header === 'document').map((d) => d.key)).toEqual(['invoice'])
  })

  it('falls back to the English text for a language it was not written in', () => {
    const d = findDefaultTemplate('recall')!
    expect(defaultTemplateBody(d, 'pt_PT')).toBe(defaultTemplateBody(d, 'en'))
  })
})

describe('Editing a default with its blanks as names', () => {
  const d = findDefaultTemplate('confirmation')!

  it('shows each {{n}} as its name in brackets and turns it back', () => {
    const body = defaultTemplateBody(d, 'es')
    const editable = defaultTemplateEditable(body, d, es)
    expect(editable).toContain('[Nombre]')
    expect(editable).not.toMatch(/\{\{/)
    expect(defaultTemplateFromEditable(editable, d, es)).toBe(body)
    expect(defaultTemplateFromEditable(defaultTemplateEditable(body, d, en), d, en)).toBe(body)
  })

  it('keeps the numbers when the words around the blanks move', () => {
    const moved = defaultTemplateFromEditable('[Nombre], te esperamos el [Fecha] a las [Hora] para [Tipo de cita] con [Profesional].', d, es)
    expect(moved).toBe('{{1}}, te esperamos el {{2}} a las {{3}} para {{4}} con {{5}}.')
  })

  it('lets a blank be taken out, renumbers the rest for Meta and keeps what each one is', () => {
    const body = defaultTemplateFromEditable('Hola [Nombre], tu cita es el [Fecha] a las [Hora] con [Profesional]. Gracias.', d, es)
    expect(defaultTemplateProblems(d, 'es', body)).toEqual([])
    const draft = defaultTemplateDraft(d, 'es', body)
    expect(templateComponents(draft, null)[0]).toEqual({
      type: 'BODY',
      text: 'Hola {{1}}, tu cita es el {{2}} a las {{3}} con {{4}}. Gracias.',
      example: { body_text: [['Laura', 'lunes 12 de enero', '10:30', 'Marta']] },
    })
    const slots = sendValuesFromDraft(draft)?.slots
    expect(slots).toEqual([1, 2, 3, 5])
    const values = { first_name: 'Ana', date: '3 de enero', time: '10:00', appointment_type: 'Ajuste', practitioner: 'Marta' }
    expect(appointmentBodyVariables('Hola {{1}}, el {{2}} a las {{3}} con {{4}}.', values, null, slots)).toEqual(['Ana', '3 de enero', '10:00', 'Marta'])
    expect(defaultTemplatePreview('Hola {{1}}, el {{2}} a las {{3}} con {{4}}.', d, 'es', slots)).toBe('Hola Laura, el lunes 12 de enero a las 10:30 con Marta.')
  })

  it('can go with no blanks at all, and keeps nothing for one with all of them', () => {
    expect(defaultTemplateProblems(d, 'es', 'Tienes una cita con nosotros.')).toEqual([])
    expect(templateComponents(defaultTemplateDraft(d, 'es', 'Tienes una cita con nosotros.'), null)[0]).toEqual({ type: 'BODY', text: 'Tienes una cita con nosotros.' })
    expect(sendValuesFromDraft(defaultTemplateDraft(d, 'es', defaultTemplateBody(d, 'es')))).toBeNull()
  })

  it('still asks for the payment link in the messages that are nothing without it', () => {
    for (const key of ['payment_link', 'deposit_pending']) {
      const pay = findDefaultTemplate(key)!
      expect(defaultTemplateProblems(pay, 'es', 'Hola {{1}}, tienes un pago pendiente.')[0]!.es).toContain('[Enlace de pago]')
    }
  })

  it('refuses a {{n}} typed by hand that is not one of its blanks', () => {
    const body = `${defaultTemplateBody(d, 'es')} Código {{9}}.`
    expect(defaultTemplateProblems(d, 'es', body)[0]!.en).toContain('{{ }}')
  })

  it('previews with the sample values of the template’s language', () => {
    expect(defaultTemplatePreview('Hola {{1}}', d, 'es')).toBe(`Hola ${d.slots[0]!.example.es}`)
    expect(defaultTemplatePreview('Hi {{1}}', d, 'en')).toBe(`Hi ${d.slots[0]!.example.en}`)
  })
})
