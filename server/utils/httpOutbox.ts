import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

// The worker behind http_outbox (20261217210650_http_outbox_replaces_pg_net.sql):
// the calls the database used to make itself through pg_net, which Amazon RDS
// does not have. The database writes a row in the same transaction as the
// thing that happened; this claims due rows, makes the calls, and records how
// each one went.
//
// Two kinds of row:
//   app      -- one of the app's own endpoints behind the cron secret (the AI
//               receptionist's one-conversation calls and the weekly
//               suggestions). Sent to the worker's own origin, on a path in
//               HTTP_OUTBOX_APP_PATHS only, with the secret added here: the
//               secret is never stored and a row cannot send it elsewhere.
//   webhook  -- a clinic's developer webhook. Body and signature were built in
//               the database exactly as pg_net sent them and go out unchanged.
//
// Runs from /api/platform/outbox-cron, which pg_cron calls on Supabase and
// scripts/outbox-worker.mjs calls about once a second on AWS. Plain module --
// no Nuxt auto-imports -- so tests/unit/http-outbox.test.ts can load it.

export type HttpOutboxKind = 'app' | 'webhook'

export interface HttpOutboxJob {
  id: number
  kind: HttpOutboxKind
  account_id: string
  url: string
  headers: Record<string, string>
  body: string
  /** The attempt this claim holds (1 on the first). */
  attempts: number
  max_attempts: number
}

export interface HttpOutboxResult {
  ok: boolean
  /** The HTTP status, or null when no response came back (network, timeout, refused before sending). */
  status: number | null
  error: string | null
  /** Whether trying again later could go differently. */
  retryable: boolean
}

/** The status finish_http_outbox_job left the row in, or null when this attempt no longer held it. */
export type HttpOutboxFinish = 'done' | 'pending' | 'failed' | null

export interface HttpOutboxStore {
  claim(limit: number, lockSeconds: number): Promise<HttpOutboxJob[]>
  claimOne(id: number, lockSeconds: number): Promise<number | null>
  finish(id: number, attempt: number, result: HttpOutboxResult, retryAt: Date | null): Promise<HttpOutboxFinish>
}

/** The app endpoints an 'app' row may call. Anything else is refused, not sent. */
export const HTTP_OUTBOX_APP_PATHS = ['/api/automations/receptionist-reply', '/api/automations/receptionist-suggestions'] as const

/**
 * How long a claim holds a row. Longer than any attempt can take -- a
 * function has 60 seconds on Netlify, and the request timeouts below are
 * shorter still -- so a row is only taken again when its worker has died.
 */
export const HTTP_OUTBOX_LOCK_SECONDS = 120

/** How long one request may take, by kind. A receptionist reply takes 3-10 s, up to the function's 60. */
export const HTTP_OUTBOX_TIMEOUT_MS: Record<HttpOutboxKind, number> = { app: 50_000, webhook: 10_000 }

/**
 * Seconds before the next attempt, after `attempt` failed.
 * app: 30 s, then 2 min (3 attempts, inside the row's 10 minutes).
 * webhook: 30 s doubling to an hour -- 30 s, 1, 2, 4, 8, 16, 32 min: eight
 * attempts over about an hour, which is what a subscriber being redeployed
 * or briefly down needs.
 */
export function httpOutboxRetryDelaySeconds(kind: HttpOutboxKind, attempt: number): number {
  const n = Math.max(1, Math.floor(attempt))
  if (kind === 'app') return n <= 1 ? 30 : 120
  return Math.min(30 * 2 ** (n - 1), 3600)
}

/**
 * Whether a failure is worth trying again. No response at all always is.
 * Our own endpoints: only when the failure was the server's or the load's
 * (5xx, 408, 425, 429) -- a 400 or 401 is a bug a retry repeats.
 * Webhooks: any non-2xx, as Stripe and GitHub do, except 410 Gone, which
 * is the subscriber saying it does not want them any more.
 */
export function isRetryableHttpOutboxStatus(kind: HttpOutboxKind, status: number | null): boolean {
  if (status === null) return true
  if (status >= 200 && status < 300) return false
  if (status >= 500 || status === 408 || status === 425 || status === 429) return true
  if (kind === 'webhook') return status !== 410
  return false
}

/** When to try again, or null for no retry. Whether attempts remain is the database's to say. */
export function httpOutboxNextRunAt(job: Pick<HttpOutboxJob, 'kind' | 'attempts'>, result: HttpOutboxResult, now: Date): Date | null {
  if (result.ok || !result.retryable) return null
  return new Date(now.getTime() + httpOutboxRetryDelaySeconds(job.kind, job.attempts) * 1000)
}

