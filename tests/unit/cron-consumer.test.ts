import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  amzDate,
  createConsumer,
  createCredentialProvider,
  createEndpointCaller,
  createSqsClient,
  parseCronMessage,
  regionFromQueueUrl,
  signV4,
} from '../../scripts/cron-consumer.mjs'

// scripts/cron-consumer.mjs: EventBridge Scheduler ticks on SQS -> POST the
// app's *-cron endpoints (the AWS replacement for pg_cron's net.http_post).

const QUEUE = 'https://sqs.eu-west-1.amazonaws.com/353744712717/quiroflow-prod-cron'
const tick = (job: string, path: string) => JSON.stringify({ kind: 'cron', job, path })

describe('parseCronMessage', () => {
  it('reads the body every schedule in infra/cdk sends', () => {
    expect(parseCronMessage(tick('verifactu-1min', '/api/automations/verifactu-cron')))
      .toEqual({ ok: true, job: 'verifactu-1min', path: '/api/automations/verifactu-cron' })
  })

  it.each([
    ['not JSON', 'hello'],
    ['another kind', JSON.stringify({ kind: 'webhook', job: 'x', path: '/api/a-cron' })],
    ['a path that is not a cron endpoint', tick('x', '/api/account/delete')],
    ['a full URL', tick('x', 'https://evil.example/api/a-cron')],
    ['a path that climbs', tick('x', '/api/../admin/a-cron')],
    ['a doubled slash', tick('x', '/api//a-cron')],
    ['a query string', tick('x', '/api/a-cron?x=1')],
    ['no job', JSON.stringify({ kind: 'cron', path: '/api/a-cron' })],
  ])('refuses %s, so the secret only goes to a cron endpoint', (_label, body) => {
    expect(parseCronMessage(body).ok).toBe(false)
  })
})

describe('regionFromQueueUrl', () => {
  it('takes the region from the queue URL', () => {
    expect(regionFromQueueUrl(QUEUE)).toBe('eu-west-1')
    expect(regionFromQueueUrl('http://localhost:9324/000/q')).toBeNull()
  })
})

describe('signV4', () => {
  // AWS's own SigV4 test suite (post-vanilla / get-vanilla).
  const credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }
  const now = new Date(Date.UTC(2015, 7, 30, 12, 36, 0))
  const base = { url: 'https://example.amazonaws.com/', headers: {}, body: '', region: 'us-east-1', service: 'service', now, credentials }

  it('matches post-vanilla', () => {
    expect(signV4({ ...base, method: 'POST' }).authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b',
    )
  })

  it('matches get-vanilla', () => {
    expect(signV4({ ...base, method: 'GET' }).authorization).toContain('Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31')
  })

  it('signs the session token of role credentials', () => {
    const h = signV4({ ...base, method: 'POST', credentials: { ...credentials, sessionToken: 'TOKEN' } })
    expect(h['x-amz-security-token']).toBe('TOKEN')
    expect(h.authorization).toContain('SignedHeaders=host;x-amz-date;x-amz-security-token,')
    expect(h).not.toHaveProperty('host')
  })

  it('formats x-amz-date', () => {
    expect(amzDate(new Date('2026-12-18T09:30:05.123Z'))).toBe('20261218T093005Z')
  })
})

describe('createCredentialProvider', () => {
  it('prefers keys in the environment', async () => {
    const get = createCredentialProvider({ env: { AWS_ACCESS_KEY_ID: 'A', AWS_SECRET_ACCESS_KEY: 'S' }, fetchImpl: () => { throw new Error('no IMDS') } })
    expect(await get()).toEqual({ accessKeyId: 'A', secretAccessKey: 'S', sessionToken: undefined })
  })

  it('uses IMDSv2 and refreshes five minutes before expiry', async () => {
    let clock = Date.parse('2026-12-18T09:00:00Z')
    const calls: string[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.endsWith('/api/token')) return new Response('imds-token')
      expect((init?.headers as Record<string, string>)['x-aws-ec2-metadata-token']).toBe('imds-token')
      if (url.endsWith('/security-credentials/')) return new Response('quiroflow-host\n')
      return Response.json({ AccessKeyId: 'ASIA', SecretAccessKey: 'S', Token: 'T', Expiration: '2026-12-18T10:00:00Z' })
    }) as typeof fetch
    const get = createCredentialProvider({ env: {}, fetchImpl, now: () => clock })

    expect(await get()).toMatchObject({ accessKeyId: 'ASIA', sessionToken: 'T' })
    expect(calls).toEqual([
      'PUT http://169.254.169.254/latest/api/token',
      'GET http://169.254.169.254/latest/meta-data/iam/security-credentials/',
      'GET http://169.254.169.254/latest/meta-data/iam/security-credentials/quiroflow-host',
    ])
    clock += 50 * 60_000
    await get()
    expect(calls).toHaveLength(3)
    clock += 6 * 60_000
    await get()
    expect(calls).toHaveLength(6)
  })
})

