import type { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from './accountSecrets'
import { assertPracticeHubAddress } from '~/server/utils/practicehubAddress'
import { PH_V3_STEADY_GAP_MS, practiceHubV3Gap, practiceHubV3RetryWait } from '~/utils/practicehubImport/v3Pacing'

// PracticeHub's new API (PracticeHub 2.0, "v3"): https://build.practicehub.io.
//
// What differs from the Classic API the importers were written against
// (practicehub-proxy.post.ts):
//  - a `phk_` key sent as `Authorization: Bearer`, not x-practicehub-key;
//  - filters are real (`updated_at=gte:...`, `patient_id=eq:...`), where
//    Classic silently ignores unknown parameters;
//  - cursor pagination that never repeats or skips a row, where Classic
//    returns the same records on several pages;
//  - 120 requests a minute per ACCOUNT, shared by every key the clinic has,
//    instead of one a second -- paced below (practicehubV3Get).
// It reaches the clinic's real records even before the clinic switches to
// 2.0 (measured 22 Oct 2026: 1,535 patients, the Classic count).

type Service = ReturnType<typeof serverSupabaseServiceRole<Database>>

export interface PracticeHubV3Connection {
  baseUrl: string
  apiKey: string
}

/**
 * A 400 when a 2.0 `phk_` key is about to be used as the Classic one. Both
 * come from the same Developers > API Keys page, and the Classic API answers
 * a `phk_` key with a bare 403, which every import tab then shows as "the key
 * does not work" -- a clinic did exactly that on 5 Nov 2026.
 */
export function assertPracticeHubClassicKey(apiKey: string | undefined) {
  if (apiKey?.startsWith('phk_')) {
    throw createError({ statusCode: 400, statusMessage: 'That is a PracticeHub API key (phk_...), which goes in the "PracticeHub API key" field. The "Legacy API key" field takes the Legacy API key, from the same Developers > API Keys page, which does not start with phk_.' })
  }
}

/** The saved address and 2.0 key, or a 400 naming what is missing. */
export async function practicehubV3Connection(admin: Service, accountId: string): Promise<PracticeHubV3Connection> {
  const [{ data }, apiKey] = await Promise.all([
    admin.from('accounts').select('practicehub_base_url').eq('id', accountId).maybeSingle(),
    getAccountSecret(admin, accountId, 'practicehub_v3_api_key'),
  ])
  const baseUrl = (data?.practicehub_base_url ?? '').replace(/\/$/, '')
  if (!baseUrl || !apiKey) {
    throw createError({ statusCode: 400, statusMessage: 'No PracticeHub API key is saved. Add the address and the phk_ key in Settings > Import > Connection.' })
  }
  return { baseUrl, apiKey }
}

/** When the next request to each PracticeHub account may go, in this function instance. */
const nextSlot = new Map<string, number>()

/** Thrown instead of waiting when a wait would run past the caller's `until`: the caller tries again later. */
export class PracticeHubV3Busy extends Error {
  readonly statusCode = 429
  constructor(readonly waitMs: number) { super('PracticeHub asked us to slow down; trying again shortly') }
}

const REQUEST_TIMEOUT_MS = 20_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Waits for this account's next slot (utils/practicehubImport/v3Pacing.ts)
 * and books the one after it. Throws PracticeHubV3Busy rather than sleep past
 * `until`.
 */
async function takeSlot(baseUrl: string, gapMs: number, until: number | undefined) {
  const now = Date.now()
  const at = Math.max(now, nextSlot.get(baseUrl) ?? 0)
  if (until !== undefined && at + REQUEST_TIMEOUT_MS > until) throw new PracticeHubV3Busy(at - now)
  nextSlot.set(baseUrl, at + gapMs)
  if (at > now) await sleep(at - now)
}

/**
 * One GET against /v3/api, paced and retried the way PracticeHub asks
 * (utils/practicehubImport/v3Pacing.ts): about 80 requests a minute, slower
 * when X-RateLimit-Remaining runs low, a 429 waited out for its Retry-After
 * and a 5xx or a request with no answer tried again with backoff -- never
 * another 4xx. Anything that is not 2xx in the end surfaces with
 * PracticeHub's own error code, which is stable (`unauthenticated`,
 * `not_found`, `invalid_filter`...), and its X-Request-Id, which is what
 * PracticeHub's support and the account's Developers > API Logs page know a
 * request by.
 *
 * `until` (a Date.now() value) is for a caller with a deadline, an import
 * slice: a wait that would run past it throws PracticeHubV3Busy (statusCode
 * 429) instead, and the next slice asks again.
 */
export async function practicehubV3Get<T = unknown>(conn: PracticeHubV3Connection, path: string, query: Record<string, string> = {}, opts: { until?: number } = {}): Promise<T> {
  assertPracticeHubAddress(conn.baseUrl)
  const url = new URL(`${conn.baseUrl}/v3/api${path}`)
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
  let gap = PH_V3_STEADY_GAP_MS
  for (let attempt = 1; ; attempt++) {
    await takeSlot(conn.baseUrl, gap, opts.until)
    let res: Response
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${conn.apiKey}`, Accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    } catch (e) {
      // No answer at all: a timeout or a dropped connection.
      const wait = practiceHubV3RetryWait(undefined, attempt, null)
      if (wait === null) throw e
      if (opts.until !== undefined && Date.now() + wait + REQUEST_TIMEOUT_MS > opts.until) throw new PracticeHubV3Busy(wait)
      await sleep(wait)
      continue
    }
    const remaining = Number(res.headers.get('x-ratelimit-remaining') ?? NaN)
    gap = practiceHubV3Gap(Number.isFinite(remaining) ? remaining : null)
    if (Date.now() + gap > (nextSlot.get(conn.baseUrl) ?? 0)) nextSlot.set(conn.baseUrl, Date.now() + gap)
    if (!res.ok) {
      const wait = practiceHubV3RetryWait(res.status, attempt, res.headers.get('retry-after'))
      if (wait !== null) {
        await res.body?.cancel().catch(() => {})
        if (opts.until !== undefined && Date.now() + wait + REQUEST_TIMEOUT_MS > opts.until) throw new PracticeHubV3Busy(wait)
        // Nothing else to this account goes out from here before the wait is over.
        nextSlot.set(conn.baseUrl, Math.max(nextSlot.get(conn.baseUrl) ?? 0, Date.now() + wait))
        continue
      }
    }
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const requestId = res.headers.get('x-request-id')
      throw createError({ statusCode: res.status, statusMessage: (body as { message?: string } | null)?.message ?? 'PracticeHub API request failed', data: { code: (body as { code?: string } | null)?.code ?? null, requestId } })
    }
    return body as T
  }
}
