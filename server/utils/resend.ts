// Every email QuiroFlow sends goes through deliverEmail(). Resend is the
// primary provider. Brevo takes over once Resend's day is used up or it refuses with 429:
// the free plan stops at 100 emails a day, and a Monday with a weekly recall
// campaign plus the day's appointment reminders reached it on 26 Oct 2026,
// after which nothing went out -- confirmations and reminders included --
// until the next day. Brevo's free plan allows 300 a day, so the two together
// give ~400 without paying for either.
//
// The fallback is inert until NUXT_BREVO_API_KEY is set. It must be a Brevo
// account of QuiroFlow's own (hola@quiroflow.com) with quiroflow.com
// authenticated there, or Brevo refuses the sender.
//
// Delivery events (opens, clicks, bounces) only arrive for Resend sends: the
// webhook in server/api/webhooks/resend.post.ts matches on Resend's id. A
// Brevo send is recorded with a "brevo:" id so it is counted as sent and is
// never mistaken for a Resend message.
//
// Every send is also counted against the day's email budget (emailBudget.ts),
// and a send made inside a campaign's scope first takes a slot from it: with
// none left it throws EmailDeferred and the automation run waits for
// tomorrow, rather than failing three times and stopping.
import { alertOps, writePlatformStatus } from './opsAlert'
import { sendViaSes, sesRegionsFrom } from './sesEmail'
import { serviceSupabase } from './serviceSupabase'
import { accountRegion } from '~/utils/money'
import {
  EmailDeferred,
  claimBulkEmail,
  currentEmailScope,
  deferralRetryAt,
  markProviderExhausted,
  observeResendDailyUsage,
  recordEmailSent,
  releaseBulkEmail,
  resendSpentToday,
  type EmailProvider,
} from './emailBudget'

export interface ResendAttachment {
  filename: string
  content: string // base64
}

export interface OutgoingEmail {
  to: string
  subject: string
  html: string
  attachments?: ResendAttachment[]
  headers?: Record<string, string>
  /**
   * The name the inbox shows beside the address: the clinic's, a
   * practitioner's, or one the step sets. The address itself is always ours
   * (FROM_EMAIL): it is the domain Resend and Brevo have verified, and a
   * clinic's own address on it would fail SPF/DKIM and land in spam.
   * Unset is "QuiroFlow", as every email was before.
   */
  fromName?: string | null
  /** Where a reply goes -- the clinic's own inbox, since nobody reads notifications@. */
  replyTo?: string | null
  /**
   * The clinic the email is for. It decides the provider: a clinic in a
   * region listed in NUXT_EMAIL_SES_REGIONS sends through Amazon SES
   * (sesEmail.ts). Inside an automation's scope the scope's account is used
   * when this is unset. Unset everywhere is QuiroFlow's own mail -- alerts,
   * sign-up notices -- which goes as before.
   */
  accountId?: string | null
}

export class EmailSendError extends Error {
  constructor(
    message: string,
    readonly provider: EmailProvider,
    options?: { cause?: unknown; quota?: boolean; unavailable?: boolean; refusedUs?: boolean },
  ) {
    super(message, options)
    this.quota = options?.quota ?? false
    this.refusedUs = options?.refusedUs ?? false
    this.unavailable = this.refusedUs || (options?.unavailable ?? false)
  }

  /** Refused on the provider's quota: the same email will go through once it resets. */
  readonly quota: boolean

  /** The provider is failing, whatever the email: the same one may go through later. */
  readonly unavailable: boolean

  /** It is QuiroFlow's account the provider refuses, until a person fixes it there. */
  readonly refusedUs: boolean
}

const FROM_NAME = 'QuiroFlow'
export const FROM_EMAIL = 'notifications@quiroflow.com'

/**
 * A display name safe to put in a From header: no quotes, angle brackets,
 * commas or line breaks (any of which would let the text be read as a second
 * address, or a header of its own), and short enough that a mail client shows
 * it whole. Empty falls back to QuiroFlow.
 */