describe('createSqsClient', () => {
  it('speaks AWS JSON 1.0 to the queue region, signed', async () => {
    const seen: Array<{ url: string, headers: Record<string, string>, body: Record<string, unknown> }> = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) })
      if ((init.headers as Record<string, string>)['x-amz-target'] === 'AmazonSQS.ReceiveMessage') {
        return Response.json({ Messages: [{ MessageId: 'm1', ReceiptHandle: 'r1', Body: 'b', Attributes: { SentTimestamp: '1766050000000', ApproximateReceiveCount: '2' } }] })
      }
      return new Response('{}')
    }) as typeof fetch
    const sqs = createSqsClient({ queueUrl: QUEUE, region: 'eu-west-1', credentials: async () => ({ accessKeyId: 'A', secretAccessKey: 'S' }), fetchImpl })

    expect(await sqs.receive({ max: 5, waitSeconds: 20 }))
      .toEqual([{ id: 'm1', receiptHandle: 'r1', body: 'b', sentAt: 1766050000000, receiveCount: 2 }])
    await sqs.delete('r1')
    await sqs.changeVisibility('r1', 0)

    expect(seen.map((s) => s.url)).toEqual(Array(3).fill('https://sqs.eu-west-1.amazonaws.com/'))
    expect(seen[0].headers['content-type']).toBe('application/x-amz-json-1.0')
    expect(seen[0].headers.authorization).toMatch(/Credential=A\/\d{8}\/eu-west-1\/sqs\/aws4_request/)
    expect(seen[0].body).toMatchObject({ QueueUrl: QUEUE, MaxNumberOfMessages: 5, WaitTimeSeconds: 20 })
    expect(seen[1]).toMatchObject({ headers: { 'x-amz-target': 'AmazonSQS.DeleteMessage' }, body: { QueueUrl: QUEUE, ReceiptHandle: 'r1' } })
    expect(seen[2]).toMatchObject({ headers: { 'x-amz-target': 'AmazonSQS.ChangeMessageVisibility' }, body: { ReceiptHandle: 'r1', VisibilityTimeout: 0 } })
  })

  it('names the SQS error', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ __type: 'com.amazonaws.sqs#AccessDenied', message: 'not authorized' }), { status: 400 })) as unknown as typeof fetch
    const sqs = createSqsClient({ queueUrl: QUEUE, region: 'eu-west-1', credentials: async () => ({ accessKeyId: 'A', secretAccessKey: 'S' }), fetchImpl })
    await expect(sqs.delete('r')).rejects.toThrow('SQS DeleteMessage: HTTP 400 AccessDenied: not authorized')
  })
})

describe('createEndpointCaller', () => {
  let close: (() => void) | null = null
  afterEach(() => { close?.(); close = null })

  it('POSTs the app with the secret, as the public host', async () => {
    const got: Array<{ method?: string, url?: string, headers: IncomingHttpHeaders, body: string }> = []
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        got.push({ method: req.method, url: req.url, headers: req.headers, body })
        res.statusCode = 202
        res.end('ok')
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    close = () => server.close()
    const { port } = server.address() as AddressInfo

    const call = createEndpointCaller({ appUrl: `http://127.0.0.1:${port}`, publicUrl: 'https://app.quiroflow.com', secret: 's3cret', timeoutMs: 5_000 })
    expect(await call('/api/automations/verifactu-cron')).toEqual({ status: 202, text: 'ok' })
    expect(got[0]).toMatchObject({ method: 'POST', url: '/api/automations/verifactu-cron', body: '{}' })
    expect(got[0].headers).toMatchObject({ 'host': 'app.quiroflow.com', 'x-forwarded-proto': 'https', 'x-cron-secret': 's3cret' })
  })

  it('rejects when the app does not answer in time', async () => {
    const server = createServer(() => { /* never answers */ })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    close = () => { server.closeAllConnections(); server.close() }
    const { port } = server.address() as AddressInfo
    const call = createEndpointCaller({ appUrl: `http://127.0.0.1:${port}`, publicUrl: 'https://app.quiroflow.com', secret: 's', timeoutMs: 100 })
    await expect(call('/api/a-cron')).rejects.toThrow('no answer in 100 ms')
  })
})

