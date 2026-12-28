import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { googleUrl } from '~/server/utils/googleBusiness'
import { googleAdsAccounts, googleAdsCustomerId, googleAdsMonth, googleAdsProblem, monthDays, type GoogleAdsAccount, type GoogleAdsMonth } from '~/utils/googleAds'

// A clinic's Google Ads account: connecting it, and reading what a month cost
// and how many conversions Google counted.
//
// Reading only. Google has one scope for Ads and no read-only version of it,
// so the token COULD change campaigns: nothing in this app may send Google Ads
// anything but a search. It lives in account_secrets, where no member of the
// clinic can read it.
//
// There is no developer token. Google retired them on 9 Sep 2026: what a
// project may do is decided by the Google Cloud project the OAuth client
// belongs to. Until that project has at least Explorer access, every live ad
// account is refused (googleAdsProblem calls that 'not_approved').

const SCOPE = 'https://www.googleapis.com/auth/adwords'
const HOST = 'googleads.googleapis.com'
// Google keeps a major version for about a year; v26 goes in November 2027.
const VERSION = 'v26'
const STATE_TTL_MS = 15 * 60 * 1000
const TIMEOUT_MS = 15_000

/** Holds the state of the connection this browser started; see googleAdsState. */
export const GOOGLE_ADS_STATE_COOKIE = 'google_ads_connect_state'

export function googleAdsConfigured(): boolean {
  const config = useRuntimeConfig()
  return Boolean(config.googleAdsClientId && config.googleAdsClientSecret)
}

function redirectUri(origin: string): string {
  return `${origin}/api/google-ads/callback`
}

// The state names the clinic and is signed, because Google sends the browser
// back without the staff session. It is also left in a cookie and compared on
// the way back: signed alone, one clinic could send its own link to somebody
// else, and that person's ad account would end up connected to the sender.
// The purpose is part of what is signed, so a state made for Google Business
// is not accepted here even if both use the same OAuth client.
function sign(payload: string): string {
  return createHmac('sha256', useRuntimeConfig().googleAdsClientSecret).update(`google-ads:${payload}`).digest('base64url')
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function googleAdsState(accountId: string): string {
  const payload = Buffer.from(JSON.stringify({ a: accountId, t: Date.now(), n: randomBytes(12).toString('hex') })).toString('base64url')
  return `${payload}.${sign(payload)}`
}

/** The clinic that started this connection in this browser, or null. */
export function readGoogleAdsState(state: string, cookie: string | undefined): string | null {
  if (!cookie || !same(state, cookie)) return null
  const [payload, signature] = state.split('.')
  if (!payload || !signature || !same(sign(payload), signature)) return null
  try {
    const { a, t } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return typeof a === 'string' && typeof t === 'number' && Date.now() - t <= STATE_TTL_MS ? a : null
  } catch {
    return null
  }
}

export function googleAdsConsentUrl(origin: string, state: string): string {
  const url = new URL(googleUrl('accounts.google.com', '/o/oauth2/v2/auth'))
  url.search = new URLSearchParams({
    client_id: useRuntimeConfig().googleAdsClientId,
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: SCOPE,
    // A refresh token only comes with a consent screen; select_account because
    // the ads are often under another Google user than the one signed in.
    access_type: 'offline',
    prompt: 'consent select_account',
    state,
  }).toString()
  return url.toString()
}

function tokenRequest<T>(params: Record<string, string>): Promise<T> {
  const config = useRuntimeConfig()
  return $fetch<T>(googleUrl('oauth2.googleapis.com', '/token'), {
    method: 'POST',
    timeout: TIMEOUT_MS,
    body: new URLSearchParams({ client_id: config.googleAdsClientId, client_secret: config.googleAdsClientSecret, ...params }),
  }) as Promise<T>
}

/** The refresh token for a code, or null when Google gave none or the ads permission was not granted. */
export async function exchangeGoogleAdsCode(origin: string, code: string): Promise<string | null> {
  const answer = await tokenRequest<{ refresh_token?: string; scope?: string }>({ code, redirect_uri: redirectUri(origin), grant_type: 'authorization_code' })
  if (!answer.scope?.split(' ').includes(SCOPE)) return null
  return answer.refresh_token ?? null
}

/** A fresh access token for this clinic, or null when it has not connected. */
export async function googleAdsAccessToken(service: SupabaseClient<Database>, accountId: string): Promise<string | null> {
  const refreshToken = await getAccountSecret(service, accountId, 'google_ads_refresh_token')
  if (!refreshToken) return null
  return (await tokenRequest<{ access_token: string }>({ refresh_token: refreshToken, grant_type: 'refresh_token' })).access_token
}

async function search<Row>(accessToken: string, customerId: string, loginCustomerId: string | null, query: string): Promise<Row[]> {
  const rows: Row[] = []
  let pageToken: string | undefined
  // 10,000 rows a page; the cap is only there so a loop Google never ends cannot hold the request open.
  for (let pages = 0; pages < 5; pages++) {
    const page: { results?: Row[]; nextPageToken?: string } = await $fetch(googleUrl(HOST, `/${VERSION}/customers/${customerId}/googleAds:search`), {
      method: 'POST',
      timeout: TIMEOUT_MS,
      headers: { Authorization: `Bearer ${accessToken}`, ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}) },
      body: { query, ...(pageToken ? { pageToken } : {}) },
    })
    rows.push(...(page.results ?? []))
    pageToken = page.nextPageToken
    if (!pageToken) break
  }
  return rows
}