export function emailFromName(name: string | null | undefined): string {
  const clean = String(name ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/["<>,;\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 70)
    .trim()
  return clean || FROM_NAME
}

/** A reply-to address, or null when it is not one: never a list, never a header injection. */
export function emailReplyToAddress(address: string | null | undefined): string | null {
  const a = String(address ?? '').trim()
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(a) && a.length <= 254 ? a : null
}

/** The From header: our address under the name the email goes out as. */
function fromHeader(email: OutgoingEmail): string {
  return `"${emailFromName(email.fromName)}" <${FROM_EMAIL}>`
}

async function sendViaResend(apiKey: string, email: OutgoingEmail): Promise<{ ok: true; id: string | null } | { ok: false; status: number; detail: string; name: string | null }> {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: fromHeader(email),
      to: email.to,
      ...(emailReplyToAddress(email.replyTo) ? { reply_to: emailReplyToAddress(email.replyTo) } : {}),
      subject: email.subject,
      html: email.html,
      ...(email.attachments ? { attachments: email.attachments } : {}),
      ...(email.headers ? { headers: email.headers } : {}),
    }),
  })
  await recordResendQuota(response)
  if (!response.ok) {
    const text = await response.text()
    // Resend answers a refusal with {name, message}; the status alone says
    // nothing a person can act on.
    let detail = text
    let name: string | null = null
    try {
      const body = JSON.parse(text) as { message?: string; name?: string }
      detail = body.message || body.name || text
      name = body.name ?? null
    } catch {
      // Not JSON: the raw text is the most useful thing to show.
    }
    return { ok: false, status: response.status, detail, name }
  }
  // The mail has already gone by here, so a body that will not parse must not
  // turn a successful send into a failure.
  try {
    const body = (await response.json()) as { id?: string }
    return { ok: true, id: body?.id ?? null }
  } catch {
    return { ok: true, id: null }
  }
}

// Resend reports what has been used, not what is left, and only on its own
// responses: x-resend-daily-quota (sent to free-plan accounts only, whose cap
// is 100 a day) and x-resend-monthly-quota. Recorded from every send so the
// admin panel can show where the month stands without an API of its own.
// Neither header carries the limit, so it is inferred: a daily header means
// the free plan, 100 a day and 3,000 a month.
const RESEND_FREE_DAILY = 100
const RESEND_FREE_MONTHLY = 3000

async function recordResendQuota(response: Response) {
  try {
    const daily = Number.parseInt(response.headers.get('x-resend-daily-quota') ?? '', 10)
    const monthly = Number.parseInt(response.headers.get('x-resend-monthly-quota') ?? '', 10)
    if (!Number.isFinite(daily) && !Number.isFinite(monthly)) return
    const freePlan = Number.isFinite(daily)
    if (freePlan) await observeResendDailyUsage(daily)
    await writePlatformStatus('resend.quota', {
      observed_at: new Date().toISOString(),
      daily_used: Number.isFinite(daily) ? daily : null,
      monthly_used: Number.isFinite(monthly) ? monthly : null,
      daily_limit: freePlan ? RESEND_FREE_DAILY : null,
      monthly_limit: freePlan ? RESEND_FREE_MONTHLY : null,
    })
    if (freePlan && Number.isFinite(monthly) && monthly >= RESEND_FREE_MONTHLY * 0.8) {
      await alertOps(
        'resend-monthly-80',
        `Resend: ${monthly} of ${RESEND_FREE_MONTHLY} emails used this month`,
        [
          `QuiroFlow has sent ${monthly} of the ${RESEND_FREE_MONTHLY} emails Resend's free plan allows this month.`,
          'Past the limit Resend refuses everything until the month turns over, and only the Brevo fallback (if configured) keeps email going.',
        ],
        72,
      )
    }
  } catch (e: any) {
    console.error('[email] could not record the Resend quota', e?.message ?? e)
  }
}