export interface DrainHttpOutboxSummary {
  claimed: number
  done: number
  retrying: number
  failed: number
  /** Finished after its lock ran out and somebody else had taken the row: nothing recorded. */
  lost: number
}

/**
 * Claims up to `limit` due rows and delivers them, `concurrency` at a time.
 * Each row is finished exactly once by the attempt that claimed it; a
 * delivery that throws counts as a failure with no response.
 */
export async function drainHttpOutbox(opts: {
  store: HttpOutboxStore
  deliver: (job: HttpOutboxJob) => Promise<HttpOutboxResult>
  limit?: number
  concurrency?: number
  now?: () => Date
}): Promise<DrainHttpOutboxSummary> {
  const now = opts.now ?? (() => new Date())
  const jobs = await opts.store.claim(opts.limit ?? 20, HTTP_OUTBOX_LOCK_SECONDS)
  const summary: DrainHttpOutboxSummary = { claimed: jobs.length, done: 0, retrying: 0, failed: 0, lost: 0 }

  const queue = [...jobs]
  const work = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      let result: HttpOutboxResult
      try {
        result = await opts.deliver(job)
      } catch (err) {
        result = { ok: false, status: null, error: errorText(err), retryable: true }
      }
      let finished: HttpOutboxFinish
      try {
        finished = await opts.store.finish(job.id, job.attempts, result, httpOutboxNextRunAt(job, result, now()))
      } catch (err) {
        // Left running: taken again once its lock runs out.
        console.error(`[http-outbox] could not record ${job.kind} ${job.id}:`, errorText(err))
        finished = null
      }
      if (finished === 'done') summary.done++
      else if (finished === 'pending') summary.retrying++
      else if (finished === 'failed') summary.failed++
      else summary.lost++
      if (!result.ok) console.error(`[http-outbox] ${job.kind} ${job.id} attempt ${job.attempts}/${job.max_attempts}: ${result.error} -> ${finished ?? 'not recorded'}`)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 8, jobs.length)) }, work))
  return summary
}

/**
 * The endpoint pg_net called with an outboxId (where pg_net exists, the
 * receptionist's calls are still made at once): claim the row before doing
 * anything, record the outcome after. A call with no outboxId -- the worker's
 * own, or pg_net's while the worker is not live -- just runs.
 */
export async function withPokedHttpOutboxJob<T>(
  store: HttpOutboxStore,
  outboxId: unknown,
  run: () => Promise<T>,
  now: () => Date = () => new Date(),
): Promise<T | { status: 'already_claimed' }> {
  if (typeof outboxId !== 'number' || !Number.isInteger(outboxId)) return run()
  const attempt = await store.claimOne(outboxId, HTTP_OUTBOX_LOCK_SECONDS)
  if (attempt === null) return { status: 'already_claimed' }

  const record = async (result: HttpOutboxResult) => {
    try {
      await store.finish(outboxId, attempt, result, httpOutboxNextRunAt({ kind: 'app', attempts: attempt }, result, now()))
    } catch (err) {
      // The answer already went out; a row left running is taken again
      // after its lock, by which time the lease or the draft says "done".
      console.error(`[http-outbox] could not record outbox ${outboxId}:`, errorText(err))
    }
  }
  try {
    const value = await run()
    await record({ ok: true, status: 200, error: null, retryable: false })
    return value
  } catch (err) {
    const status = typeof (err as { statusCode?: unknown })?.statusCode === 'number' ? (err as { statusCode: number }).statusCode : 500
    await record({ ok: false, status, error: errorText(err), retryable: isRetryableHttpOutboxStatus('app', status) })
    throw err
  }
}

