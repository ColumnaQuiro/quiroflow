import { lookup as lookupWithCallback, type LookupOptions } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'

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
//               It arrives with the Host and scheme the row was written
//               under, though: the receptionist builds the links it sends a
//               patient (a deposit's pay link) from its request's origin,
//               and on AWS the worker reaches the app as http://app:3000.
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
/** A POST and what came back: the seam the tests replace. */
export type HttpOutboxPost = (
  url: string,
  init: { headers: Record<string, string>; body: string; timeoutMs: number; hostHeader?: string; publicOnly?: boolean },
) => Promise<{ status: number; text: string }>

export async function deliverHttpOutboxJob(
  job: HttpOutboxJob,
  ctx: { appOrigin: string; cronSecret: string; post?: HttpOutboxPost; resolve?: (host: string) => Promise<string[]> },
): Promise<HttpOutboxResult> {
  const post = ctx.post ?? postOnce
  const timeoutMs = HTTP_OUTBOX_TIMEOUT_MS[job.kind]
  const headers: Record<string, string> = { ...(job.headers ?? {}) }
  let url: string
  let hostHeader: string | undefined

  if (job.kind === 'app') {
    let stored: URL
    try {
      stored = new URL(job.url)
    } catch {
      return { ok: false, status: null, error: `Not a URL: ${job.url}`, retryable: false }
    }
    if (!(HTTP_OUTBOX_APP_PATHS as readonly string[]).includes(stored.pathname)) {
      return { ok: false, status: null, error: `Not an endpoint the outbox calls: ${stored.pathname}`, retryable: false }
    }
    if (!ctx.cronSecret) return { ok: false, status: null, error: 'No cron secret configured', retryable: true }
    url = `${ctx.appOrigin.replace(/\/$/, '')}${stored.pathname}`
    hostHeader = stored.host
    headers['x-forwarded-proto'] = stored.protocol.replace(/:$/, '')
    headers['x-cron-secret'] = ctx.cronSecret
  } else {
    const refusal = await refuseWebhookUrl(job.url, ctx.resolve ?? resolveHost)
    if (refusal) return { ok: false, status: null, error: refusal.error, retryable: refusal.retryable }
    url = job.url
  }

  try {
    const res = await post(url, { headers, body: job.body, timeoutMs, hostHeader, ...(job.kind === 'webhook' ? { publicOnly: true } : {}) })
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, error: null, retryable: false }
    return {
      ok: false,
      status: res.status,
      error: `HTTP ${res.status}${res.text ? `: ${res.text.slice(0, 300)}` : ''}`,
      retryable: isRetryableHttpOutboxStatus(job.kind, res.status),
    }
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError'
    return { ok: false, status: null, error: timedOut ? `No answer within ${timeoutMs / 1000} s` : errorText(err), retryable: true }
  }
}

/**
 * One POST with node:http(s) rather than fetch, because fetch will not send
 * a Host header of our choosing (see 'app' above). Redirects are never
 * followed: one could point anywhere, inside our own network included, and
 * a webhook's signature was made for the URL it was sent to.
 */
function postOnce(url: string, init: { headers: Record<string, string>; body: string; timeoutMs: number; hostHeader?: string; publicOnly?: boolean }): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const req = send(target, {
      method: 'POST',
      headers: {
        ...init.headers,
        ...(init.hostHeader ? { host: init.hostHeader } : {}),
        'content-length': Buffer.byteLength(init.body),
      },
      ...(init.publicOnly ? { lookup: publicOnlyLookup } : {}),
      signal: AbortSignal.timeout(init.timeoutMs),
    }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        // Only the start of an error body is kept.
        if (size < 4096) chunks.push(chunk)
        size += chunk.length
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8').slice(0, 4096) }))
      res.on('error', (err) => reject(asTimeout(err)))
    })
    req.on('error', (err) => reject(asTimeout(err)))
    req.end(init.body)
  })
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
  const inside = addresses.find(refusedAddress)
  if (inside) return { error: `Not a public address: ${host} (${inside})`, retryable: false }
  return null
}