/**
 * Every ad account this Google user can read, including the ones an agency
 * manages. An account that cannot be read (closed, say) is skipped; only when
 * none of them answers is Google's reason thrown.
 */
export async function listGoogleAdsAccounts(accessToken: string): Promise<GoogleAdsAccount[]> {
  const { resourceNames = [] } = await $fetch<{ resourceNames?: string[] }>(googleUrl(HOST, `/${VERSION}/customers:listAccessibleCustomers`), {
    timeout: TIMEOUT_MS,
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const roots = resourceNames.map(googleAdsCustomerId).filter((id): id is string => id !== null)
  const answers = await Promise.allSettled(
    roots.map(async (rootId) => ({
      rootId,
      rows: await search<any>(
        accessToken,
        rootId,
        rootId,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.status = 'ENABLED'",
      ),
    })),
  )
  const read = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []))
  const refused = answers.find((a) => a.status === 'rejected')
  if (read.length === 0 && refused) throw (refused as PromiseRejectedResult).reason
  return googleAdsAccounts(read)
}

/** Which ad account a clinic chose, as stored on `accounts`. */
export interface GoogleAdsConnection {
  customerId: string
  loginCustomerId: string | null
}

/** What one month ("2026-12") cost and how many conversions Google counted, by the ad account's own calendar. */
export async function fetchGoogleAdsMonth(accessToken: string, to: GoogleAdsConnection, month: string): Promise<GoogleAdsMonth | null> {
  const { since, until } = monthDays(month)
  return googleAdsMonth(
    await search(accessToken, to.customerId, to.loginCustomerId, `SELECT customer.currency_code, metrics.cost_micros, metrics.conversions FROM customer WHERE segments.date BETWEEN '${since}' AND '${until}'`),
  )
}

/** Whether the chosen account can still be read. Throws Google's reason when not. */
export async function checkGoogleAdsAccount(accessToken: string, to: GoogleAdsConnection): Promise<void> {
  await search(accessToken, to.customerId, to.loginCustomerId, 'SELECT customer.id FROM customer LIMIT 1')
}

/** Google's refusal as a 502 that carries which kind it is, for the panel to word; the detail goes to the log. */
export function googleAdsFailure(where: string, err: unknown) {
  const { problem, detail } = googleAdsProblem(err)
  console.error(`[google-ads] ${where}:`, detail)
  return createError({ statusCode: 502, statusMessage: 'Google Ads could not be read.', data: { problem } })
}
