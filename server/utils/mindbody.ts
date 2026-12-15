import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'

// Reading a clinic out of Mindbody, through its Public API v6:
// https://developers.mindbodyonline.com/PublicDocumentation/V6
//
// Three things open it:
//
//   * QuiroFlow's own developer key (Api-Key), one for every clinic, from the
//     environment (NUXT_MINDBODY_API_KEY). Never stored per account.
//   * The clinic's site id (SiteId), and the site owner's approval: Mindbody
//     only lets a developer read a site whose owner has opened the activation
//     link GET /site/activationcode hands out. Until then every request for
//     that site answers DeniedAccess.
//   * A staff login of that site, exchanged for a user token
//     (POST /usertoken/issue). Client and sales data need it: without one,
//     client/clients answers with no clients at all rather than an error.
//
// Until Mindbody approves QuiroFlow's developer account for live access, the
// only site it can read is Mindbody's sandbox, -99.
//
// Mindbody bills a developer per call past 5,000 a month, so the import reads
// site-wide lists page by page and asks per client only for the clients it is
// bringing (server/utils/mindbodyImportJob.ts). Requests are spaced, and a 429
// or a 5xx waits and tries again.

type Admin = SupabaseClient<Database>

export const MINDBODY_API = 'https://api.mindbodyonline.com/public/v6'
/** Mindbody's sandbox site, the only one readable before live access is approved. */
export const MINDBODY_SANDBOX_SITE = '-99'
/** The most a page can hold. */
export const MINDBODY_PAGE = 200

export interface MindbodyConnection { apiKey: string; siteId: string; username: string; password: string }

export class MindbodyError extends Error {
  constructor(message: string, readonly statusCode = 502, readonly activationLink: string | null = null) { super(message) }
}

/** The site id from what was pasted: digits, with a minus for the sandbox. */
export function mindbodySiteId(input: string): string | null {
  const s = input.trim().replace(/^site\s*id\s*:?\s*/i, '')
  return /^-?\d{1,9}$/.test(s) ? String(Number(s)) : null
}

/** QuiroFlow's developer key, from the environment. Empty when it is not configured. */
export function mindbodyApiKey(): string {
  return String(useRuntimeConfig().mindbodyApiKey ?? '').trim()
}

export async function mindbodySavedConnection(admin: Admin, accountId: string, apiKey = mindbodyApiKey()): Promise<MindbodyConnection | null> {
  const [siteId, username, password] = await Promise.all([
    getAccountSecret(admin, accountId, 'mindbody_site_id'),
    getAccountSecret(admin, accountId, 'mindbody_username'),
    getAccountSecret(admin, accountId, 'mindbody_password'),
  ])
  return siteId && username && password ? { apiKey, siteId, username, password } : null
}

// One function's requests, at most one every SPACING_MS.
const SPACING_MS = 120
let nextSlot = 0
async function slot() {
  const now = Date.now()
  const at = Math.max(now, nextSlot)
  nextSlot = at + SPACING_MS
  if (at > now) await new Promise((r) => setTimeout(r, at - now))
}

const ATTEMPTS = 4
const TIMEOUT_MS = 30_000

/** Mindbody's own words for a refusal: `{ Error: { Message, Code } }`. */
function said(body: unknown): { message: string; code: string } {
  const e = (body as { Error?: { Message?: string; Code?: string } } | null)?.Error
  return { message: (e?.Message ?? '').trim(), code: (e?.Code ?? '').trim() }
}

