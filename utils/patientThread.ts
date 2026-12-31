// The messages exchanged with one patient, WhatsApp and email in one thread,
// oldest first: a message that failed on WhatsApp and went by email instead
// is one conversation, not two. Read by the record on the web
// (components/patients/CommunicationsTab.vue) and in the app.
type T = (en: string, es: string) => string

export interface PatientThreadMessage {
  id: string
  direction: string
  purpose: string | null
  template_name: string | null
  status: string
  error_code: string | null
  error_message: string | null
  body_preview: string | null
  created_at: string
  /** Which way the message went out. */
  channel: 'whatsapp' | 'sms' | 'email'
}

export interface ThreadEmailRow {
  id: string
  subject: string | null
  sent_at: string | null
  delivered_at: string | null
  bounced_at: string | null
  failed_at: string | null
  failure_reason: string | null
  first_opened_at: string | null
  dry_run: boolean | null
}

export function patientThread(messages: (Omit<PatientThreadMessage, 'channel'> & { channel?: string | null })[], emails: ThreadEmailRow[], t: T): PatientThreadMessage[] {
  const emailRows: PatientThreadMessage[] = emails.map((e) => ({
    id: e.id,
    direction: 'outbound',
    purpose: null,
    template_name: null,
    // Mapped onto the same five states the ticks already speak, so email
    // does not need a second vocabulary for the same four facts.
    // A test-mode rule records the email instead of sending it, and says so
    // in the same words a test-mode WhatsApp does.
    status: e.dry_run ? 'would_send' : e.failed_at || e.bounced_at ? 'failed' : e.first_opened_at ? 'read' : e.delivered_at ? 'delivered' : 'sent',
    error_code: null,
    error_message: e.failure_reason ?? (e.bounced_at ? t('The address bounced.', 'La dirección rebotó.') : null),
    body_preview: e.subject,
    created_at: e.sent_at ?? new Date().toISOString(),
    channel: 'email',
  }))
  return [...messages.map((m) => ({ ...m, channel: m.channel === 'sms' ? ('sms' as const) : ('whatsapp' as const) })), ...emailRows].sort((a, b) => a.created_at.localeCompare(b.created_at))
}

export const isInboundMessage = (m: Pick<PatientThreadMessage, 'direction' | 'status'>) => m.direction === 'inbound' || m.status === 'received'

export function deliveryStatusLabel(status: string, t: T): string {
  switch (status) {
    case 'sent':
      return t('Sent', 'Enviado')
    case 'delivered':
      return t('Delivered', 'Entregado')
    case 'read':
      return t('Read', 'Leído')
    case 'failed':
      return t('Failed', 'Fallido')
    case 'received':
      return t('Received', 'Recibido')
    case 'would_send':
      return t('Not sent: test mode', 'No enviado: modo de prueba')
    default:
      return status
  }
}
