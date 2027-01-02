import { createVerify } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { automationEvent } from './automationEngine'

// Delivery events from Amazon SES (server/api/webhooks/ses.post.ts). SES
// publishes them to an SNS topic (infra/cdk/lib/email-stack.ts), and SNS posts
// each one here, signed with a certificate of its own.
//
// A valid signature only says that SNS sent it: anyone with an AWS account can
// have SNS post to this address. That it is OUR topic is the TopicArn, which
// the signature covers, so both are checked.

export interface SnsMessage {
  Type: string
  MessageId: string
  TopicArn: string
  Message: string
  Timestamp: string
  Subject?: string
  Token?: string
  SubscribeURL?: string
  SignatureVersion: string
  Signature: string
  SigningCertURL: string
}

export type SnsVerification = { ok: true } | { ok: false; reason: string }

/** SNS retries for up to an hour (email-stack.ts) with the first attempt's timestamp. */
const TOLERANCE_MS = 2 * 60 * 60_000

/** The fields SNS signs, in the order it signs them. */
function signedText(message: SnsMessage): string {
  const fields =
    message.Type === 'Notification'
      ? (['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'] as const)
      : (['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'] as const)
  return fields
    .filter((name) => message[name] !== undefined && message[name] !== null)
    .map((name) => `${name}\n${message[name]}\n`)
    .join('')
}

/** SNS's own host in the topic's Region: the only one a certificate or a confirmation link may be on. */
function snsOrigin(topicArn: string): string {
  return `https://sns.${topicArn.split(':')[3]}.amazonaws.com`
}

const certificates = new Map<string, string>()

/** Throws when it cannot be downloaded, which is worth SNS trying again. */
async function signingCertificate(url: string): Promise<string> {
  const cached = certificates.get(url)
  if (cached) return cached
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`SNS's signing certificate answered ${response.status}`)
  const pem = await response.text()
  certificates.set(url, pem)
  return pem
}

/** Whether SNS sent this, from `topicArn`, recently. Only SignatureVersion 2 (SHA-256), which the topic is set to. */
export async function verifySnsMessage(message: SnsMessage, topicArn: string, certificate = signingCertificate): Promise<SnsVerification> {
  if (!topicArn) return { ok: false, reason: 'NUXT_SES_EVENTS_TOPIC_ARN is not set' }
  if (message?.TopicArn !== topicArn) return { ok: false, reason: 'not our topic' }
  if (message.SignatureVersion !== '2' || typeof message.Signature !== 'string') return { ok: false, reason: 'not signed with version 2' }
  const age = Math.abs(Date.now() - Date.parse(message.Timestamp))
  if (!(age <= TOLERANCE_MS)) return { ok: false, reason: 'timestamp outside tolerance' }

  const origin = snsOrigin(topicArn)
  const url = String(message.SigningCertURL)
  if (!url.startsWith(`${origin}/`) || !/^\/SimpleNotificationService-[A-Za-z0-9]+\.pem$/.test(url.slice(origin.length))) {
    return { ok: false, reason: 'certificate is not from SNS' }
  }
  const pem = await certificate(url)
  const genuine = createVerify('RSA-SHA256').update(signedText(message), 'utf8').verify(pem, message.Signature, 'base64')
  return genuine ? { ok: true } : { ok: false, reason: 'signature does not match' }
}

/** Accepts a subscription of our own topic, already verified. Throws when SNS does not take it. */
export async function confirmSnsSubscription(message: SnsMessage): Promise<void> {
  const url = String(message.SubscribeURL)
  if (!url.startsWith(`${snsOrigin(message.TopicArn)}/`)) throw new Error('The confirmation link is not on SNS')
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`SNS answered ${response.status} to the confirmation`)
}

export interface SesDeliveryEvent {
  /** As sendViaSes returns it, and email_messages keeps it. */
  messageId: string
  type: 'email.delivered' | 'email.opened' | 'email.clicked' | 'email.bounced' | 'email.complained' | 'email.failed'
  occurredAt: string
  detail: string | null
}

/**
 * An SES event under the name Resend gives it, which is what
 * record_email_event and the automations know. Null for one that changes
 * nothing: a send, a delay, or a soft bounce that may be an auto-reply.
 */
export function sesDeliveryEvent(event: Record<string, any> | null): SesDeliveryEvent | null {
  const id = event?.mail?.messageId
  if (typeof id !== 'string' || !id) return null
  const as = (type: SesDeliveryEvent['type'], part: Record<string, any> | undefined, detail: string | null = null): SesDeliveryEvent => ({
    messageId: `ses:${id}`,
    type,
    occurredAt: part?.timestamp ?? event!.mail.timestamp ?? new Date().toISOString(),
    detail,
  })

  switch (event!.eventType) {
    case 'Delivery':
      return as('email.delivered', event!.delivery)
    case 'Open':
      return as('email.opened', event!.open)
    case 'Click':
      return as('email.clicked', event!.click)
    case 'Complaint':
      return as('email.complained', event!.complaint)
    case 'Reject':
      return as('email.failed', event!.reject, event!.reject?.reason ?? 'Rejected')
    case 'Bounce': {
      const { bounceType, bounceSubType } = event!.bounce ?? {}
      // Includes an address on SES's suppression list, which SES accepts and
      // then reports as a permanent bounce without trying it.
      if (bounceType === 'Permanent') return as('email.bounced', event!.bounce, 'Permanent')
      // SES has given up by now, so the email did not arrive, but the address
      // is good: failed, not bounced. "General" is also what an out-of-office
      // reply to a delivered email looks like, so it says nothing.
      if (bounceType === 'Transient' && bounceSubType && bounceSubType !== 'General') return as('email.failed', event!.bounce, bounceSubType)
      return null
    }
    default:
      return null
  }
}

/** Records one event, and wakes an automation waiting for an open or a click. Throws on a database failure. */
export async function recordSesEvent(supabase: SupabaseClient<Database>, event: SesDeliveryEvent, origin: string): Promise<boolean> {
  const { data: matched, error } = await supabase.rpc('record_email_event', {
    p_provider_message_id: event.messageId,
    p_event: event.type,
    p_occurred_at: event.occurredAt,
    p_detail: event.detail ?? undefined,
  })
  if (error) throw new Error(error.message)
  if (matched !== true) return false

  if (event.type === 'email.opened' || event.type === 'email.clicked') {
    const { data: email } = await supabase
      .from('email_messages')
      .select('account_id, patient_id, lead_id')
      .eq('provider_message_id', event.messageId)
      .maybeSingle()
    if (email && (email.patient_id || email.lead_id)) {
      await automationEvent(supabase, email.account_id, { patientId: email.patient_id, leadId: email.lead_id }, event.type, origin)
    }
  }
  return true
}