/** Loopback, private, link-local, carrier-grade NAT, multicast, unspecified -- anything not on the public internet. */
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip)
  if (version === 4) return NOT_PUBLIC.check(ip, 'ipv4')
  // An IPv4 address inside an IPv6 one, however it is written
  // (::ffff:127.0.0.1 and ::ffff:7f00:1 are the same), is checked by
  // BlockList against the IPv4 ranges.
  if (version === 6) return NOT_PUBLIC.check(ip, 'ipv6')
  return true
}

const NOT_PUBLIC = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) NOT_PUBLIC.addSubnet(net, prefix, 'ipv4')
// Unspecified and loopback, NAT64, 6to4, unique local, link- and site-local, multicast.
for (const [net, prefix] of [
  ['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 9], ['ff00::', 8],
] as const) NOT_PUBLIC.addSubnet(net, prefix, 'ipv6')

/** CI's stand-ins for other people's servers listen on 127.0.0.1. Only the e2e job sets this; production never does. */
export function e2eLoopbackAllowed(): boolean {
  return process.env.QUIROFLOW_E2E_LOOPBACK === '1'
}

function refusedAddress(ip: string): boolean {
  return isPrivateAddress(ip) && !(ip === '127.0.0.1' && e2eLoopbackAllowed())
}

async function resolveHost(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, verbatim: true })).map((a) => a.address)
}

/** The connection's own lookup: the address checked is the address called, so a name cannot answer differently the second time. */
function publicOnlyLookup(hostname: string, options: LookupOptions, callback: (err: NodeJS.ErrnoException | null, address: any, family?: number) => void) {
  lookupWithCallback(hostname, options, (err: NodeJS.ErrnoException | null, address: string | { address: string }[], family?: number) => {
    if (err) return callback(err, address, family)
    const inside = (Array.isArray(address) ? address.map((a) => a.address) : [address]).find(refusedAddress)
    if (inside) return callback(new Error(`Not a public address: ${hostname} (${inside})`), address, family)
    callback(null, address, family)
  })
}

/** One POST to an address a clinic typed in: public addresses only, redirects not followed. Throws when it is refused. */
export async function postToPublicUrl(url: string, init: { headers: Record<string, string>; body: string; timeoutMs: number }): Promise<{ status: number; text: string }> {
  await assertPublicUrl(url)
  return postOnce(url, { ...init, publicOnly: true })
}

/** Throws when the URL is not http(s) on the public internet. */
export async function assertPublicUrl(url: string): Promise<void> {
  const refusal = await refuseWebhookUrl(url, resolveHost)
  if (refusal) throw new Error(refusal.error)
}

/**
 * Starts one of the app's own endpoints, with the cron secret, without
 * waiting for its answer. Always this same server on its own port, whatever
 * address the request came in under. The Host is kept, since links are built
 * from it.
 */
export async function startOwnEndpoint(origin: string, path: string, cronSecret: string, opts: { body?: unknown; timeoutMs: number }): Promise<void> {
  const asked = new URL(origin)
  const base = import.meta.dev && asked.hostname === 'localhost' ? origin : `http://127.0.0.1:${process.env.NITRO_PORT || process.env.PORT || 3000}`
  await postOnce(`${base}${path}`, {
    headers: { 'content-type': 'application/json', 'x-cron-secret': cronSecret, 'x-forwarded-proto': asked.protocol.replace(/:$/, '') },
    body: JSON.stringify(opts.body ?? {}),
    timeoutMs: opts.timeoutMs,
    hostHeader: asked.host,
  }).catch(() => {})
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

function asTimeout(err: Error): Error {
  return err.name === 'AbortError' ? Object.assign(new Error('timeout'), { name: 'TimeoutError' }) : err
}

function errorText(err: unknown): string {
  const e = err as { message?: unknown; statusMessage?: unknown; cause?: { message?: unknown } }
  const message = typeof e?.statusMessage === 'string' && e.statusMessage ? e.statusMessage : typeof e?.message === 'string' ? e.message : String(err)
  const cause = typeof e?.cause?.message === 'string' ? ` (${e.cause.message})` : ''
  return `${message}${cause}`
}
