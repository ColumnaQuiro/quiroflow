import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it, expect, vi } from 'vitest'
import {
  HTTP_OUTBOX_LOCK_SECONDS,
  deliverHttpOutboxJob,
  drainHttpOutbox,
  httpOutboxNextRunAt,
  httpOutboxRetryDelaySeconds,
  isPrivateAddress,
  postToPublicUrl,
  startOwnEndpoint,
  isRetryableHttpOutboxStatus,
  refuseWebhookUrl,
  withPokedHttpOutboxJob,
  type HttpOutboxFinish,
  type HttpOutboxJob,
  type HttpOutboxKind,
  type HttpOutboxPost,
  type HttpOutboxResult,
  type HttpOutboxStore,
} from '../../server/utils/httpOutbox'

// The outbox that replaces pg_net (20261217210650_http_outbox_replaces_pg_net.sql).
// The claiming itself is SQL (FOR UPDATE SKIP LOCKED, checked against a real
// database when the migration was written); here an in-memory store with the
// same rules -- a row is claimed by one caller, only the attempt holding it
// can finish it, a retry only with attempts left -- drives the worker.

interface Row extends HttpOutboxJob {
  status: 'pending' | 'running' | 'done' | 'failed'
  runAt: number
  lockedUntil: number | null
  lastError: string | null
}

function memoryStore(rows: Row[], clock: { now: number }): HttpOutboxStore & { rows: Row[] } {
  return {
    rows,
    async claim(limit, lockSeconds) {
      const due = rows
        .filter((r) => (r.status === 'pending' && r.runAt <= clock.now) || (r.status === 'running' && (r.lockedUntil ?? 0) < clock.now && r.attempts < r.max_attempts))
        .slice(0, limit)
      for (const r of due) {
        r.status = 'running'
        r.attempts++
        r.lockedUntil = clock.now + lockSeconds * 1000
      }
      return due.map((r) => ({ ...r }))
    },
    async claimOne(id, lockSeconds) {
      const r = rows.find((x) => x.id === id && x.status === 'pending')
      if (!r) return null
      r.status = 'running'
      r.attempts++
      r.lockedUntil = clock.now + lockSeconds * 1000
      return r.attempts
    },
    async finish(id, attempt, result, retryAt): Promise<HttpOutboxFinish> {
      const r = rows.find((x) => x.id === id && x.status === 'running' && x.attempts === attempt)
      if (!r) return null
      r.status = result.ok ? 'done' : retryAt && r.attempts < r.max_attempts ? 'pending' : 'failed'
      if (r.status === 'pending') r.runAt = retryAt!.getTime()
      r.lockedUntil = null
      r.lastError = result.ok ? null : result.error
      return r.status
    },
  }
}

let nextId = 1
function row(kind: HttpOutboxKind, extra: Partial<Row> = {}): Row {
  return {
    id: nextId++,
    kind,
    account_id: '00000000-0000-4000-8000-000000000001',
    url: kind === 'app' ? 'https://app.quiroflow.com/api/automations/receptionist-reply' : 'https://hooks.example.com/quiroflow',
    headers: { 'Content-Type': 'application/json' },
    body: '{"event": "patient.created"}',
    attempts: 0,
    max_attempts: kind === 'app' ? 3 : 8,
    status: 'pending',
    runAt: 0,
    lockedUntil: null,
    lastError: null,
    ...extra,
  }
}

const OK: HttpOutboxResult = { ok: true, status: 200, error: null, retryable: false }
const DOWN: HttpOutboxResult = { ok: false, status: 503, error: 'HTTP 503', retryable: true }
const BAD: HttpOutboxResult = { ok: false, status: 400, error: 'HTTP 400', retryable: false }

