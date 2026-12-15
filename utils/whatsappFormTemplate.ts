// The WhatsApp template a patient's form goes out in when it cannot go as a
// plain message.
//
// A form sent from the patient's record (DocsTab, "Enviar un formulario")
// went only as free text: a sentence and the link. WhatsApp refuses free text
// to anyone who has not written to the clinic in the last 24 hours, so a
// first visit booked weeks ago -- the patient the forms are most often for --
// could not be sent one at all. The desk saw "More than 24h since this patient
// last messaged you" and nothing it could do about it from there.
//
// So past the window the form goes in this template instead: QuiroFlow's own,
// one per language, submitted to the clinic's WhatsApp Business Account the
// first time it is needed. It names the form in its text ({{2}}) and its
// button opens the patient's own copy (/doc/<token>), so the one template
// carries any form.
//
// It is not one of the clinic's templates and is kept out of the pickers
// (GET /api/whatsapp/templates): sent from the Inbox it would have no copy of
// a form to open, and Meta would be sent the sample link instead.
//
// A plain module (no Nuxt auto-imports) so the unit tests can pin what Meta
// is asked to approve.

import { FORM_BUTTON_PATH, type TemplateDraft } from '~/utils/whatsappTemplateDraft'

/** Meta's name for it. Fixed: it is how QuiroFlow finds it again at the clinic's Business Account. */
export const FORM_SEND_TEMPLATE_NAME = 'quiroflow_formulario'

/** The languages a form is written in (DocsTab's patientMessage), each its own template at Meta. */
export const FORM_SEND_TEMPLATE_LANGUAGES = ['es', 'en', 'fr', 'ca'] as const
export type FormSendTemplateLanguage = (typeof FORM_SEND_TEMPLATE_LANGUAGES)[number]

/** Sent to patients in the form's language: not interface text. */
const COPY: Record<FormSendTemplateLanguage, { body: string; button: string; exampleForm: string }> = {
  es: {
    body: 'Hola {{1}}, te enviamos «{{2}}» para que lo rellenes. Son un par de minutos, desde el móvil.',
    button: 'Rellenar',
    exampleForm: 'Historial de salud',
  },
  en: {
    body: 'Hi {{1}}, we are sending you "{{2}}" to fill in. It takes a couple of minutes, from your phone.',
    button: 'Fill in',
    exampleForm: 'Health history',
  },
  fr: {
    body: 'Bonjour {{1}}, nous vous envoyons « {{2}} » à remplir. Cela prend quelques minutes, depuis votre téléphone.',
    button: 'Remplir',
    exampleForm: 'Antécédents médicaux',
  },
  ca: {
    body: "Hola {{1}}, t'enviem «{{2}}» perquè l'omplis. Són un parell de minuts, des del mòbil.",
    button: 'Omplir',
    exampleForm: 'Historial de salut',
  },
}

/** Whether a template name is this one, in any language. */
export function isFormSendTemplate(name: string | null | undefined): boolean {
  return name === FORM_SEND_TEMPLATE_NAME
}

/** The template's language for a form in `docLanguage`: its own when there is one, Spanish otherwise. */
export function formSendTemplateLanguage(docLanguage: string | null | undefined): FormSendTemplateLanguage {
  return (FORM_SEND_TEMPLATE_LANGUAGES as readonly string[]).includes(docLanguage ?? '') ? (docLanguage as FormSendTemplateLanguage) : 'es'
}

/**
 * The draft submitted to Meta. The button is a link ending in the patient's
 * own copy of the form, `<origin>/doc/{{1}}` -- the same path every form link
 * opens -- so `origin` has to be where patients open forms: the app the desk
 * is using when it is first needed.
 */
export function formSendTemplateDraft(language: FormSendTemplateLanguage, origin: string): TemplateDraft {
  const copy = COPY[language]
  return {
    name: FORM_SEND_TEMPLATE_NAME,
    language,
    category: 'UTILITY',
    header: 'none',
    body: copy.body,
    examples: ['Laura', copy.exampleForm],
    footer: '',
    buttons: [
      {
        kind: 'url',
        text: copy.button,
        url: `${origin.replace(/\/+$/, '')}${FORM_BUTTON_PATH}`,
        dynamic: true,
        example: 'ejemplo',
      },
    ],
  }
}

/** A blank Meta will not take empty: the first name, or a wave when the record has none. */
export function formSendFirstName(firstName: string | null | undefined): string {
  return (firstName ?? '').trim() || '👋'
}

/**
 * The components of one send: the first name and the form's title in the
 * text, the patient's own copy at the end of the button's link.
 */
export function formSendComponents(firstName: string | null | undefined, title: string, token: string): Record<string, unknown>[] {
  return [
    {
      type: 'body',
      parameters: [
        { type: 'text', text: formSendFirstName(firstName) },
        { type: 'text', text: title.trim() || '—' },
      ],
    },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] },
  ]
}

/** What the patient reads, for the thread: the Inbox shows a template by the text it was sent with. */
export function formSendPreview(language: FormSendTemplateLanguage, firstName: string | null | undefined, title: string): string {
  return COPY[language].body.replace('{{1}}', formSendFirstName(firstName)).replace('{{2}}', title.trim() || '—')
}
