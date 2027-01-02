// Amazon SES, for the clinics whose email must not pass through Resend or
// Brevo: neither signs a HIPAA business associate agreement, and SES is
// covered by the one QuiroFlow has with AWS. Which clinics go this way is
// NUXT_EMAIL_SES_REGIONS (server/utils/resend.ts, deliverEmail): empty sends
// nobody through SES, "us" the clinics in the United States, "us,eu" everyone.
//
// The domain is set up by hand in eu-west-1, not in CDK: the identity
// quiroflow.com with Easy DKIM (three CNAMEs <token>._domainkey in Netlify
// DNS) and MAIL FROM ses.quiroflow.com (MX feedback-smtp.eu-west-1.amazonses.com
// and SPF include:amazonses.com). The credentials are those of a role that can
// send as that identity and nothing else (quiroflow-prod-app-mail): the host
// refreshes them where AWS_CONFIG_FILE points (infra/docker/host).
//
// Opens, clicks, bounces and complaints come back through the configuration
// set named in NUXT_SES_CONFIGURATION_SET (infra/cdk/lib/email-stack.ts) to
// server/api/webhooks/ses.post.ts. Empty sends without one, and SES reports
// nothing. Naming one that does not exist makes SES refuse every email, so it
// is set after that stack is deployed.
//
// The message is sent raw, built here: SES's simple form cannot carry every
// header the app sets (List-Unsubscribe) together with attachments.

import type { SESv2Client } from '@aws-sdk/client-sesv2'

export interface SesMessage {
  fromName: string
  fromAddress: string
  to: string
  replyTo?: string | null
  subject: string
  html: string
  /** Already base64, as the Resend API takes them. */
  attachments?: { filename: string; content: string }[]
  headers?: Record<string, string>
}

/** Valid regions are the two accounts.region values. */
export function sesRegionsFrom(setting: unknown): Set<'us' | 'eu'> {
  const out = new Set<'us' | 'eu'>()
  for (const part of String(setting ?? '').split(',')) {
    const p = part.trim().toLowerCase()
    if (p === 'us' || p === 'eu') out.add(p)
  }
  return out
}

const CRLF = '\r\n'

function base64Lines(data: string | Buffer): string {
  const b64 = Buffer.isBuffer(data) ? data.toString('base64') : Buffer.from(data, 'utf8').toString('base64')
  return (b64.match(/.{1,76}/g) ?? ['']).join(CRLF)
}

/** One line of header text: no line breaks, so a value can never start a header of its own. */
function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

/**
 * Header text as RFC 2047 words when it is not plain ASCII, in pieces short
 * enough for a header line and never cut inside a character.
 */
export function encodeHeaderText(text: string): string {
  const value = oneLine(text)
  if (/^[\x20-\x7e]*$/.test(value)) return value
  const chars = [...value]
  const words: string[] = []
  for (let i = 0; i < chars.length; i += 12) {
    words.push(`=?UTF-8?B?${Buffer.from(chars.slice(i, i + 12).join(''), 'utf8').toString('base64')}?=`)
  }
  return words.join(`${CRLF} `)
}

function addressHeader(name: string, address: string): string {
  const n = oneLine(name).replace(/["\\]/g, '')
  return /^[\x20-\x7e]*$/.test(n) ? `"${n}" <${address}>` : `${encodeHeaderText(n)} <${address}>`
}

const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  csv: 'text/csv',
  ics: 'text/calendar',
  txt: 'text/plain',
  html: 'text/html',
  pkpass: 'application/vnd.apple.pkpass',
}

function contentTypeOf(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  return CONTENT_TYPES[ext] ?? 'application/octet-stream'
}

/** The headers the app may add: a plain name, and none that this file writes itself. */
const OWN_HEADERS = /^(from|to|cc|bcc|reply-to|subject|mime-version|content-.*|date|message-id|return-path|sender)$/i

/** The whole message, as SES's raw form takes it. `boundary` is fixed only in tests. */
export function buildMimeMessage(message: SesMessage, boundary = `qf-${crypto.randomUUID()}`): string {
  const head: string[] = [
    `From: ${addressHeader(message.fromName, message.fromAddress)}`,
    `To: ${oneLine(message.to)}`,
    ...(message.replyTo ? [`Reply-To: ${oneLine(message.replyTo)}`] : []),
    `Subject: ${encodeHeaderText(message.subject)}`,
    'MIME-Version: 1.0',
  ]
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    if (/^[A-Za-z0-9-]+$/.test(name) && !OWN_HEADERS.test(name)) head.push(`${name}: ${encodeHeaderText(value)}`)
  }
  const htmlPart = ['Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(message.html)]
  const attachments = message.attachments ?? []
  if (attachments.length === 0) return [...head, ...htmlPart, ''].join(CRLF)

  const parts = [[...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', 'This is a multi-part message in MIME format.'].join(CRLF)]
  parts.push([`--${boundary}`, ...htmlPart].join(CRLF))
  for (const a of attachments) {
    const name = encodeHeaderText(a.filename.replace(/["\\]/g, ''))
    parts.push(
      [
        `--${boundary}`,
        `Content-Type: ${contentTypeOf(a.filename)}; name="${name}"`,
        `Content-Disposition: attachment; filename="${name}"`,
        'Content-Transfer-Encoding: base64',
        '',
        base64Lines(Buffer.from(a.content, 'base64')),
      ].join(CRLF),
    )
  }
  parts.push(`--${boundary}--`, '')
  return parts.join(CRLF)
}

/**
 * SES takes 14 emails a second from the whole account and refuses the rest.
 * Campaigns send five at a time from several crons, in the one process the
 * app runs as, so sends are spaced here to stay under it with some to spare.
 */
export const SES_SEND_SPACING_MS = 100
let nextSendAt = 0

/** How long this send waits for its turn. */
export function sesSendDelay(now = Date.now()): number {
  const at = Math.max(now, nextSendAt)
  nextSendAt = at + SES_SEND_SPACING_MS
  return at - now
}

let client: SESv2Client | null = null

/**
 * Sends one message through SES. The id comes back as "ses:<id>" so it is
 * never mistaken for a Resend message by the delivery webhook. Throws what
 * the SDK throws.
 */
export async function sendViaSes(message: SesMessage): Promise<{ id: string | null }> {
  // Loaded here rather than at the top: see CLAUDE.md on server/utils imports.
  const { SESv2Client, SendEmailCommand } = await import('@aws-sdk/client-sesv2')
  client ??= new SESv2Client({ region: process.env.AWS_REGION || 'eu-west-1' })
  const configurationSet = String(useRuntimeConfig().sesConfigurationSet ?? '').trim()
  const delay = sesSendDelay()
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
  const out = await client.send(
    new SendEmailCommand({
      ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
      Destination: { ToAddresses: [message.to] },
      Content: { Raw: { Data: Buffer.from(buildMimeMessage(message), 'utf8') } },
    }),
  )
  return { id: out.MessageId ? `ses:${out.MessageId}` : null }
}
