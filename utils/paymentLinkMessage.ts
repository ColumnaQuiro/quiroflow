// The WhatsApp that carries a payment link for one receipt: "Send payment
// link" in a patient's Money tab.
//
// It goes with an approved template, so it reaches a patient who has not
// written in the last 24 hours. The template is found by its name
// (PAYMENT_LINK_TEMPLATE), as the deposit ones are, and its blanks are
// filled by position: first name, what the link is for, the link, the clinic.
// A template under this name that names the clinic in its own words has only
// the first three.
//
// Pure, with relative imports only: the app auto-imports this directory too.

import type { AccountRegion } from './money'
import { regionalLocale } from './uiLanguage'
import { deskSms } from './smsText'
import { valuesInSlots } from './whatsappTemplateSlots'

export const PAYMENT_LINK_TEMPLATE = 'enlace_de_pago_o_tarjeta'

/** Sent to patients in their language: not interface text. */
export const PAYMENT_LINK_WORDING = {
  body: {
    es: 'Hola {{1}}, te escribimos de {{4}}. Con este enlace seguro puedes {{2}}: {{3}}\nSi tienes cualquier duda, responde a este mensaje.',
    en: 'Hi {{1}}, this is {{4}}. With this secure link you can {{2}}: {{3}}\nIf you have any questions, just reply to this message.',
  },
}

/** Why the link can only be copied. The first three are the clinic's, the rest are about this patient. */
export type PaymentLinkBlocker = 'not_connected' | 'no_template' | 'unreachable' | 'minor' | 'no_phone' | 'bad_phone'

export interface PaymentLinkFacts {
  firstName: string
  clinicName: string
  receiptNumber: string
  /** When the receipt is for a visit. */
  visitAt: string | null
  timeZone: string
  /** Already written: "45,00 €". */
  amount: string
  link: string
  region?: AccountRegion
}

/** "pagar tu visita del 29 de diciembre, 45,00 €", in the template's own language. */
export function paymentLinkPurpose(facts: PaymentLinkFacts, templateLanguage: string): string {
  const spanish = templateLanguage.split('_')[0] === 'es'
  if (!facts.visitAt) return spanish ? `pagar el recibo ${facts.receiptNumber}, ${facts.amount}` : `pay receipt ${facts.receiptNumber}, ${facts.amount}`
  const day = new Date(facts.visitAt).toLocaleDateString(regionalLocale(spanish ? 'es-ES' : 'en-GB', facts.region ?? 'eu'), { day: 'numeric', month: 'long', timeZone: facts.timeZone })
  return spanish ? `pagar tu visita del ${day}, ${facts.amount}` : `pay for your visit on ${day}, ${facts.amount}`
}

/**
 * The template's {{n}}, by position. Null when its blanks are not the ones
 * above: a clinic's own template that happens to have this name would go out
 * with the link in the wrong place, or be refused by Meta.
 */
export function paymentLinkVariables(bodyText: string, facts: PaymentLinkFacts, templateLanguage: string, order?: number[] | null): string[] | null {
  const slots = new Set([...bodyText.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))
  const values = [facts.firstName, paymentLinkPurpose(facts, templateLanguage), facts.link, facts.clinicName]
  if (slots.size > values.length) return null
  for (let n = 1; n <= slots.size; n++) if (!slots.has(n)) return null
  // Any of them can be taken out but the link itself.
  const used = valuesInSlots(values, slots.size, order).map((v) => v ?? '')
  if (!used.includes(facts.link)) return null
  // Meta refuses a send with an empty blank (131008).
  return used.every((v) => v.trim()) ? used : null
}

/** By email, in their language: the words of the WhatsApp message. */
export function paymentLinkEmail(facts: PaymentLinkFacts, language: string | null | undefined): { subject: string; text: string } {
  const code = language?.toLowerCase().startsWith('en') ? 'en' : 'es'
  const values = [facts.firstName, paymentLinkPurpose(facts, code), facts.link, facts.clinicName]
  const text = paymentLinkText(PAYMENT_LINK_WORDING.body[code], values).replace(/^(Hola|Hi) ,/, '$1,')
  return { subject: code === 'en' ? `Payment link from ${facts.clinicName}` : `Enlace de pago de ${facts.clinicName}`, text }
}

/** By text: no name and no mention of the visit, which anybody could read on a locked screen. */
export function paymentLinkSms(facts: PaymentLinkFacts): string {
  return deskSms(facts.clinicName, `you can pay ${facts.amount} here: ${facts.link}`)
}

/** The message as the patient reads it. */
export function paymentLinkText(bodyText: string, variables: string[]): string {
  return bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => variables[Number(n) - 1] ?? whole)
}
