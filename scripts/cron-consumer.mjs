#!/usr/bin/env node
// The cron consumer for the AWS stack (the `cron` service in
// infra/docker/compose.yaml). On Supabase, eighteen pg_cron jobs
// `net.http_post` the app's `*-cron` endpoints. RDS has no pg_net, so on AWS
// each one is an EventBridge Scheduler schedule (infra/cdk/lib/crons.ts) that
// puts a tick on the SQS queue `quiroflow-prod-cron`:
//
//   { "kind": "cron", "job": "verifactu-1min", "path": "/api/automations/verifactu-cron" }
//
// This takes each tick off the queue and POSTs that path on the app
// container, with the x-cron-secret header the endpoints already check:
//
//   node scripts/cron-consumer.mjs
//
// A tick is deleted only when the call answers 2xx. Anything else is left
// alone: the queue's visibility timeout (5 min) hands it back, and after the
// third receive SQS moves it to the dead-letter queue, which raises the
// CronDeadLetters alarm. A message that is not a cron tick is left the same
// way, so a misconfigured schedule ends in that alarm too rather than in a log
// nobody reads.
//
// Two rules pg_cron never needed, because it called each job exactly once a
// minute and nothing piled up:
//
//   - One call per job at a time. A tick for a job whose call is still
//     running waits for it here, in memory -- not back on the queue, where
//     every extra receive would count towards the dead-letter limit.
//   - A tick is dropped (deleted, not called) when a call of the same job
//     STARTED after the tick was sent, and succeeded. That call already did
//     what the tick asked for. After an outage, the backlog of every-minute
//     ticks is worth one call, not sixty in a row.
//
// Zero dependencies -- the runtime image has `.output/` and nothing else -- so
// SQS is spoken directly: AWS JSON 1.0 over HTTPS, signed with SigV4, with the
// EC2 instance role's credentials from IMDSv2 (the host's hop limit is 2, so a
// container reaches it). AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY /
// AWS_SESSION_TOKEN in the environment win when set, for a run by hand.
// The role needs sqs:ReceiveMessage, sqs:DeleteMessage and
// sqs:ChangeMessageVisibility on the queue; the CDK's HostRole has them
// through `cronQueue.grantConsumeMessages(hostRole)`.
//
// Environment:
//   CRON_QUEUE_URL                 the queue (infra.env, from the CDK's SSM parameter)
//   AWS_REGION                     defaults to the region in CRON_QUEUE_URL
//   NUXT_CRON_SECRET               the app's own, sent as x-cron-secret
//   CRON_CONSUMER_APP_URL          the app from inside the network: http://app:3000
//   CRON_CONSUMER_PUBLIC_URL       the public origin, https://app.quiroflow.com. Sent as
//                                  Host and X-Forwarded-Proto, because some crons build
//                                  links and self-calls from their request's origin.
//   CRON_CONSUMER_MAX_INFLIGHT     ticks held at once, running or waiting; 8
//   CRON_CONSUMER_CALL_TIMEOUT_MS  per call; 240000, inside the 5-minute visibility timeout
//   CRON_CONSUMER_STOP_GRACE_MS    how long SIGTERM waits for calls in flight; 110000
//
// On SIGTERM/SIGINT it stops receiving, lets the calls in flight finish (up to
// the grace above), and hands every tick it holds but has not started back to
// the queue at once, so the next container picks them up without waiting out
// the visibility timeout.

import { createHash, createHmac } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { pathToFileURL } from 'node:url'

const LOG = '[cron-consumer]'
/** Only `*-cron` endpoints under /api: the secret goes nowhere else. */
const CRON_PATH = /^\/api\/[a-z0-9][a-z0-9/-]*-cron$/
const JOB_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
/** The CDK's visibility timeout on quiroflow-prod-cron. */
const VISIBILITY_SECONDS = 300
/** A tick held longer than this before its call starts gets its visibility renewed first. */
const RENEW_AFTER_MS = 30_000

// ------------------------------------------------------------------ messages

/**
 * The tick in an SQS message body, or why it is not one.
 * @param {string} body
 * @returns {{ ok: true, job: string, path: string } | { ok: false, reason: string }}
 */