describe('retry policy', () => {
  it('backs a webhook off from 30 s to over half an hour, about an hour across its eight attempts', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7].map((n) => httpOutboxRetryDelaySeconds('webhook', n))
    expect(delays).to.deep.equal([30, 60, 120, 240, 480, 960, 1920])
    expect(delays.reduce((a, b) => a + b, 0) / 60).to.be.within(60, 65)
    expect(httpOutboxRetryDelaySeconds('webhook', 20)).to.equal(3600)
  })

  it('retries our own endpoint quickly and inside its ten minutes', () => {
    expect([1, 2].map((n) => httpOutboxRetryDelaySeconds('app', n))).to.deep.equal([30, 120])
  })

  it('retries what could go differently, not what a retry repeats', () => {
    for (const s of [null, 500, 502, 503, 504, 408, 425, 429]) {
      expect(isRetryableHttpOutboxStatus('app', s), `app ${s}`).to.equal(true)
      expect(isRetryableHttpOutboxStatus('webhook', s), `webhook ${s}`).to.equal(true)
    }
    for (const s of [400, 401, 403, 404]) {
      expect(isRetryableHttpOutboxStatus('app', s), `app ${s}`).to.equal(false)
      expect(isRetryableHttpOutboxStatus('webhook', s), `webhook ${s}`).to.equal(true)
    }
    expect(isRetryableHttpOutboxStatus('webhook', 410)).to.equal(false)
    expect(isRetryableHttpOutboxStatus('webhook', 204)).to.equal(false)
  })

  it('schedules the next attempt from the attempt that failed', () => {
    const now = new Date('2026-12-17T10:00:00Z')
    expect(httpOutboxNextRunAt({ kind: 'webhook', attempts: 3 }, DOWN, now)?.toISOString()).to.equal('2026-12-17T10:02:00.000Z')
    expect(httpOutboxNextRunAt({ kind: 'webhook', attempts: 3 }, OK, now)).to.equal(null)
    expect(httpOutboxNextRunAt({ kind: 'app', attempts: 1 }, BAD, now)).to.equal(null)
  })
})

