import type { Tables } from '~/types/database.types'
import type { ExistingTemplate } from '~/utils/whatsappTemplateDraft'
import { DEFAULT_TEMPLATES, type DefaultTemplate } from '~/utils/whatsappDefaultTemplates'

// What Settings › Mensajes reads to say how each message QuiroFlow sends on
// its own stands: the account's columns for it, Meta's list of templates, and
// the state of its WhatsApp template in words a clinic can act on.

/** The account columns Settings › Mensajes reads and writes. */
export const AUTO_MESSAGE_COLUMNS = [
  'whatsapp_phone_number_id',
  'whatsapp_business_account_id',
  'appointment_confirmation_enabled',
  'appointment_confirmation_channels',
  'email_confirmation_subject',
  'email_confirmation_body',
  'appointment_reminder_enabled',
  'appointment_reminder_channels',
  'appointment_reminder_days_before',
  'email_reminder_subject',
  'email_reminder_body',
  'online_booking_notify_email',
  'online_booking_notify_whatsapp',
  'new_lead_notify_email',
  'new_lead_notify_whatsapp',
  'whatsapp_confirmation_template_name',
  'whatsapp_confirmation_template_language',
  'whatsapp_reminder_template_name',
  'whatsapp_reminder_template_language',
  'whatsapp_recall_template_name',
  'whatsapp_recall_template_language',
  'whatsapp_invoice_template_name',
  'whatsapp_invoice_template_language',
  'online_booking_notify_whatsapp_template_name',
  'online_booking_notify_whatsapp_template_language',
  'new_lead_notify_whatsapp_template_name',
  'new_lead_notify_whatsapp_template_language',
] as const

export type AutoMessageAccount = Partial<Pick<Tables<'accounts'>, (typeof AUTO_MESSAGE_COLUMNS)[number]>>

/** A template as GET /api/whatsapp/templates lists it. */
export type ListedTemplate = ExistingTemplate & { rejectedReason?: string | null }

export type AutoMessageTemplateState = 'missing' | 'unchosen' | 'approved' | 'review' | 'rejected' | 'not_at_meta' | 'unknown'

/** The template a message is sent with: the chosen one, or QuiroFlow's own for the deposits, which have no column. */
export function autoMessageTemplateName(d: DefaultTemplate, account: AutoMessageAccount): string {
  return d.columns ? (account[d.columns.name] ?? '').trim() : d.name
}

export function autoMessageState(d: DefaultTemplate, account: AutoMessageAccount, templates: ListedTemplate[], inReview: ListedTemplate[], loaded: boolean): AutoMessageTemplateState {
  const name = autoMessageTemplateName(d, account)
  if (!loaded) return 'unknown'
  // Nothing chosen, but a template under QuiroFlow's own name is at Meta.
  if (!name) return templates.some((x) => x.name === d.name) ? 'unchosen' : 'missing'
  if (templates.some((x) => x.name === name)) return 'approved'
  const review = inReview.filter((x) => x.name === name)
  if (review.some((x) => x.status === 'REJECTED' || x.status === 'DISABLED')) return 'rejected'
  if (review.length) return 'review'
  // Our own name, not at Meta: never sent (or deleted). Someone else's name
  // not at Meta is the clinic's own mistake, said as such.
  return name === d.name ? 'missing' : 'not_at_meta'
}

/** "recordatorio_cita" as a person would write it: "Recordatorio cita". */
export function humanTemplateName(name: string): string {
  const words = name.replace(/_/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name
}

/** What uses each template of the clinic's own, by name: messages here, automations and campaigns. */
export interface TemplateUses {
  messages: string[]
  automations: number
  campaigns: number
}

/** The messages of Settings › Mensajes that use a template, by name, with their titles. */
export function messagesUsingTemplates(account: AutoMessageAccount): Map<string, DefaultTemplate[]> {
  const out = new Map<string, DefaultTemplate[]>()
  for (const d of DEFAULT_TEMPLATES) {
    const name = autoMessageTemplateName(d, account)
    if (!name) continue
    out.set(name, [...(out.get(name) ?? []), d])
  }
  return out
}