export function parseCronMessage(body) {
  let msg
  try {
    msg = JSON.parse(body)
  } catch {
    return { ok: false, reason: 'body is not JSON' }
  }
  if (!msg || typeof msg !== 'object') return { ok: false, reason: 'body is not an object' }
  if (msg.kind !== 'cron') return { ok: false, reason: `kind is ${JSON.stringify(msg.kind)}, not "cron"` }
  if (typeof msg.job !== 'string' || !JOB_NAME.test(msg.job)) return { ok: false, reason: `job ${JSON.stringify(msg.job)} is not a job name` }
  if (typeof msg.path !== 'string' || !CRON_PATH.test(msg.path) || msg.path.includes('//') || msg.path.includes('..')) {
    return { ok: false, reason: `path ${JSON.stringify(msg.path)} is not an /api/…-cron endpoint` }
  }
  return { ok: true, job: msg.job, path: msg.path }
}

/** `https://sqs.eu-west-1.amazonaws.com/123/name` -> `eu-west-1`. */
export function regionFromQueueUrl(queueUrl) {
  const m = /^sqs\.([a-z0-9-]+)\.amazonaws\.com$/.exec(new URL(queueUrl).hostname)
  return m ? m[1] : null
}

// --------------------------------------------------------------------- SigV4

const sha256Hex = (data) => createHash('sha256').update(data, 'utf8').digest('hex')
const hmac = (key, data) => createHmac('sha256', key).update(data, 'utf8').digest()

