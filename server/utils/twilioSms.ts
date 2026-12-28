import { createHmac, timingSafeEqual } from 'node:crypto'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { H3Event } from 'h3'
import type { Database } from '~/types/database.types'

// Twilio, spoken to over its REST API: sending a text, and proving that a
// request to our two webhooks is really Twilio's.
//
// One Twilio account, QuiroFlow's, for every clinic; the clinic is the number
// (sms_connections). Unset, no text is ever sent and both webhooks refuse
// everything.

/** The network's answers that mean "this phone said STOP". */
export const OPTED_OUT_CODES = new Set(['21610', '30630'])

export interface TwilioSendResult {
  sid: string | null
  segments: number | null
  /** Set when it did not go. */
  errorCode: string | null
  errorMessage: string | null
}

function twilioConfig() {
  const config = useRuntimeConfig()
  return {
    accountSid: String(config.twilioAccountSid ?? '').trim(),
    authToken: String(config.twilioAuthToken ?? '').trim(),
    baseUrl: String(config.twilioApiBaseUrl || 'https://api.twilio.com').replace(/\/$/, ''),
    origin: String(config.twilioWebhookOrigin || 'https://app.quiroflow.com').replace(/\/$/, ''),
  }
}

export function twilioConfigured(): boolean {
  const { accountSid, authToken } = twilioConfig()
  return Boolean(accountSid && authToken)
}

const basicAuth = (sid: string, token: string) => `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`

/** Sends one text. Never throws: what went wrong is in the result. `from` and `to` with their "+". */
export async function sendTwilioSms(message: { from: string; to: string; body: string }): Promise<TwilioSendResult> {
  const { accountSid, authToken, baseUrl, origin } = twilioConfig()
  if (!accountSid || !authToken) return { sid: null, segments: null, errorCode: null, errorMessage: 'Text messages are not set up on this server' }
  try {
    const response = await $fetch<{ sid?: string; num_segments?: string | number | null; error_code?: number | null; error_message?: string | null }>(
      `${baseUrl}/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: 'POST',
        headers: { Authorization: basicAuth(accountSid, authToken), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ From: message.from, To: message.to, Body: message.body, StatusCallback: `${origin}/api/sms/status` }).toString(),
        // Never sent twice: a request that timed out may have gone.
        retry: 0,
        timeout: 15_000,
      },
    )
    return {
      sid: response.sid ?? null,
      segments: Number(response.num_segments) || null,
      errorCode: response.error_code != null ? String(response.error_code) : null,
      errorMessage: response.error_code != null ? (response.error_message ?? 'The text was not sent') : null,
    }
  } catch (err) {
    const data = (err as { data?: { code?: number; message?: string } })?.data
    return { sid: null, segments: null, errorCode: data?.code != null ? String(data.code) : null, errorMessage: data?.message ?? 'The text could not be sent' }
  }
}

/**
 * Twilio's signature of a request: the address it was told to call, followed
 * by every parameter's name and value in name order, under the auth token.
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const signed = Object.keys(params).sort().reduce((text, name) => text + name + params[name], url)
  return createHmac('sha1', authToken).update(Buffer.from(signed, 'utf-8')).digest('base64')
}

/**
 * The parameters of a genuine Twilio request; anything else is refused.
 *
 * The address signed is the one configured, not the one this request says it
 * came to: that is what Twilio signed, and it leaves nothing to a Host header.
 */
export async function readTwilioRequest(event: H3Event, path: string): Promise<Record<string, string>> {
  const { accountSid, authToken, origin } = twilioConfig()
  const given = getHeader(event, 'x-twilio-signature') ?? ''
  if (!accountSid || !authToken || !given) throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  const params: Record<string, string> = {}
  for (const [name, value] of new URLSearchParams((await readRawBody(event)) ?? '')) params[name] = value
  const expected = Buffer.from(twilioSignature(authToken, `${origin}${path}`, params))
  const presented = Buffer.from(given)
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  if (params.AccountSid !== accountSid) throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  return params
}

/** A photo or file somebody texted. Twilio keeps it behind the account's own login. */
export async function downloadTwilioMedia(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const { accountSid, authToken, baseUrl } = twilioConfig()
  if (new URL(url).origin !== new URL(baseUrl).origin) throw new Error('Not a Twilio address')
  // It answers with a redirect to where the file is; fetch leaves the login
  // behind when the redirect goes to another host.
  const response = await fetch(url, { headers: { Authorization: basicAuth(accountSid, authToken) }, signal: AbortSignal.timeout(20_000) })
  if (!response.ok) throw new Error(`Twilio media answered ${response.status}`)
  return { buffer: Buffer.from(await response.arrayBuffer()), mimeType: response.headers.get('content-type')?.split(';')[0]?.trim() || 'application/octet-stream' }
}

/** The clinic that has this number, if any. */
export async function smsConnectionByNumber(event: H3Event, phoneNumber: string) {
  const { data, error } = await serverSupabaseServiceRole<Database>(event)
    .from('sms_connections')
    .select('account_id, phone_number, status, accounts(name)')
    .eq('phone_number', phoneNumber)
    .maybeSingle()
  // A clinic we could not read is not a clinic we do not have.
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not read the number' })
  return data
}