// ------------------------------------------------------------------ consumer

type Msg = { id: string, receiptHandle: string, body: string, sentAt: number, receiveCount: number }

function fakeQueue() {
  const deleted: string[] = []
  const visibility: Array<[string, number]> = []
  const batches: Msg[][] = []
  let waiting: ((m: Msg[]) => void) | null = null
  return {
    deleted,
    visibility,
    push(batch: Msg[]) {
      if (waiting) { const w = waiting; waiting = null; w(batch) } else batches.push(batch)
    },
    sqs: {
      receive: ({ signal }: { signal?: AbortSignal }) => new Promise<Msg[]>((resolve, reject) => {
        const next = batches.shift()
        if (next) return resolve(next)
        waiting = resolve
        signal?.addEventListener('abort', () => reject(new Error('aborted')))
      }),
      delete: async (r: string) => { deleted.push(r) },
      changeVisibility: async (r: string, s: number) => { visibility.push([r, s]) },
    },
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

const msg = (id: string, job: string, sentAt: number, path = `/api/automations/${job}-cron`): Msg =>
  ({ id, receiptHandle: `rh-${id}`, body: tick(job, path), sentAt, receiveCount: 1 })

describe('createConsumer', () => {
  const quiet = { log: () => {}, logError: () => {} }

  it('deletes a tick only when the call answers 2xx', async () => {
    const q = fakeQueue()
    const statuses: Record<string, number> = { '/api/automations/good-cron': 200, '/api/automations/bad-cron': 500 }
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: async (p) => ({ status: statuses[p], text: '' }), now: () => 1_000, ...quiet })

    expect(await c.accept({ ...msg('1', 'good', 900), receivedAt: 1_000 })).toBe('done')
    expect(await c.accept({ ...msg('2', 'bad', 900), receivedAt: 1_000 })).toBe('failed')
    expect(q.deleted).toEqual(['rh-1'])
    // A failed tick is neither deleted nor released: the visibility timeout
    // brings it back and the third receive sends it to the DLQ.
    expect(q.visibility).toEqual([])
  })

  it('leaves a message that is not a tick for the dead-letter queue', async () => {
    const q = fakeQueue()
    const calls: string[] = []
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: async (p) => { calls.push(p); return { status: 200, text: '' } }, ...quiet })
    expect(await c.accept({ id: 'x', receiptHandle: 'rh-x', body: tick('x', '/api/account/delete'), sentAt: 0, receiveCount: 1, receivedAt: 0 })).toBe('invalid')
    expect(calls).toEqual([])
    expect(q.deleted).toEqual([])
    expect(c.held).toBe(0)
  })

  it('a network failure is a failed try, not a crash', async () => {
    const q = fakeQueue()
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: async () => { throw new Error('ECONNREFUSED') }, ...quiet })
    expect(await c.accept({ ...msg('1', 'job', 0), receivedAt: 0 })).toBe('failed')
    expect(q.deleted).toEqual([])
  })

  it('runs one call per job at a time, and drops ticks a later call covered', async () => {
    let clock = 10_000
    const q = fakeQueue()
    const first = deferred<{ status: number, text: string }>()
    const calls: string[] = []
    const c = createConsumer({
      sqs: q.sqs as never,
      callEndpoint: (p) => { calls.push(p); return calls.length === 1 ? first.promise : Promise.resolve({ status: 200, text: '' }) },
      now: () => clock,
      ...quiet,
    })

    // A backlog: two minute-ticks sent before the first call starts...
    const a = c.accept({ ...msg('a', 'verifactu', 7_000), receivedAt: clock })
    const b = c.accept({ ...msg('b', 'verifactu', 8_000), receivedAt: clock })
    const other = c.accept({ ...msg('o', 'birthday', 9_000), receivedAt: clock })
    clock += 1_000
    // ...and one sent while the first call is running.
    const d = c.accept({ ...msg('d', 'verifactu', clock), receivedAt: clock })

    await other
    expect(calls).toEqual(['/api/automations/verifactu-cron', '/api/automations/birthday-cron'])
    expect(c.held).toBe(3)

    first.resolve({ status: 200, text: '' })
    expect(await a).toBe('done')
    expect(await b).toBe('covered')
    // Sent after the first call started: it gets its own call.
    expect(await d).toBe('done')
    expect(calls.filter((p) => p.includes('verifactu'))).toHaveLength(2)
    expect(q.deleted.sort()).toEqual(['rh-a', 'rh-b', 'rh-d', 'rh-o'])
    expect(c.held).toBe(0)
  })

  it('a failed call covers nothing', async () => {
    const q = fakeQueue()
    let n = 0
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: async () => ({ status: n++ === 0 ? 503 : 200, text: '' }), now: () => 5_000, ...quiet })
    const a = c.accept({ ...msg('a', 'job', 1_000), receivedAt: 5_000 })
    const b = c.accept({ ...msg('b', 'job', 2_000), receivedAt: 5_000 })
    expect([await a, await b]).toEqual(['failed', 'done'])
    expect(q.deleted).toEqual(['rh-b'])
  })

  it('renews visibility for a tick that waited behind a long call', async () => {
    let clock = 0
    const q = fakeQueue()
    const first = deferred<{ status: number, text: string }>()
    let n = 0
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: () => (n++ === 0 ? first.promise : Promise.resolve({ status: 200, text: '' })), now: () => clock, ...quiet })
    c.accept({ ...msg('a', 'job', 0), receivedAt: 0 })
    const b = c.accept({ ...msg('b', 'job', 1), receivedAt: 0 })
    await new Promise((r) => setTimeout(r, 0)) // the first call has started
    clock = 90_000
    first.resolve({ status: 500, text: '' })
    expect(await b).toBe('done')
    expect(q.visibility).toEqual([['rh-b', 300]])
  })

  it('receives no more than it may hold', async () => {
    const q = fakeQueue()
    const asked: number[] = []
    const hang = deferred<{ status: number, text: string }>()
    const sqs = { ...q.sqs, receive: (o: { max: number, signal?: AbortSignal }) => { asked.push(o.max); return q.sqs.receive(o) } }
    const c = createConsumer({ sqs: sqs as never, callEndpoint: () => hang.promise, maxInflight: 3, ...quiet })
    const running = c.run()
    q.push([msg('1', 'a', 0), msg('2', 'b', 0)])
    await new Promise((r) => setTimeout(r, 10))
    expect(asked).toEqual([3, 1])
    hang.resolve({ status: 200, text: '' })
    await c.stop('test')
    await running
  })

  it('on SIGTERM: stops receiving, finishes the call in flight, hands back the rest', async () => {
    const q = fakeQueue()
    const first = deferred<{ status: number, text: string }>()
    const calls: string[] = []
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: (p) => { calls.push(p); return first.promise }, ...quiet })
    const running = c.run()
    q.push([msg('a', 'job', 0), msg('b', 'job', 1)])
    await new Promise((r) => setTimeout(r, 10))

    const stopped = c.stop('SIGTERM')
    await running // the long poll is aborted at once
    let done = false
    void stopped.then(() => { done = true })
    await new Promise((r) => setTimeout(r, 10))
    expect(done).toBe(false) // still waiting for the call in flight

    first.resolve({ status: 200, text: '' })
    await stopped
    expect(calls).toHaveLength(1)
    expect(q.deleted).toEqual(['rh-a'])
    expect(q.visibility).toEqual([['rh-b', 0]])
  })

  it('gives up waiting after the grace period', async () => {
    const q = fakeQueue()
    const errors: string[] = []
    const c = createConsumer({ sqs: q.sqs as never, callEndpoint: () => new Promise(() => {}), stopGraceMs: 20, log: () => {}, logError: (l) => errors.push(l) })
    void c.accept({ ...msg('a', 'job', 0), receivedAt: 0 })
    await new Promise((r) => setTimeout(r, 0)) // the call has started
    await c.stop('SIGTERM')
    expect(errors.join('\n')).toContain('still running after 20 ms')
  })

  it('backs off while SQS fails, then carries on', async () => {
    const q = fakeQueue()
    let fails = 2
    const slept: number[] = []
    const sqs = { ...q.sqs, receive: (o: { signal?: AbortSignal }) => (fails-- > 0 ? Promise.reject(new Error('AccessDenied')) : q.sqs.receive(o)) }
    const c = createConsumer({ sqs: sqs as never, callEndpoint: async () => ({ status: 200, text: '' }), sleep: async (ms) => { slept.push(ms) }, ...quiet })
    const running = c.run()
    await new Promise((r) => setTimeout(r, 10))
    expect(slept).toEqual([2_000, 4_000])
    await c.stop('test')
    await running
  })
})
