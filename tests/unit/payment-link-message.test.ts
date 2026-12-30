import { describe, expect, it } from 'vitest'
import { PAYMENT_LINK_WORDING, paymentLinkPurpose, paymentLinkText, paymentLinkVariables, type PaymentLinkFacts } from '../../utils/paymentLinkMessage'

const facts: PaymentLinkFacts = {
  firstName: 'Marta',
  clinicName: 'Clínica Demo',
  receiptNumber: 'INV-2041',
  visitAt: '2026-12-29T17:00:00Z',
  timeZone: 'Europe/Madrid',
  amount: '45,00 €',
  link: 'https://app.example/api/pay/abc',
}

describe('The WhatsApp with a payment link', () => {
  it('says which visit, how much, and carries the link', () => {
    const vars = paymentLinkVariables(PAYMENT_LINK_WORDING.body.es, facts, 'es')!
    expect(paymentLinkText(PAYMENT_LINK_WORDING.body.es, vars)).toBe(
      'Hola Marta, te escribimos de Clínica Demo. Con este enlace seguro puedes pagar tu visita del 29 de diciembre, 45,00 €: https://app.example/api/pay/abc\nSi tienes cualquier duda, responde a este mensaje.',
    )
    expect(paymentLinkPurpose(facts, 'en_US')).toBe('pay for your visit on 29 December, 45,00 €')
  })

  it('takes the day on the clinic’s clock, not the server’s', () => {
    expect(paymentLinkPurpose({ ...facts, visitAt: '2026-12-29T23:30:00Z' }, 'es')).toContain('30 de diciembre')
  })

  it('names the receipt when it is not for a visit', () => {
    expect(paymentLinkPurpose({ ...facts, visitAt: null }, 'es')).toBe('pagar el recibo INV-2041, 45,00 €')
    expect(paymentLinkPurpose({ ...facts, visitAt: null }, 'en')).toBe('pay receipt INV-2041, 45,00 €')
  })

  it('fills a template that names the clinic in its own words', () => {
    expect(paymentLinkVariables('Hola {{1}}, puedes {{2}}: {{3}} Gracias.', facts, 'es')).toEqual(['Marta', 'pagar tu visita del 29 de diciembre, 45,00 €', facts.link])
  })

  it('refuses a template with other blanks, or a value Meta would refuse', () => {
    expect(paymentLinkVariables('Hola {{1}}, paga aquí: {{2}}.', facts, 'es')).toBeNull()
    // The same two blanks, once the clinic took the purpose and its name out.
    expect(paymentLinkVariables('Hola {{1}}, paga aquí: {{2}}.', facts, 'es', [1, 3])).toEqual([facts.firstName, facts.link])
    expect(paymentLinkVariables('{{1}} {{2}} {{3}} {{4}} {{5}}', facts, 'es')).toBeNull()
    expect(paymentLinkVariables('Hola {{1}} {{2}} {{4}}', facts, 'es')).toBeNull()
    expect(paymentLinkVariables(PAYMENT_LINK_WORDING.body.es, { ...facts, firstName: ' ' }, 'es')).toBeNull()
  })
})