describe('drainHttpOutbox', () => {
  it('delivers what is due, records each outcome, and leaves the rest', async () => {
    const clock = { now: 1_000_000 }
    const store = memoryStore([row('webhook'), row('app'), row('webhook', { runAt: clock.now + 60_000 })], clock)
    const deliver = vi.fn(async (job: HttpOutboxJob) => (job.kind === 'app' ? OK : DOWN))

    const summary = await drainHttpOutbox({ store, deliver, now: () => new Date(clock.now) })

    expect(summary).to.deep.equal({ claimed: 2, done: 1, retrying: 1, failed: 0, lost: 0 })
    expect(deliver).toHaveBeenCalledTimes(2)
    const [webhook, app, later] = store.rows
    expect(app!.status).to.equal('done')
    expect(webhook!.status).to.equal('pending')
    expect(webhook!.runAt).to.equal(clock.now + 30_000)
    expect(webhook!.lastError).to.equal('HTTP 503')
    expect(later!.status).to.equal('pending')
    expect(later!.attempts).to.equal(0)
  })

  it('gives up after the last attempt, and at once on a failure a retry would repeat', async () => {
    const clock = { now: 0 }
    const store = memoryStore([row('webhook', { max_attempts: 2 }), row('app')], clock)
    const deliver = async (job: HttpOutboxJob) => (job.kind === 'app' ? BAD : DOWN)

    await drainHttpOutbox({ store, deliver, now: () => new Date(clock.now) })
    expect(store.rows.map((r) => r.status)).to.deep.equal(['pending', 'failed'])

    clock.now += 31_000
    const second = await drainHttpOutbox({ store, deliver, now: () => new Date(clock.now) })
    expect(second).to.deep.equal({ claimed: 1, done: 0, retrying: 0, failed: 1, lost: 0 })
    expect(store.rows[0]!.attempts).to.equal(2)
  })

  it('counts a delivery that throws as a failure with no response, worth retrying', async () => {
    const clock = { now: 0 }
    const store = memoryStore([row('webhook')], clock)
    const summary = await drainHttpOutbox({ store, deliver: async () => { throw new Error('socket hang up') }, now: () => new Date(clock.now) })
    expect(summary.retrying).to.equal(1)
    expect(store.rows[0]!.lastError).to.equal('socket hang up')
  })

  it('never hands the same row to two drains running at once', async () => {
    const clock = { now: 0 }
    const store = memoryStore(Array.from({ length: 9 }, () => row('webhook')), clock)
    const seen: number[] = []
    const deliver = async (job: HttpOutboxJob) => {
      seen.push(job.id)
      await new Promise((r) => setTimeout(r, 5))
      return OK
    }
    const summaries = await Promise.all([1, 2, 3].map(() => drainHttpOutbox({ store, deliver, limit: 4 })))
    expect(new Set(seen).size).to.equal(seen.length)
    expect(seen.length).to.equal(9)
    expect(summaries.reduce((n, s) => n + s.done, 0)).to.equal(9)
  })

  it('sends no more than `concurrency` at once', async () => {
    const clock = { now: 0 }
    const store = memoryStore(Array.from({ length: 10 }, () => row('webhook')), clock)
    let running = 0
    let most = 0
    const deliver = async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return OK
    }
    const summary = await drainHttpOutbox({ store, deliver, concurrency: 3 })
    expect(most).to.equal(3)
    expect(summary.done).to.equal(10)
  })

  it('takes a row again once its worker has died, and the late finish of the dead one changes nothing', async () => {
    const clock = { now: 0 }
    const store = memoryStore([row('webhook')], clock)
    const [first] = await store.claim(10, HTTP_OUTBOX_LOCK_SECONDS)
    expect(first!.attempts).to.equal(1)
    expect(await store.claim(10, HTTP_OUTBOX_LOCK_SECONDS)).to.deep.equal([])

    clock.now += (HTTP_OUTBOX_LOCK_SECONDS + 1) * 1000
    const summary = await drainHttpOutbox({ store, deliver: async () => OK, now: () => new Date(clock.now) })
    expect(summary.done).to.equal(1)
    expect(store.rows[0]!.attempts).to.equal(2)
    expect(await store.finish(first!.id, 1, DOWN, new Date(clock.now))).to.equal(null)
    expect(store.rows[0]!.status).to.equal('done')
  })

  it('reports a row it could not record as not recorded, without failing the others', async () => {
    const clock = { now: 0 }
    const store = memoryStore([row('webhook'), row('webhook')], clock)
    const finish = store.finish.bind(store)
    let calls = 0
    store.finish = async (...args) => (calls++ === 0 ? Promise.reject(new Error('connection reset')) : finish(...args))
    const summary = await drainHttpOutbox({ store, deliver: async () => OK, concurrency: 1 })
    expect(summary).to.deep.equal({ claimed: 2, done: 1, retrying: 0, failed: 0, lost: 1 })
  })
})