/**
 * How a Brevo message is keyed in email_messages.provider_message_id. The send
 * API returns the id wrapped in angle brackets ("<…@smtp-relay.mailin.fr>")
 * and the webhook may or may not, so both sides strip them here and the
 * "brevo:" prefix keeps it from ever colliding with a Resend id.
 */
export function brevoMessageKey(messageId: string): string {
  return `brevo:${messageId.trim().replace(/^</, '').replace(/>$/, '')}`
}

async function sendViaBrevo(apiKey: string, senderEmail: string, email: OutgoingEmail): Promise<{ id: string | null }> {
  const request = {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: emailFromName(email.fromName), email: senderEmail },
      to: [{ email: email.to }],
      ...(emailReplyToAddress(email.replyTo) ? { replyTo: { email: emailReplyToAddress(email.replyTo) } } : {}),
      subject: email.subject,
      htmlContent: email.html,
      ...(email.attachments ? { attachment: email.attachments.map((a) => ({ name: a.filename, content: a.content })) } : {}),
      ...(email.headers ? { headers: email.headers } : {}),
    }),
  }
  let response: Response
  try {
    response = await fetch('https://api.brevo.com/v3/smtp/email', request)
  } catch (e: any) {
    throw new EmailSendError(`Brevo could not be reached: ${e?.message ?? e}`, 'brevo', { cause: e, unavailable: true })
  }
  if (!response.ok) {
    const text = await response.text()
    let detail = text
    let code = ''
    try {
      const body = JSON.parse(text) as { message?: string; code?: string }
      detail = body.message || text
      code = body.code ?? ''
    } catch {
      // Not JSON: the raw text is the most useful thing to show.
    }
    throw new EmailSendError(`Brevo rejected the email: ${detail}`, 'brevo', { 
      quota: brevoRefusedOnQuota(response.status, code, detail),
      refusedUs: brevoRefusedUs(response.status, detail),
      unavailable: response.status >= 500,
    })
  }
  try {
    const body = (await response.json()) as { messageId?: string }
    return { id: body?.messageId ? brevoMessageKey(body.messageId) : null }
  } catch {
    return { id: null }
  }
}

/**
 * Whether Resend's refusal was its daily or monthly quota, as opposed to its
 * per-second rate limit, which also answers 429 but is over in a second.
 */
export function resendRefusedOnQuota(status: number, name: string | null, detail: string): boolean {
  if (status !== 429) return false
  if (name === 'daily_quota_exceeded' || name === 'monthly_quota_exceeded') return true
  return /quota/i.test(detail)
}

/**
 * Whether Brevo's refusal was running out of sends. Its documentation does not
 * say how the free plan's daily limit is refused -- only that the transactional
 * endpoint answers 400 with a code, among them not_enough_credits -- so this
 * takes any refusal that is about credits or a limit, and 402 and 429 too.
 */
export function brevoRefusedOnQuota(status: number, code: string, detail: string): boolean {
  if (status === 402 || status === 429) return true
  if (/not_enough_credits|insufficient/i.test(code)) return true
  return /credit|quota|daily\b.*\blimit|sending limit/i.test(detail)
}

/**
 * Whether Brevo's refusal is about QuiroFlow's account rather than the email:
 * a bad key, or a server whose IP is not on the account's authorised list.
 * Every email will be refused the same way until a person fixes it there.
 */
export function brevoRefusedUs(status: number, detail: string): boolean {
  return status === 401 || status === 403 || /unrecogni[sz]ed IP/i.test(detail)
}

/**
 * Sends through Brevo in Resend's place. When Brevo cannot send at all it is
 * marked as worth nothing more today, so campaigns stop counting on its 300,
 * and whoever runs the platform is told: on 2 Jan 2027 it refused every
 * email because the server's IP was not authorised, while the alert said
 * Brevo was sending.
 */
