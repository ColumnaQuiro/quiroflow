import { describe, it, expect } from 'vitest'
import {
  emailSenderFor,
  fallbackEmailConfig,
  runEventDetailText,
  sentByEmailDetail,
  whatsAppFallbackApplies,
  type WhatsAppMiss,
} from '../../utils/automationFallback'
import { automationFieldValue, timeSinceLastVisit } from '../../utils/automationFields'
import { EMAIL_MERGE_FIELDS, VARIABLE_SOURCES } from '../../utils/automationCatalog'
import { mergeFieldSample } from '../../utils/mergeFieldSamples'
import { appStoreUrl, playStoreUrl } from '../../utils/appLinks'
import { emailDesignHasContent, emailDesignHtml, newEmailBlock, type EmailDesign } from '../../utils/emailDesign'
import { stepDetail } from '../../utils/automationDescribe'
import { emailFromName, emailReplyToAddress } from '../../server/utils/resend'

const es = (_en: string, es: string) => es
const en = (en: string) => en

describe('WhatsApp step: send the email instead', () => {
  const on = { fallback: 'email', fallback_email: { subject: 'Hola', design: { version: 1, blocks: [] } } }

  it('falls back when they have no phone, no WhatsApp consent, no WhatsApp at the clinic, or Meta refused', () => {
    for (const miss of ['no_phone', 'no_consent', 'not_connected', 'refused'] as WhatsAppMiss[]) {
      expect(whatsAppFallbackApplies(on, miss)).toBe(true)
    }
  })

  it('never reaches someone marked do-not-contact, nor a recall held back on purpose', () => {
    expect(whatsAppFallbackApplies(on, 'do_not_contact')).toBe(false)
    expect(whatsAppFallbackApplies(on, 'held')).toBe(false)
  })

  it('does nothing when the step says "No enviar nada", or when WhatsApp went out', () => {
    expect(whatsAppFallbackApplies({ fallback: null }, 'no_phone')).toBe(false)
    expect(whatsAppFallbackApplies({}, 'no_phone')).toBe(false)
    expect(whatsAppFallbackApplies(on, null)).toBe(false)
  })

  it('reads the fallback email as an email step config', () => {
    expect(fallbackEmailConfig(on).subject).toBe('Hola')
    expect(fallbackEmailConfig({})).toEqual({})
  })

  it('says in the history it went by email, in Spanish on screen', () => {
    const detail = sentByEmailDetail('no_phone')
    expect(detail).toBe('Sent by email (no WhatsApp): no phone number to send WhatsApp to.')
    expect(runEventDetailText(es, detail)).toBe('Enviado por email (sin WhatsApp): no tiene teléfono para WhatsApp.')
    expect(runEventDetailText(en, detail)).toBe(detail)
    expect(runEventDetailText(es, sentByEmailDetail('no_consent', true))).toBe('Modo prueba: registrado como email (sin WhatsApp): no aceptó WhatsApp comercial.')
    // Anything else is left as it was stored.
    expect(runEventDetailText(es, 'Test mode: the webhook was not called.')).toBe('Test mode: the webhook was not called.')
  })

  it('shows on the node what happens without WhatsApp', () => {
    const step = { id: 's1', action_type: 'whatsapp_template', config: { template_name: 'recall', fallback: 'email', fallback_email: { subject: 'Te echamos de menos' } } } as any
    const lookup = { templates: [{ name: 'recall', language: 'es', bodyText: 'Hola {{1}}, ¿te buscamos hueco?' }] } as any
    expect(stepDetail(es, step, lookup, { quiet_hours: null } as any)).toBe('Sin WhatsApp → email «Te echamos de menos» · Hola {{1}}, ¿te buscamos hueco?')
    expect(stepDetail(es, { ...step, config: { template_name: 'recall' } }, lookup, { quiet_hours: null } as any)).toBe('Hola {{1}}, ¿te buscamos hueco?')
  })
})

describe('Who an automated email is from', () => {
  const clinic = { clinicName: 'Clínica Demo', clinicEmail: 'hola@clinicademo.test', usualPractitionerName: 'Ana Martín' }

  it('is the clinic, with replies to its email, by default', () => {
    expect(emailSenderFor({}, clinic)).toEqual({ fromName: 'Clínica Demo', replyTo: 'hola@clinicademo.test' })
  })

  it("can be the patient's usual practitioner, and the clinic for someone without one", () => {
    expect(emailSenderFor({ from: { kind: 'practitioner' } }, clinic).fromName).toBe('Ana Martín')
    expect(emailSenderFor({ from: { kind: 'practitioner' } }, { ...clinic, usualPractitionerName: null }).fromName).toBe('Clínica Demo')
  })

  it('can be another name and another reply address, falling back to the clinic when either is blank or not an address', () => {
    expect(emailSenderFor({ from: { kind: 'custom', name: 'Recepción' }, reply_to: { kind: 'custom', email: 'citas@clinicademo.test' } }, clinic)).toEqual({ fromName: 'Recepción', replyTo: 'citas@clinicademo.test' })
    expect(emailSenderFor({ from: { kind: 'custom', name: '  ' }, reply_to: { kind: 'custom', email: 'no es un email' } }, clinic)).toEqual({ fromName: 'Clínica Demo', replyTo: 'hola@clinicademo.test' })
  })

  it('sends no reply-to when the clinic has no email', () => {
    expect(emailSenderFor({}, { clinicName: 'Clínica Demo' }).replyTo).toBeNull()
  })

  it('keeps the From name from becoming a second address or a header', () => {
    expect(emailFromName('Clínica "Centro" <spam@evil.test>, otra')).toBe('Clínica Centro spam@evil.test otra')
    expect(emailFromName('Ana\r\nBcc: someone@evil.test')).toBe('Ana Bcc: someone@evil.test')
    expect(emailFromName('')).toBe('QuiroFlow')
    expect(emailFromName(null)).toBe('QuiroFlow')
    expect(emailFromName('x'.repeat(200))).toHaveLength(70)
  })

  it('takes one reply-to address and nothing else', () => {
    expect(emailReplyToAddress(' hola@clinica.test ')).toBe('hola@clinica.test')
    expect(emailReplyToAddress('a@b.test, c@d.test')).toBeNull()
    expect(emailReplyToAddress('a@b.test\nBcc: c@d.test')).toBeNull()
    expect(emailReplyToAddress('')).toBeNull()
  })
})