/** Why Mindbody refused, in words a clinic can act on. */
export function mindbodyRefusal(status: number, path: string, body: unknown, siteId: string): MindbodyError {
  const { message, code } = said(body)
  if (/invalid api key/i.test(message)) {
    return new MindbodyError('QuiroFlow\'s Mindbody developer key was refused. This is on QuiroFlow\'s side, not the clinic\'s: contact QuiroFlow.', 400)
  }
  if (/approve your developer account for live access/i.test(message)) {
    return new MindbodyError(`Mindbody has not yet approved QuiroFlow for live sites, so only its sandbox (site ${MINDBODY_SANDBOX_SITE}) can be read. Mindbody takes up to 30 days; try again once QuiroFlow tells you it is approved.`, 400)
  }
  if (/do not have access to the site/i.test(message)) {
    return new MindbodyError(`Mindbody has not let QuiroFlow into site ${siteId} yet: the site's owner has to open Mindbody's activation link and approve QuiroFlow.`, 400)
  }
  if (/staff identity authentication failed|invalid (user)?name or password|invalid credentials/i.test(message)) {
    return new MindbodyError('Mindbody refused the staff login: check the username and password of a staff member of this site.', 400)
  }
  if (/invalid user token/i.test(message)) {
    return new MindbodyError('Mindbody refused the staff login\'s session. Save the connection again.', 400)
  }
  if (status === 404) return new MindbodyError(`Mindbody has no ${path.split('?')[0]} for site ${siteId}. Check the site id.`, 400)
  return new MindbodyError(`Mindbody answered ${status}${message ? `: ${message}` : code ? `: ${code}` : ''}`, status >= 500 || status === 429 ? 502 : 400)
}

// A user token lasts a day; one per site and login, kept while the function is warm.
const tokens = new Map<string, { token: string; until: number }>()
const tokenKey = (c: MindbodyConnection) => `${c.siteId}|${c.username}`

