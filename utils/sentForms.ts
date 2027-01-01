// Reports > Sent forms: what each status is called, and the history of one
// form. Pure and with relative imports only: the staff app uses it too.
import type { DocField } from './docFields'
import { isEmptyDocAnswer, visibleDocFields } from './docVisibility'

export type SentFormStatus = 'pending' | 'opened' | 'started' | 'completed' | 'cancelled'
export type SentFormChannel = 'whatsapp' | 'sms' | 'email' | 'link' | 'unknown'

export const SENT_FORM_STATUSES: SentFormStatus[] = ['pending', 'opened', 'started', 'completed', 'cancelled']

type Say = (en: string, es: string) => string

/** Still open: it can be sent again, or cancelled. */
export function sentFormIsLive(status: string): boolean {
  return status !== 'completed' && status !== 'cancelled'
}

export function sentFormStatusLabel(status: string, t: Say): string {
  if (status === 'cancelled') return t('Cancelled', 'Cancelado')
  if (status === 'completed') return t('Completed', 'Completado')
  if (status === 'started') return t('Half done', 'A medias')
  return status === 'opened' ? t('Seen', 'Visto') : t('Pending', 'Pendiente')
}

/** The same, as the name of a tab over many forms. */
export function sentFormStatusTab(status: SentFormStatus, t: Say): string {
  if (status === 'cancelled') return t('Cancelled', 'Cancelados')
  if (status === 'completed') return t('Completed', 'Completados')
  if (status === 'started') return t('Half done', 'A medias')
  return status === 'opened' ? t('Seen', 'Vistos') : t('Pending', 'Pendientes')
}

/** Only what the desk has to act on is coloured. */
export function sentFormTone(status: string): 'warning' | 'neutral' {
  return status === 'pending' ? 'warning' : 'neutral'
}

export function sentFormChannelLabel(channel: string, t: Say): string {
  if (channel === 'whatsapp') return 'WhatsApp'
  if (channel === 'sms') return t('Text message', 'SMS')
  if (channel === 'email') return t('Email', 'Correo')
  return channel === 'link' ? t('Link copied', 'Enlace copiado') : t('No data', 'Sin dato')
}

/** How many of the questions showing have an answer. */
export function docAnswerProgress(fields: unknown): { answered: number; total: number } {
  const all = (Array.isArray(fields) ? fields : []) as DocField[]
  const asked = visibleDocFields(all).filter((f) => f.type !== 'heading' && f.type !== 'text')
  return { answered: asked.filter((f) => !isEmptyDocAnswer(f.value)).length, total: asked.length }
}

export interface SentFormSend {
  channel: string
  sent_at: string
  automatic: boolean
  sender: string | null
  rule: string | null
}
export interface SentFormHistory {
  sends: SentFormSend[]
  first_opened_at: string | null
  started_at: string | null
  completed_at: string | null
  /** The patient sent it themselves, rather than staff marking it done. */
  completedByPatient: boolean
  cancelled_at: string | null
  cancelledBy: string | null
  fields: unknown
}
export interface SentFormEvent {
  what: string
  who: string | null
  at: string
}

/** What happened to one form, oldest first. */
export function sentFormEvents(form: SentFormHistory, t: Say): SentFormEvent[] {
  const events: SentFormEvent[] = form.sends.map((s) => ({
    what:
      s.channel === 'whatsapp' ? t('Sent by WhatsApp', 'Enviado por WhatsApp')
      : s.channel === 'sms' ? t('Sent by text message', 'Enviado por SMS')
      : s.channel === 'email' ? t('Sent by email', 'Enviado por correo')
      : s.channel === 'link' ? t('Link copied', 'Enlace copiado')
      : t('Created', 'Creado'),
    who: s.automatic ? (s.rule ? t(`Automation “${s.rule}”`, `Automatización «${s.rule}»`) : t('Automation', 'Automatización')) : s.sender,
    at: s.sent_at,
  }))
  if (form.first_opened_at) events.push({ what: t('Seen', 'Visto'), who: t('First opened', 'Primera apertura'), at: form.first_opened_at })
  if (form.started_at) {
    // The count is of now: once the form is finished it says nothing.
    const { answered, total } = docAnswerProgress(form.fields)
    events.push({ what: t('Half done', 'A medias'), who: form.completed_at ? null : t(`${answered} of ${total} answers`, `${answered} de ${total} respuestas`), at: form.started_at })
  }
  if (form.completed_at) events.push({ what: t('Completed', 'Completado'), who: form.completedByPatient ? t('By the patient', 'Por el paciente') : null, at: form.completed_at })
  if (form.cancelled_at) events.push({ what: t('Cancelled', 'Cancelado'), who: form.cancelledBy, at: form.cancelled_at })
  return events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
}