async function sendInsteadViaBrevo(brevoKey: string, brevoSender: string, email: OutgoingEmail): Promise<{ id: string | null; provider: EmailProvider }> {
  try {
    return { ...(await sendViaBrevo(brevoKey, brevoSender, email)), provider: 'brevo' }
  } catch (e) {
    if (e instanceof EmailSendError && (e.unavailable || e.quota)) {
      if (e.quota || e.refusedUs) await markProviderExhausted('brevo')
      await alertOps(
        'brevo-down',
        'Email is not going out: Resend is used up and Brevo is refusing',
        [
          e.message,
          'Confirmations and reminders may fail until this is fixed or Resend\'s quota resets at 00:00 UTC. Campaigns wait on their own.',
          'If it names an IP address, authorise it in Brevo under Security > Authorised IPs.',
        ],
        6,
      )
    }
    throw e
  }
}

/**
 * Sends one email through Resend, or through Brevo (when its key is set) once
 * Resend's day is used up or it answers 429 (quota, or its per-second rate
 * limit). Resend is not asked past its daily limit, because it accepts some
 * of those and never sends them (resendDaySpent). The exception is a
 * transactional email Brevo could not take: Resend may still send it, and
 * that beats not trying.
 *
 * Any other Resend refusal is NOT retried elsewhere: an unverified domain or a
 * suppressed address would fail the same way on Brevo, and hiding it behind a
 * second provider only makes it harder to see. Throws EmailSendError.
 */
async function sendWithFallback(email: OutgoingEmail): Promise<{ id: string | null; provider: EmailProvider }> {
  const config = useRuntimeConfig()
  const brevoKey = config.brevoApiKey as string | undefined
  const brevoSender = (config.brevoSenderEmail as string | undefined) || FROM_EMAIL

  if (!config.resendApiKey) {
    if (brevoKey) return { ...(await sendViaBrevo(brevoKey, brevoSender, email)), provider: 'brevo' }
    throw new EmailSendError('Email sending is not configured (missing RESEND_API_KEY)', 'resend')
  }

  let brevoError: EmailSendError | null = null
  if (brevoKey) {
    const spent = await resendSpentToday()
    if (spent !== 'no') {
      try {
        return await sendInsteadViaBrevo(brevoKey, brevoSender, email)
      } catch (e) {
        const brevoCannot = e instanceof EmailSendError && (e.unavailable || e.quota)
        if (!brevoCannot || spent === 'refused' || currentEmailScope()?.kind === 'bulk') throw e
        brevoError = e
      }
    }
  }

  const first = await sendViaResend(config.resendApiKey, email)
  if (first.ok) return { id: first.id, provider: 'resend' }
  const resendQuota = resendRefusedOnQuota(first.status, first.name, first.detail)
  if (resendQuota) await markProviderExhausted('resend')
  // Brevo has already had its turn at this one.
  if (first.status === 429 && brevoError) throw brevoError

  if (first.status === 429 && brevoKey) {
    console.warn(`[email] Resend refused with 429 (${first.detail}); sending through Brevo instead`)
    const sent = await sendInsteadViaBrevo(brevoKey, brevoSender, email)
    // Only now is it true that Brevo is sending.
    if (resendQuota) {
      await alertOps(
        'resend-quota',
        'Resend refused an email on quota: Brevo is sending instead',
        [
          `Resend answered 429: ${first.detail}`,
          'Emails are going out through Brevo (300 a day on its free plan) until Resend\'s quota resets.',
          'The admin panel\'s Platform page shows what is left.',
        ],
        12,
      )
    }
    return sent
  }
  if (first.status === 429) {
    await alertOps(
      'resend-quota',
      'Resend refused an email on quota and there is no fallback',
      [
        `Resend answered 429: ${first.detail}`,
        'Nothing is going out by email -- confirmations and reminders included -- until the quota resets. Set NUXT_BREVO_API_KEY for a fallback, or move Resend to a paid plan.',
        'The admin panel\'s Platform page shows what is left.',
      ],
      12,
    )
  }
  throw new EmailSendError(`Resend rejected the email: ${first.detail}`, 'resend', { quota: resendQuota })
}