/** `2026-12-18T09:30:00.123Z` -> `20261218T093000Z`. */
export function amzDate(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/**
 * Signature Version 4 headers for one request. Only what this script sends is
 * supported: a path with no query string, and headers whose values need no
 * folding.
 * @param {{ method: string, url: string, headers: Record<string, string>, body: string,
 *           region: string, service: string, now: Date,
 *           credentials: { accessKeyId: string, secretAccessKey: string, sessionToken?: string } }} req
 * @returns {Record<string, string>} the headers to send, `authorization` included
 */
export function signV4({ method, url, headers, body, region, service, now, credentials }) {
  const target = new URL(url)
  const stamp = amzDate(now)
  const day = stamp.slice(0, 8)
  const all = { ...headers, host: target.host, 'x-amz-date': stamp }
  if (credentials.sessionToken) all['x-amz-security-token'] = credentials.sessionToken

  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]))
  const names = Object.keys(lower).sort()
  const signedHeaders = names.join(';')
  const canonical = [
    method,
    target.pathname || '/',
    '',
    names.map((n) => `${n}:${lower[n]}\n`).join(''),
    signedHeaders,
    sha256Hex(body),
  ].join('\n')

  const scope = `${day}/${region}/${service}/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256Hex(canonical)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), service), 'aws4_request')
  const signature = createHmac('sha256', key).update(toSign, 'utf8').digest('hex')

  const out = { ...all }
  delete out.host // the HTTP client sets it from the URL
  out.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return out
}

// --------------------------------------------------------------- credentials

const IMDS = 'http://169.254.169.254'

/**
 * Credentials from the environment when they are there, otherwise the EC2
 * instance role's from IMDSv2, refreshed five minutes before they expire.
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, now?: () => number }} [opts]
 */
export function createCredentialProvider({ env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    const fixed = { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN || undefined }
    return async () => fixed
  }
  let cached = null
  let pending = null
  async function fromImds() {
    const timeout = () => AbortSignal.timeout(2_000)
    const tokenRes = await fetchImpl(`${IMDS}/latest/api/token`, {
      method: 'PUT',
      headers: { 'x-aws-ec2-metadata-token-ttl-seconds': '21600' },
      signal: timeout(),
    })
    if (!tokenRes.ok) throw new Error(`IMDS token: HTTP ${tokenRes.status}`)
    const token = await tokenRes.text()
    const headers = { 'x-aws-ec2-metadata-token': token }
    const base = `${IMDS}/latest/meta-data/iam/security-credentials/`
    const roleRes = await fetchImpl(base, { headers, signal: timeout() })
    if (!roleRes.ok) throw new Error(`IMDS role: HTTP ${roleRes.status} (does the instance have a role?)`)
    const role = (await roleRes.text()).split('\n')[0].trim()
    const credRes = await fetchImpl(base + encodeURIComponent(role), { headers, signal: timeout() })
    if (!credRes.ok) throw new Error(`IMDS credentials for ${role}: HTTP ${credRes.status}`)
    const c = await credRes.json()
    return {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.Token,
      expiresAt: Date.parse(c.Expiration),
    }
  }
  return async () => {
    if (cached && cached.expiresAt - now() > 5 * 60_000) return cached
    pending ??= fromImds().then((c) => { cached = c; return c }).finally(() => { pending = null })
    return pending
  }
}

// ----------------------------------------------------------------------- SQS

/**
 * The four SQS calls this needs, over the AWS JSON 1.0 protocol.
 * @param {{ queueUrl: string, region: string, credentials: () => Promise<any>,
 *           fetchImpl?: typeof fetch, now?: () => Date }} opts
 */
export function createSqsClient({ queueUrl, region, credentials, fetchImpl = fetch, now = () => new Date() }) {
  const endpoint = `${new URL(queueUrl).origin}/`

  async function call(action, payload, signal) {
    const body = JSON.stringify({ QueueUrl: queueUrl, ...payload })
    const headers = signV4({
      method: 'POST',
      url: endpoint,
      headers: { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': `AmazonSQS.${action}` },
      body,
      region,
      service: 'sqs',
      now: now(),
      credentials: await credentials(),
    })
    const res = await fetchImpl(endpoint, { method: 'POST', headers, body, signal })
    const text = await res.text()
    if (!res.ok) {
      let detail = text.slice(0, 300)
      try {
        const err = JSON.parse(text)
        detail = `${String(err.__type ?? '').split('#').pop()}: ${err.message ?? err.Message ?? ''}`
      } catch { /* not JSON: keep the text */ }
      throw new Error(`SQS ${action}: HTTP ${res.status} ${detail}`)
    }
    return text ? JSON.parse(text) : {}
  }

  return {
    /**
     * @param {{ max: number, waitSeconds: number, signal?: AbortSignal }} opts
     * @returns {Promise<Array<{ id: string, receiptHandle: string, body: string, sentAt: number, receiveCount: number }>>}
     */
    async receive({ max, waitSeconds, signal }) {
      const out = await call('ReceiveMessage', {
        MaxNumberOfMessages: max,
        WaitTimeSeconds: waitSeconds,
        AttributeNames: ['SentTimestamp', 'ApproximateReceiveCount'],
      }, signal)
      return (out.Messages ?? []).map((m) => ({
        id: m.MessageId,
        receiptHandle: m.ReceiptHandle,
        body: m.Body ?? '',
        sentAt: Number(m.Attributes?.SentTimestamp ?? 0),
        receiveCount: Number(m.Attributes?.ApproximateReceiveCount ?? 1),
      }))
    },
    async delete(receiptHandle) {
      await call('DeleteMessage', { ReceiptHandle: receiptHandle })
    },
    async changeVisibility(receiptHandle, seconds) {
      await call('ChangeMessageVisibility', { ReceiptHandle: receiptHandle, VisibilityTimeout: seconds })
    },
  }
}

// ------------------------------------------------------------- the app call

/**
 * POSTs one cron endpoint on the app, as the public origin. Resolves with the
 * status and the start of the body; rejects only when there was no answer.
 * @param {{ appUrl: string, publicUrl: string, secret: string, timeoutMs: number }} opts
 */
export function createEndpointCaller({ appUrl, publicUrl, secret, timeoutMs }) {
  const pub = new URL(publicUrl)
  return (path) => new Promise((resolve, reject) => {
    const target = new URL(path, appUrl)
    const body = '{}'
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const req = send(target, {
      method: 'POST',
      headers: {
        // The public host, as the request would have arrived through
        // CloudFront and Caddy: some crons build links and kick follow-up
        // jobs from their request's origin, which must not be http://app:3000.
        'host': pub.host,
        'x-forwarded-proto': pub.protocol.replace(/:$/, ''),
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'user-agent': 'quiroflow-cron-consumer',
        'x-cron-secret': secret,
      },
      signal: AbortSignal.timeout(timeoutMs),
    }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        if (size < 2048) chunks.push(chunk)
        size += chunk.length
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8').slice(0, 2048) }))
      res.on('error', reject)
    })
    req.on('error', (err) => reject(err?.name === 'TimeoutError' || err?.name === 'AbortError' ? new Error(`no answer in ${timeoutMs} ms`) : err))
    req.end(body)
  })
}

// ------------------------------------------------------------------ consumer

/**
 * The receive loop and the per-job rules. Everything it touches is passed in,
 * so the tests drive it with a fake queue and a fake app.
 * @param {{ sqs: ReturnType<typeof createSqsClient>, callEndpoint: (path: string) => Promise<{ status: number, text: string }>,
 *           maxInflight?: number, waitSeconds?: number, stopGraceMs?: number,
 *           now?: () => number, log?: (line: string) => void, logError?: (line: string) => void,
 *           sleep?: (ms: number) => Promise<void> }} opts
 */
export function createConsumer({
  sqs,
  callEndpoint,
  maxInflight = 8,
  waitSeconds = 20,
  stopGraceMs = 110_000,
  now = Date.now,
  log = (line) => console.log(`${LOG} ${line}`),
  logError = (line) => console.error(`${LOG} ${line}`),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  /** Ticks received and not yet finished with, running or waiting. */
  let held = 0
  let stopping = false
  let receiveFailures = 0
  /** @type {AbortController | null} */
  let polling = null
  /** The tail of each job's queue of ticks: one call per job at a time. */
  const chains = new Map()
  /** When the last successful call of each job started. */
  const lastGoodStart = new Map()
  const slotWaiters = new Set()
  const freeSlot = () => { for (const w of slotWaiters) w(); slotWaiters.clear() }

  async function settle(msg, tick) {
    if (stopping) {
      // Not started: give it straight back for the next container.
      await sqs.changeVisibility(msg.receiptHandle, 0).catch(() => {})
      return 'released'
    }
    const coveredFrom = lastGoodStart.get(tick.job)
    if (coveredFrom !== undefined && msg.sentAt < coveredFrom) {
      await sqs.delete(msg.receiptHandle).then(
        () => log(`${tick.job}: tick from ${Math.round((now() - msg.sentAt) / 1000)} s ago dropped, a later call already ran`),
        (err) => logError(`${tick.job}: could not delete a covered tick: ${err.message}`),
      )
      return 'covered'
    }
    if (now() - msg.receivedAt > RENEW_AFTER_MS) {
      // It waited behind a long call of the same job; give the call a full
      // visibility timeout so SQS does not hand the tick out again meanwhile.
      await sqs.changeVisibility(msg.receiptHandle, VISIBILITY_SECONDS)
        .catch((err) => logError(`${tick.job}: could not renew visibility: ${err.message}`))
    }

    const started = now()
    let res
    try {
      res = await callEndpoint(tick.path)
    } catch (err) {
      logError(`${tick.job}: POST ${tick.path} failed after ${now() - started} ms (try ${msg.receiveCount} of 3): ${err.message}`)
      return 'failed'
    }
    const ms = now() - started
    if (res.status >= 200 && res.status < 300) {
      lastGoodStart.set(tick.job, Math.max(lastGoodStart.get(tick.job) ?? 0, started))
      try {
        await sqs.delete(msg.receiptHandle)
      } catch (err) {
        // The call happened. The tick comes back after the visibility timeout
        // and is then dropped as covered by this call.
        logError(`${tick.job}: ${res.status} in ${ms} ms, but the tick could not be deleted: ${err.message}`)
        return 'done'
      }
      log(`${tick.job}: ${res.status} in ${ms} ms`)
      return 'done'
    }
    logError(`${tick.job}: POST ${tick.path} answered ${res.status} in ${ms} ms (try ${msg.receiveCount} of 3): ${res.text.slice(0, 300).replace(/\s+/g, ' ')}`)
    return 'failed'
  }

  /** Takes one received message. Resolves when it is finished with. */
  function accept(msg) {
    held++
    const tick = parseCronMessage(msg.body)
    if (!tick.ok) {
      // Left on the queue: three receives and it is in the DLQ, with an alarm.
      logError(`message ${msg.id} is not a cron tick (${tick.reason}); leaving it for the dead-letter queue`)
      held--
      freeSlot()
      return Promise.resolve('invalid')
    }
    const prev = chains.get(tick.job) ?? Promise.resolve()
    const run = prev
      .then(() => settle(msg, tick))
      .catch((err) => { logError(`${tick.job}: ${err?.message ?? err}`); return 'failed' })
      .finally(() => {
        held--
        if (chains.get(tick.job) === run) chains.delete(tick.job)
        freeSlot()
      })
    chains.set(tick.job, run)
    return run
  }

  async function waitForSlot() {
    if (held < maxInflight || stopping) return
    await new Promise((resolve) => slotWaiters.add(resolve))
  }

  async function run() {
    log(`receiving, up to ${maxInflight} ticks at once`)
    while (!stopping) {
      await waitForSlot()
      if (stopping) break
      polling = new AbortController()
      let messages
      try {
        messages = await sqs.receive({ max: Math.min(10, maxInflight - held), waitSeconds, signal: polling.signal })
        if (receiveFailures) log(`the queue answers again after ${receiveFailures} failed receives`)
        receiveFailures = 0
      } catch (err) {
        if (stopping) break
        receiveFailures++
        // While SQS or the credentials are unreachable, every try says the same thing.
        if (receiveFailures === 1 || receiveFailures % 30 === 0) logError(`receive failed (${receiveFailures} in a row): ${err.message}`)
        await sleep(Math.min(1_000 * 2 ** Math.min(receiveFailures, 5), 30_000))
        continue
      } finally {
        polling = null
      }
      const receivedAt = now()
      for (const m of messages) accept({ ...m, receivedAt })
    }
  }

  /** Stops receiving and resolves once the calls in flight finish, or the grace runs out. */
  async function stop(reason = 'stop') {
    if (stopping) return
    stopping = true
    polling?.abort()
    freeSlot()
    log(`${reason}: finishing ${held} tick(s) in hand`)
    const pending = Promise.allSettled([...chains.values()])
    const graceOver = sleep(stopGraceMs).then(() => 'timeout')
    const outcome = await Promise.race([pending.then(() => 'drained'), graceOver])
    if (outcome === 'timeout') logError(`${held} tick(s) still running after ${stopGraceMs} ms; they come back after the visibility timeout`)
  }

  return { run, stop, accept, get held() { return held }, get stopping() { return stopping } }
}

// ---------------------------------------------------------------------- main

function positive(raw, fallback) {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

async function main() {
  const env = process.env
  const queueUrl = env.CRON_QUEUE_URL || ''
  const secret = env.NUXT_CRON_SECRET || ''
  if (!queueUrl) {
    console.error(`${LOG} CRON_QUEUE_URL is not set: nothing to consume.`)
    process.exit(1)
  }
  if (!secret) {
    console.error(`${LOG} NUXT_CRON_SECRET is not set; the app refuses every cron call without it.`)
    process.exit(1)
  }
  const region = env.AWS_REGION || env.AWS_DEFAULT_REGION || regionFromQueueUrl(queueUrl)
  if (!region) {
    console.error(`${LOG} no AWS_REGION and none in ${queueUrl}`)
    process.exit(1)
  }
  const appUrl = (env.CRON_CONSUMER_APP_URL || 'http://app:3000').replace(/\/$/, '')
  const publicUrl = env.CRON_CONSUMER_PUBLIC_URL || env.APP_URL || 'https://app.quiroflow.com'
  const timeoutMs = positive(env.CRON_CONSUMER_CALL_TIMEOUT_MS, 240_000)

  const consumer = createConsumer({
    sqs: createSqsClient({ queueUrl, region, credentials: createCredentialProvider() }),
    callEndpoint: createEndpointCaller({ appUrl, publicUrl, secret, timeoutMs }),
    maxInflight: positive(env.CRON_CONSUMER_MAX_INFLIGHT, 8),
    stopGraceMs: positive(env.CRON_CONSUMER_STOP_GRACE_MS, 110_000),
  })
  const onSignal = (signal) => consumer.stop(signal).then(() => process.exit(0))
  process.on('SIGTERM', () => onSignal('SIGTERM'))
  process.on('SIGINT', () => onSignal('SIGINT'))

  console.log(`${LOG} ${queueUrl} -> ${appUrl} as ${publicUrl}`)
  await consumer.run()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`${LOG} ${err?.stack ?? err}`)
    process.exit(1)
  })
}
