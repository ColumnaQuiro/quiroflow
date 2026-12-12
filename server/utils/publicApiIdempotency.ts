import { createHash } from 'node:crypto'
import type { H3Event } from 'h3'
import { IDEMPOTENCY_KEY_MAX_LENGTH, IDEMPOTENCY_KEY_TTL_HOURS } from '~/utils/apiContract'
import { ApiError, badRequest } from '~/server/utils/publicApi'
import { loose } from '~/server/utils/publicApiHandlers'

// Idempotency-Key on POST: a retry of a request whose answer never arrived
// (a timeout, a dropped connection, a crashed worker on the caller's side)
// must not create a second patient or a second booking. The caller sends the
// same key; the first request claims it in api_idempotency_keys, and every
// later one with that key gets the stored answer back.
//
// Only what was ANSWERED is stored. A request that failed releases its key,
// so retrying it runs it again -- a validation error is refused again, and a
// failure on our side gets another go instead of being replayed for a day.

// A claim that never finished: the function answering it died or timed out.
// Netlify stops a function long before this, so a claim this old will never
// be completed by anyone, and leaving it would refuse that key for a day.
const ABANDONED_AFTER_MS = 2 * 60 * 1000

interface StoredKey {
  method: string
  path: string
  request_hash: string
  status_code: number | null
  response: unknown
  created_at: string
}

export type IdempotencyClaim =
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'claimed'; finish: (status: number, body: unknown) => Promise<void>; release: () => Promise<void> }

export async function claimIdempotencyKey(
  event: H3Event,
  supabase: unknown,
  auth: { accountId: string; tokenId: string },
): Promise<IdempotencyClaim | null> {
  const raw = getHeader(event, 'idempotency-key')
  if (raw === undefined) return null
  const key = raw.trim()
  if (!key || key.length > IDEMPOTENCY_KEY_MAX_LENGTH || /[^\x20-\x7e]/.test(key)) {
    throw badRequest(`Idempotency-Key must be 1 to ${IDEMPOTENCY_KEY_MAX_LENGTH} printable ASCII characters. A UUID is a good choice.`, 'Idempotency-Key')
  }

  const db = loose(supabase)
  const table = () => db.from('api_idempotency_keys')
  const path = event.path.split('?')[0]
  const requestHash = await hashRequest(event, path)
  const now = Date.now()
  const cutoff = new Date(now - IDEMPOTENCY_KEY_TTL_HOURS * 3600 * 1000).toISOString()

  // Housekeeping as part of the claim, so no cron is needed: this token's
  // expired keys go first, which also frees an expired key being reused.
  await table().delete().eq('token_id', auth.tokenId).lt('created_at', cutoff)

  const row = { token_id: auth.tokenId, key, account_id: auth.accountId, method: event.method, path, request_hash: requestHash }

  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await table().insert(row as never)
    if (!error) {
      return {
        kind: 'claimed',
        finish: async (status, body) => {
          const { error: saveError } = await table().update({ status_code: status, response: body } as never).eq('token_id', auth.tokenId).eq('key', key)
          // A claim left open would answer 409 to every retry; without the
          // stored answer, the next retry simply runs again.
          if (saveError) await table().delete().eq('token_id', auth.tokenId).eq('key', key)
        },
        release: async () => {
          await table().delete().eq('token_id', auth.tokenId).eq('key', key)
        },
      }
    }
    if (error.code !== '23505') {
      // The table being unreachable must not take the endpoint down with it:
      // the request runs as it would have without the header.
      console.error('[public-api] idempotency claim failed', error.message)
      return null
    }

    const { data } = await table()
      .select('method, path, request_hash, status_code, response, created_at')
      .eq('token_id', auth.tokenId)
      .eq('key', key)
      .maybeSingle()
    const stored = data as StoredKey | null
    if (!stored) continue // released between our insert and this read: claim it again

    if (stored.method !== event.method || stored.path !== path || stored.request_hash !== requestHash) {
      throw new ApiError(
        'conflict',
        `This Idempotency-Key was already used for a different request (${stored.method} ${stored.path}${stored.path === path ? ' with another body' : ''}). Use a new key for a new request.`,
        'Idempotency-Key',
      )
    }
    if (stored.status_code !== null) return { kind: 'replay', status: stored.status_code, body: stored.response }

    if (now - new Date(stored.created_at).getTime() < ABANDONED_AFTER_MS) {
      throw new ApiError('conflict', 'A request with this Idempotency-Key is still being processed. Retry in a few seconds.', 'Idempotency-Key')
    }
    await table().delete().eq('token_id', auth.tokenId).eq('key', key).is('status_code', null)
  }
  throw new ApiError('conflict', 'A request with this Idempotency-Key is still being processed. Retry in a few seconds.', 'Idempotency-Key')
}

// The same JSON sent again with its keys in another order or spaced
// differently is the same request: a client library re-serialising its retry
// should not be told it reused a key.
async function hashRequest(event: H3Event, path: string) {
  // A multipart upload (POST /history/files) is sent with a boundary its
  // client makes up afresh for every attempt, so its bytes never match a
  // retry's. Its parts do: compared by name, filename, type and content.
  if ((getHeader(event, 'content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
    const parts = (await readMultipartFormData(event).catch(() => undefined)) ?? []
    const canonical = parts
      .map((p) => ({ name: p.name ?? '', filename: p.filename ?? null, type: p.type ?? null, sha256: createHash('sha256').update(p.data).digest('hex') }))
      .sort((a, b) => (a.name === b.name ? a.sha256.localeCompare(b.sha256) : a.name.localeCompare(b.name)))
    return createHash('sha256').update(`${event.method} ${path}\n${stableStringify(canonical)}`).digest('hex')
  }
  const raw = (await readRawBody(event).catch(() => undefined)) ?? ''
  let canonical = raw
  try {
    canonical = stableStringify(JSON.parse(raw))
  } catch {
    // Not JSON: the endpoint will say so; hash the bytes as they came.
  }
  return createHash('sha256').update(`${event.method} ${path}\n${canonical}`).digest('hex')
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