/**
 * Sends one email -- see sendWithFallback for the providers -- and counts it
 * against the day's budget.
 *
 * Inside a campaign's scope (emailBudget.withEmailScope, kind 'bulk') it takes
 * a slot first, and throws EmailDeferred instead of sending when there is
 * none. Inside any scope, a refusal on quota from every provider throws
 * EmailDeferred too: the run that sent it waits for the reset instead of
 * spending its attempts on a refusal that cannot change until then. Outside a
 * scope -- a person pressing Send, a reminder cron -- it behaves exactly as it
 * always did and throws EmailSendError.
 */
export async function deliverEmail(email: OutgoingEmail): Promise<{ id: string | null; provider: EmailProvider }> {
  const scope = currentEmailScope()
  // SES first, and never a fallback from it: an email that must not pass
  // through Resend or Brevo fails rather than going there. It takes no slot
  // of the daily budget, which is Resend's and Brevo's.
  if (await sendsThroughSes(email.accountId ?? scope?.accountId ?? null)) {
    try {
      const { id } = await sendViaSes({
        fromName: emailFromName(email.fromName),
        fromAddress: FROM_EMAIL,
        to: email.to,
        replyTo: emailReplyToAddress(email.replyTo),
        subject: email.subject,
        html: email.html,
        attachments: email.attachments,
        headers: email.headers,
      })
      return { id, provider: 'ses' }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
      throw new EmailSendError(`Amazon SES rejected the email: ${detail}`, 'ses', { cause: e })
    }
  }
  const bulk = scope?.kind === 'bulk'
  if (bulk) {
    const claim = await claimBulkEmail(scope.accountId)
    if (claim !== 'ok') throw new EmailDeferred(claim, deferralRetryAt(claim))
  }
  let sent: { id: string | null; provider: EmailProvider }
  try {
    sent = await sendWithFallback(email)
  } catch (e) {
    if (bulk) await releaseBulkEmail(scope.accountId)
    if (e instanceof EmailSendError && e.quota) {
      await markProviderExhausted(e.provider)
      if (scope) throw new EmailDeferred('quota', deferralRetryAt('quota'))
    }
    // A campaign waits out a provider that is down instead of spending its
    // three attempts on it. Asking again takes a new slot, and by then Brevo's
    // share is no longer counted if it refuses us (sendInsteadViaBrevo).
    if (bulk && e instanceof EmailSendError && e.unavailable) throw new EmailDeferred('provider', deferralRetryAt('provider'))
    throw e
  }
  await recordEmailSent(sent.provider, bulk ? 'bulk' : 'transactional')
  return sent
}

/**
 * Whether this clinic's email goes through Amazon SES: its region
 * (accounts.region) is listed in NUXT_EMAIL_SES_REGIONS. A region that cannot
 * be read counts as listed when SES is on at all, so a failed read never
 * sends a US clinic's patient email through a provider without a BAA.
 */
async function sendsThroughSes(accountId: string | null): Promise<boolean> {
  const regions = sesRegionsFrom(useRuntimeConfig().emailSesRegions)
  if (regions.size === 0 || !accountId) return false
  const service = serviceSupabase()
  if (!service) return true
  const { data, error } = await service.from('accounts').select('region').eq('id', accountId).maybeSingle()
  if (error || !data) {
    console.error('[email] could not read the clinic\'s region; sending through SES', error?.message ?? 'no account')
    return true
  }
  return regions.has(accountRegion((data as { region?: string | null }).region))
}

/**
 * Returns the provider's id for the message, so a caller can record it in
 * email_messages and have the delivery webhook find the row again. Callers
 * that only care whether it threw can keep ignoring the return.
 */
export async function sendResendEmail(options: { to: string; subject: string; html: string; attachments?: ResendAttachment[]; accountId?: string | null }): Promise<{ id: string | null }> {
  try {
    const { id } = await deliverEmail(options)
    return { id }
  } catch (e: any) {
    const missingConfig = /not configured/.test(e?.message ?? '')
    throw createError({ statusCode: missingConfig ? 500 : 502, statusMessage: e?.message ?? 'Email error' })
  }
}
