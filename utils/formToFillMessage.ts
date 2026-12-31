// What a patient reads when a form is sent to them to fill in, in the form's
// own language: a form sent in English should not arrive under a Spanish
// sentence. The same words the patient record's Docs tab sends
// (components/patients/DocsTab.vue patientMessage), for the one-screen
// checkout's "Pendiente" (CheckoutPending.vue), which sends the same forms.

import { deskSms } from './smsText'

export interface FormToFillMessage {
  subject: string
  greeting: string
  body: string
  /** greeting + body, for WhatsApp, which has no subject. */
  text: string
}

/** The line above an email a person sends: "Hi Megan," in the message's own language. */
export function emailGreeting(firstName: string | null | undefined, language: string | null | undefined): string {
  const name = firstName?.trim() ?? ''
  const hello = language?.startsWith('en') ? 'Hi' : language?.startsWith('fr') ? 'Bonjour' : 'Hola'
  return name ? `${hello} ${name},` : `${hello},`
}

/**
 * The same form as a text message. It sits on a locked screen for anybody to
 * read, so it does not name the form, and like every text it says who it is
 * from and how to stop them.
 */
export function formToFillSms(clinicName: string, link: string): string {
  return deskSms(clinicName, `please fill in this form: ${link}`)
}

export function formToFillMessage(doc: { title: string; language: string | null }, firstName: string | null | undefined, link: string): FormToFillMessage {
  const name = firstName?.trim() ?? ''
  const m = (() => {
    switch (doc.language) {
      case 'en':
        return { subject: `Form to fill in: ${doc.title}`, greeting: name ? `Hi ${name},` : 'Hi,', body: `We are sending you "${doc.title}" to fill in. It takes a couple of minutes, from your phone: ${link}` }
      case 'fr':
        return { subject: `Formulaire à remplir : ${doc.title}`, greeting: name ? `Bonjour ${name},` : 'Bonjour,', body: `Nous vous envoyons « ${doc.title} » à remplir. Cela prend quelques minutes, depuis votre téléphone : ${link}` }
      case 'ca':
        return { subject: `Formulari per omplir: ${doc.title}`, greeting: name ? `Hola ${name},` : 'Hola,', body: `T'enviem «${doc.title}» perquè l'omplis. Són un parell de minuts, des del mòbil: ${link}` }
      default:
        return { subject: `Formulario para rellenar: ${doc.title}`, greeting: name ? `Hola ${name},` : 'Hola,', body: `Te enviamos «${doc.title}» para que lo rellenes. Son un par de minutos, desde el móvil: ${link}` }
    }
  })()
  return { ...m, text: `${m.greeting}\n\n${m.body}` }
}

/** A document that asks the patient something: not blank, not only headings and text (the rule pending_forms counts by). */
export function docAsksSomething(fields: unknown): boolean {
  return (
    Array.isArray(fields) &&
    fields.some((f) => {
      const type = f && typeof f === 'object' ? (f as { type?: unknown }).type : undefined
      return typeof type === 'string' && type !== 'heading' && type !== 'text'
    })
  )
}