/** Makes one row's call. Never throws: every way it can end is a result. */
export async function deliverHttpOutboxJob(
  job: HttpOutboxJob,
  ctx: { appOrigin: string; cronSecret: string; fetch?: typeof fetch; resolve?: (host: string) => Promise<string[]> },
): Promise<HttpOutboxResult> {
  const doFetch = ctx.fetch ?? fetch
  let url: string
  const headers: Record<string, string> = { ...(job.headers ?? {}) }

  if (job.kind === 'app') {
    let path: string
    try {
      path = new URL(job.url).pathname
    } catch {
      return { ok: false, status: null, error: `Not a URL: ${job.url}`, retryable: false }
    }
    if (!(HTTP_OUTBOX_APP_PATHS as readonly string[]).includes(path)) {
      return { ok: false, status: null, error: `Not an endpoint the outbox calls: ${path}`, retryable: false }
    }
    if (!ctx.cronSecret) return { ok: false, status: null, error: 'No cron secret configured', retryable: true }
    url = `${ctx.appOrigin.replace(/\/$/, '')}${path}`
    headers['x-cron-secret'] = ctx.cronSecret
  } else {
    const refusal = await refuseWebhookUrl(job.url, ctx.resolve ?? resolveHost)
    if (refusal) return { ok: false, status: null, error: refusal.error, retryable: refusal.retryable }
    url = job.url
  }

  try {
    const res = await doFetch(url, {
      method: 'POST',
      headers,
      body: job.body,
      // A redirect is not followed: it could point anywhere, including
      // inside our own network, and the signature was made for this URL.
      redirect: 'manual',
      signal: AbortSignal.timeout(HTTP_OUTBOX_TIMEOUT_MS[job.kind]),
    })
    if (res.status >= 200 && res.status < 300) {
      await res.body?.cancel().catch(() => {})
      return { ok: true, status: res.status, error: null, retryable: false }
    }
    const text = await res.text().catch(() => '')
    return {
      ok: false,
      status: res.status,
      error: `HTTP ${res.status}${text ? `: ${text.slice(0, 300)}` : ''}`,
      retryable: isRetryableHttpOutboxStatus(job.kind, res.status),
    }
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError'
    return { ok: false, status: null, error: timedOut ? `No answer within ${HTTP_OUTBOX_TIMEOUT_MS[job.kind] / 1000} s` : errorText(err), retryable: true }
  }
}

/**
 * Why a webhook URL is not called, or null when it may be. pg_net called
 * from Supabase's network; the worker calls from inside ours (on AWS, next
 * to the database and the metadata service), so an address that is not on
 * the public internet is refused, not sent to.
 */
export async function refuseWebhookUrl(raw: string, resolve: (host: string) => Promise<string[]>): Promise<{ error: string; retryable: boolean } | null> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { error: `Not a URL: ${raw}`, retryable: false }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: `Only http(s) URLs are called: ${url.protocol}`, retryable: false }
  if (url.username || url.password) return { error: 'URLs with credentials in them are not called', retryable: false }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return { error: `Not a public address: ${host}`, retryable: false }
  }
  let addresses: string[]
  if (isIP(host)) {
    addresses = [host]
  } else {
    try {
      addresses = await resolve(host)
    } catch (err) {
      return { error: `Could not resolve ${host}: ${errorText(err)}`, retryable: true }
    }
  }
  if (!addresses.length) return { error: `Could not resolve ${host}`, retryable: true }
  const inside = addresses.find(isPrivateAddress)
  if (inside) return { error: `Not a public address: ${host} (${inside})`, retryable: false }
  return null
}

/** Loopback, private, link-local, carrier-grade NAT, multicast, unspecified -- anything not on the public internet. */
export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) return isPrivateAddress(mapped[1]!)
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number]
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
  }
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v)
  }
  return true
}

async function resolveHost(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, verbatim: true })).map((a) => a.address)
}

/** The outbox's RPCs (20261217210650) over a service-role Supabase client. */
export function httpOutboxStore(client: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> }): HttpOutboxStore {
  return {
    async claim(limit, lockSeconds) {
      const { data, error } = await client.rpc('claim_http_outbox', { p_limit: limit, p_lock_seconds: lockSeconds })
      if (error) throw new Error(`claim_http_outbox: ${error.message}`)
      return (data ?? []) as HttpOutboxJob[]
    },
    async claimOne(id, lockSeconds) {
      const { data, error } = await client.rpc('claim_http_outbox_job', { p_id: id, p_lock_seconds: lockSeconds })
      if (error) throw new Error(`claim_http_outbox_job: ${error.message}`)
      return typeof data === 'number' ? data : null
    },
    async finish(id, attempt, result, retryAt) {
      const { data, error } = await client.rpc('finish_http_outbox_job', {
        p_id: id,
        p_attempt: attempt,
        p_ok: result.ok,
        p_status: result.status,
        p_error: result.error,
        p_retry_at: retryAt?.toISOString() ?? null,
      })
      if (error) throw new Error(`finish_http_outbox_job: ${error.message}`)
      return (data ?? null) as HttpOutboxFinish
    },
  }
}

function errorText(err: unknown): string {
  const e = err as { message?: unknown; statusMessage?: unknown; cause?: { message?: unknown } }
  const message = typeof e?.statusMessage === 'string' && e.statusMessage ? e.statusMessage : typeof e?.message === 'string' ? e.message : String(err)
  const cause = typeof e?.cause?.message === 'string' ? ` (${e.cause.message})` : ''
  return `${message}${cause}`
}