async function send(conn: MindbodyConnection, path: string, init: { method?: string; body?: unknown; token?: string | null }): Promise<Response> {
  if (!conn.apiKey) throw new MindbodyError('Mindbody is not set up on this QuiroFlow server (NUXT_MINDBODY_API_KEY). Contact QuiroFlow.', 400)
  for (let attempt = 1; ; attempt++) {
    await slot()
    try {
      return await fetch(MINDBODY_API + path, {
        method: init.method ?? 'GET',
        headers: {
          'Api-Key': conn.apiKey,
          SiteId: conn.siteId,
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.token ? { Authorization: init.token } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (e) {
      if (attempt >= ATTEMPTS) throw new MindbodyError(`Mindbody did not answer (${(e as Error).message})`, 504)
      await new Promise((r) => setTimeout(r, 1000 * attempt))
    }
  }
}

/** The staff login's user token, issued once and kept until shortly before it runs out. */
export async function mindbodyUserToken(conn: MindbodyConnection, fresh = false): Promise<string> {
  const kept = tokens.get(tokenKey(conn))
  if (kept && !fresh && kept.until > Date.now()) return kept.token
  const res = await send(conn, '/usertoken/issue', { method: 'POST', body: { Username: conn.username, Password: conn.password } })
  const body = await res.json().catch(() => null) as { AccessToken?: string; Expires?: string } | null
  if (!res.ok || !body?.AccessToken) throw mindbodyRefusal(res.status, '/usertoken/issue', body, conn.siteId)
  const expires = Date.parse(body.Expires ?? '')
  tokens.set(tokenKey(conn), { token: body.AccessToken, until: Number.isFinite(expires) ? expires - 10 * 60_000 : Date.now() + 6 * 3600_000 })
  return body.AccessToken
}

/** Forgets every kept user token (for tests). */
export function forgetMindbodyTokens() { tokens.clear() }

/**
 * One GET. A rate limit, a timeout or Mindbody having a moment is tried
 * again after a pause; a refusal is not, and says why (a MindbodyError with a
 * 4xx, which ends an import job rather than being retried). A user token
 * refused mid-import is issued again once.
 */
export async function mindbodyGet<T>(conn: MindbodyConnection, path: string, params: Record<string, string | number | boolean | undefined> = {}, opts: { staff?: boolean } = { staff: true }): Promise<T> {
  const query = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') query.set(k, String(v))
  const full = query.size ? `${path}?${query}` : path
  let reissued = false
  for (let attempt = 1; ; attempt++) {
    const token = opts.staff === false ? null : await mindbodyUserToken(conn)
    const res = await send(conn, full, { token })
    if (res.ok) return (await res.json()) as T
    const body = await res.json().catch(() => null)
    if (res.status === 401 && token && !reissued && /invalid user token/i.test(said(body).message)) {
      reissued = true
      await mindbodyUserToken(conn, true)
      continue
    }
    const retryable = res.status === 429 || res.status >= 500
    if (!retryable || attempt >= ATTEMPTS) throw mindbodyRefusal(res.status, path, body, conn.siteId)
    await new Promise((r) => setTimeout(r, res.status === 429 ? 5000 * attempt : 1500 * attempt))
  }
}

export interface MindbodyPage<T> { rows: T[]; total: number }

/** One page of a paged list: `limit` and `offset`, and PaginationResponse.TotalResults. */
export async function mindbodyPage<T>(conn: MindbodyConnection, path: string, key: string, offset: number, params: Record<string, string | number | boolean | undefined> = {}): Promise<MindbodyPage<T>> {
  const body = await mindbodyGet<Record<string, unknown> & { PaginationResponse?: { TotalResults?: number } }>(conn, path, { ...params, limit: MINDBODY_PAGE, offset })
  const rows = (body[key] as T[] | undefined) ?? []
  return { rows, total: Number(body.PaginationResponse?.TotalResults ?? offset + rows.length) }
}

/** The link the site's owner opens to let QuiroFlow read the site, or null when Mindbody will not hand it out yet. */
export async function mindbodyActivationLink(conn: MindbodyConnection): Promise<string | null> {
  try {
    const body = await mindbodyGet<{ ActivationLink?: string }>(conn, '/site/activationcode', {}, { staff: false })
    return body.ActivationLink?.trim() || null
  } catch (e) {
    if (e instanceof MindbodyError && e.statusCode < 500) return null
    throw e
  }
}

/**
 * Tries a connection the way the import will use it, so a problem is named
 * when it is saved rather than ten minutes into an import: the site, the
 * staff login, and that the login can see clients. A site the owner has not
 * approved yet comes back as a MindbodyError carrying the activation link,
 * when Mindbody hands one out.
 */
export async function mindbodyCheckConnection(conn: MindbodyConnection): Promise<{ name: string; clients: number; currency: string | null }> {
  let site: { Id?: number; Name?: string; CurrencyIsoCode?: string } | undefined
  try {
    site = (await mindbodyGet<{ Sites?: { Id?: number; Name?: string; CurrencyIsoCode?: string }[] }>(conn, '/site/sites', {}, { staff: false })).Sites?.[0]
    await mindbodyUserToken(conn, true)
  } catch (e) {
    if (e instanceof MindbodyError && /activation link/.test(e.message)) {
      const link = await mindbodyActivationLink(conn).catch(() => null)
      throw new MindbodyError(e.message, e.statusCode, link)
    }
    throw e
  }
  if (site?.Id !== undefined && String(site.Id) !== conn.siteId) {
    throw new MindbodyError(`Mindbody answered for site ${site.Id}, not ${conn.siteId}: QuiroFlow cannot read that site yet. Check the site id.`, 400)
  }
  const page = await mindbodyGet<{ PaginationResponse?: { TotalResults?: number } }>(conn, '/client/clients', { limit: 1, includeInactive: true })
  const clients = { total: Number(page.PaginationResponse?.TotalResults ?? 0) }
  if (!clients.total) {
    throw new MindbodyError('That staff login sees no clients in Mindbody. Use the login of a staff member who can view and edit clients (the owner\'s, or a manager\'s).', 400)
  }
  return { name: site?.Name?.trim() || `Site ${conn.siteId}`, clients: clients.total, currency: site?.CurrencyIsoCode ?? null }
}