describe('withPokedHttpOutboxJob', () => {
  it('just runs a call with no outboxId', async () => {
    const store = memoryStore([], { now: 0 })
    expect(await withPokedHttpOutboxJob(store, undefined, async () => ({ status: 'sent' }))).to.deep.equal({ status: 'sent' })
  })

  it('claims the row first, and does nothing when the worker has it already', async () => {
    const clock = { now: 0 }
    const store = memoryStore([row('app')], clock)
    const id = store.rows[0]!.id
    const run = vi.fn(async () => ({ status: 'sent' }))

    expect(await withPokedHttpOutboxJob(store, id, run)).to.deep.equal({ status: 'sent' })
    expect(store.rows[0]!.status).to.equal('done')
    expect(await withPokedHttpOutboxJob(store, id, run)).to.deep.equal({ status: 'already_claimed' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('records a server failure for a retry and passes the error on', async () => {
    const clock = { now: 0 }
    const store = memoryStore([row('app')], clock)
    const err = Object.assign(new Error('boom'), { statusCode: 500, statusMessage: 'The receptionist could not answer this conversation' })
    await expect(withPokedHttpOutboxJob(store, store.rows[0]!.id, async () => { throw err }, () => new Date(clock.now))).rejects.toBe(err)
    expect(store.rows[0]!.status).to.equal('pending')
    expect(store.rows[0]!.runAt).to.equal(30_000)
    expect(store.rows[0]!.lastError).to.equal('The receptionist could not answer this conversation')
  })

  it('does not retry a call the endpoint refused as malformed', async () => {
    const store = memoryStore([row('app')], { now: 0 })
    const err = Object.assign(new Error('bad'), { statusCode: 400 })
    await expect(withPokedHttpOutboxJob(store, store.rows[0]!.id, async () => { throw err })).rejects.toBe(err)
    expect(store.rows[0]!.status).to.equal('failed')
  })
})

describe('deliverHttpOutboxJob', () => {
  const publicDns = async () => ['93.184.216.34']

  function fakePost(status = 200, text = '') {
    return vi.fn<HttpOutboxPost>(async () => ({ status, text }))
  }

  it('calls our own endpoint on the worker\'s origin with the cron secret added, never a stored host', async () => {
    const post = fakePost()
    const job = { ...row('app'), url: 'https://somewhere-else.example/api/automations/receptionist-reply', body: '{"kind":"lead"}' }
    const result = await deliverHttpOutboxJob(job, { appOrigin: 'http://app:3000', cronSecret: 's3cret', post })
    expect(result.ok).to.equal(true)
    const [url, init] = post.mock.calls[0]!
    expect(url).to.equal('http://app:3000/api/automations/receptionist-reply')
    expect(init.headers['x-cron-secret']).to.equal('s3cret')
    expect(init.body).to.equal('{"kind":"lead"}')
  })

  // The receptionist builds a deposit's pay link from its request's origin:
  // reached as http://app:3000, it must still see the public host it was
  // dispatched under.
  it('arrives at the app with the Host and scheme the row was written under', async () => {
    const seen: { host?: string; proto?: string; secret?: string; body?: string }[] = []
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        seen.push({ host: req.headers.host, proto: req.headers['x-forwarded-proto'] as string, secret: req.headers['x-cron-secret'] as string, body })
        res.end('{"status":"sent"}')
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try {
      const { port } = server.address() as AddressInfo
      const job = { ...row('app'), url: 'https://app.quiroflow.com/api/automations/receptionist-reply', body: '{"kind":"lead","id":"x"}' }
      const result = await deliverHttpOutboxJob(job, { appOrigin: `http://127.0.0.1:${port}`, cronSecret: 's3cret' })
      expect(result).to.deep.equal({ ok: true, status: 200, error: null, retryable: false })
      expect(seen).to.deep.equal([{ host: 'app.quiroflow.com', proto: 'https', secret: 's3cret', body: '{"kind":"lead","id":"x"}' }])
    } finally {
      server.close()
    }
  })

  it('refuses an app path it does not know, without calling anything', async () => {
    const post = fakePost()
    const job = { ...row('app'), url: 'https://app.quiroflow.com/api/account/delete' }
    const result = await deliverHttpOutboxJob(job, { appOrigin: 'http://app:3000', cronSecret: 's', post })
    expect(result).to.include({ ok: false, retryable: false })
    expect(post).not.toHaveBeenCalled()
  })

  it('sends a webhook exactly as signed in the database, and no cron secret', async () => {
    const post = fakePost(204)
    const job = { ...row('webhook'), headers: { 'Content-Type': 'application/json', 'X-QuiroFlow-Signature': 'abc' }, body: '{"data": {}, "event": "patient.created"}' }
    const result = await deliverHttpOutboxJob(job, { appOrigin: 'http://app:3000', cronSecret: 's', post, resolve: publicDns })
    expect(result).to.deep.equal({ ok: true, status: 204, error: null, retryable: false })
    const [url, init] = post.mock.calls[0]!
    expect(url).to.equal('https://hooks.example.com/quiroflow')
    expect(init.body).to.equal(job.body)
    expect(init.headers).to.deep.equal(job.headers)
    expect(init.hostHeader).to.equal(undefined)
  })

  it('records a subscriber\'s error with its status and a piece of its answer', async () => {
    const result = await deliverHttpOutboxJob(row('webhook'), { appOrigin: '', cronSecret: '', post: fakePost(503, 'maintenance'), resolve: publicDns })
    expect(result).to.deep.equal({ ok: false, status: 503, error: 'HTTP 503: maintenance', retryable: true })
    const gone = await deliverHttpOutboxJob(row('webhook'), { appOrigin: '', cronSecret: '', post: fakePost(410), resolve: publicDns })
    expect(gone.retryable).to.equal(false)
    const moved = await deliverHttpOutboxJob(row('webhook'), { appOrigin: '', cronSecret: '', post: fakePost(302), resolve: publicDns })
    expect(moved).to.include({ ok: false, status: 302 })
  })

  it('treats no answer as worth retrying', async () => {
    const post = vi.fn<HttpOutboxPost>(async () => { throw new Error('connect ECONNREFUSED') })
    const result = await deliverHttpOutboxJob(row('webhook'), { appOrigin: '', cronSecret: '', post, resolve: publicDns })
    expect(result).to.include({ ok: false, status: null, retryable: true })
  })

  it('never calls a webhook inside our own network', async () => {
    const post = fakePost()
    for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://localhost:3000/api/x', 'http://10.0.1.5/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://app.internal/']) {
      const result = await deliverHttpOutboxJob({ ...row('webhook'), url }, { appOrigin: '', cronSecret: '', post, resolve: publicDns })
      expect(result, url).to.include({ ok: false, retryable: false })
    }
    const sneaky = await deliverHttpOutboxJob(row('webhook'), { appOrigin: '', cronSecret: '', post, resolve: async () => ['93.184.216.34', '172.31.0.10'] })
    expect(sneaky).to.include({ ok: false, retryable: false })
    expect(post).not.toHaveBeenCalled()
  })
})

describe('isPrivateAddress / refuseWebhookUrl', () => {
  it('knows what is not on the public internet', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe']) {
      expect(isPrivateAddress(ip), ip).to.equal(true)
    }
    for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) {
      expect(isPrivateAddress(ip), ip).to.equal(false)
    }
  })

  it('retries a name that did not resolve, and refuses one that is not a URL', async () => {
    expect(await refuseWebhookUrl('https://hooks.example.com/x', async () => { throw new Error('ENOTFOUND') })).to.include({ retryable: true })
    expect(await refuseWebhookUrl('not a url', async () => [])).to.include({ retryable: false })
    expect(await refuseWebhookUrl('ftp://example.com/', async () => ['93.184.216.34'])).to.include({ retryable: false })
    expect(await refuseWebhookUrl('https://example.com/', async () => ['93.184.216.34'])).to.equal(null)
  })
})

describe('postToPublicUrl', () => {
  it('refuses an address inside our own network before connecting', async () => {
    for (const url of ['http://127.0.0.1:9/hook', 'http://[::ffff:127.0.0.1]:9/', 'http://localhost:9/']) {
      await expect(postToPublicUrl(url, { headers: {}, body: '{}', timeoutMs: 500 }), url).rejects.toThrow('Not a public address')
    }
  })
})

describe('startOwnEndpoint', () => {
  it('calls this server, whatever host the request came in under', async () => {
    const seen: { host?: string; secret?: unknown; url?: string }[] = []
    const server = createServer((req, res) => {
      seen.push({ host: req.headers.host, secret: req.headers['x-cron-secret'], url: req.url })
      res.end('{}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    vi.stubEnv('NITRO_PORT', String((server.address() as { port: number }).port))
    try {
      await startOwnEndpoint('https://somewhere-else.example', '/api/import/x', 's3cret', { timeoutMs: 1000 })
    } finally {
      vi.unstubAllEnvs()
      server.close()
    }
    expect(seen).to.deep.equal([{ host: 'somewhere-else.example', secret: 's3cret', url: '/api/import/x' }])
  })
})