describe('New merge fields', () => {
  const lucia = { firstName: 'Lucía', lastName: 'Ferrer', email: 'lucia@example.test' }
  const now = new Date('2026-11-29T10:00:00Z')

  it('says how long since their last visit, in calendar months', () => {
    expect(timeSinceLastVisit('2026-07-29T09:00:00Z', 'es', now)).toBe('4 meses')
    expect(timeSinceLastVisit('2026-07-30T09:00:00Z', 'es', now)).toBe('3 meses')
    expect(timeSinceLastVisit('2026-07-29T09:00:00Z', 'en', now)).toBe('4 months')
    expect(timeSinceLastVisit('2026-11-26T09:00:00Z', 'es', now)).toBe('3 días')
    expect(timeSinceLastVisit('2026-11-29T08:00:00Z', 'es', now)).toBe('1 día')
    expect(timeSinceLastVisit('2026-11-01T09:00:00Z', 'es', now)).toBe('4 semanas')
    expect(timeSinceLastVisit('2025-11-29T09:00:00Z', 'es', now)).toBe('1 año')
    expect(timeSinceLastVisit('2024-08-10T09:00:00Z', 'es', now)).toBe('2 años y 3 meses')
    expect(timeSinceLastVisit('2025-10-01T09:00:00Z', 'en', now)).toBe('1 year and 1 month')
    expect(timeSinceLastVisit('not a date', 'es', now)).toBe('')
  })

  it('is empty for someone who has never completed a visit', () => {
    expect(automationFieldValue(lucia, 'time_since_last_visit', {})).toBe('')
  })

  it('names their usual practitioner and who saw them last, or the clinic when nobody', () => {
    const ctx = { usualPractitionerName: 'Ana Martín', lastPractitionerName: 'Pablo Ruiz', clinicName: 'Clínica Demo' }
    expect(automationFieldValue(lucia, 'usual_practitioner_name', ctx)).toBe('Ana Martín')
    expect(automationFieldValue(lucia, 'last_practitioner_name', ctx)).toBe('Pablo Ruiz')
    expect(automationFieldValue(lucia, 'usual_practitioner_name', { clinicName: 'Clínica Demo' })).toBe('Clínica Demo')
    expect(automationFieldValue(lucia, 'last_practitioner_name', { clinicName: 'Clínica Demo' })).toBe('Clínica Demo')
  })

  it('links to the app in both stores, on one line', () => {
    const links = automationFieldValue(lucia, 'app_links', {})
    expect(links).toContain(playStoreUrl())
    if (appStoreUrl()) expect(links).toContain(appStoreUrl()!)
    expect(links).not.toContain('\n')
  })

  it('is offered to WhatsApp variables and emails, with an example for previews and tests', () => {
    for (const key of ['time_since_last_visit', 'usual_practitioner_name', 'last_practitioner_name', 'app_links']) {
      expect(VARIABLE_SOURCES.some((v) => v.value === key)).toBe(true)
      expect(EMAIL_MERGE_FIELDS.some((v) => v.value === key)).toBe(true)
      expect(mergeFieldSample(key)).not.toMatch(/^\[/)
    }
    expect(mergeFieldSample('time_since_last_visit', 'en')).toBe('4 months')
  })

  it('fills a test send with the example when there is no visit behind it', () => {
    expect(automationFieldValue(lucia, 'time_since_last_visit', { samples: true })).toBe('4 meses')
  })
})

describe('Email block: app buttons', () => {
  const design: EmailDesign = { version: 1, blocks: [newEmailBlock('app_buttons')] }

  it('links each store button to the app listing', () => {
    const html = emailDesignHtml(design)
    expect(html).toContain(playStoreUrl())
    expect(html).toContain('Google Play')
    if (appStoreUrl()) expect(html).toContain(appStoreUrl()!.replace(/&/g, '&amp;'))
    expect(html).toContain('Disponible en')
  })

  it('speaks the email language', () => {
    expect(emailDesignHtml(design, { language: 'en' })).toContain('Get it on')
  })

  it('counts as something to send', () => {
    expect(emailDesignHasContent(design)).toBe(true)
  })
})
