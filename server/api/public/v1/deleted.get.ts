import { ApiError, badRequest, defineApiHandler } from '~/server/utils/publicApi'
import { loose } from '~/server/utils/publicApiHandlers'
import { listEnvelope, parsePagination } from '~/server/utils/publicApiQuery'
import type { ApiScope } from '~/utils/apiContract'

// What was deleted since a date, so an integration that keeps a copy can
// remove it too. Ids, type and time only: the record is gone, and so is
// everything that was in it.
//
// Filled by triggers (20261212063444_api_deleted_records.sql): a patient
// deleted or merged into another, an appointment deleted from the calendar or
// taken with its patient. Cancelling is not deleting -- a cancelled
// appointment is still in GET /appointments with status "cancelled".

const TYPES: Record<string, ApiScope> = { patient: 'patients:read', appointment: 'appointments:read' }
const ALLOWED_PARAMS = new Set(['since', 'type', 'page', 'page_size'])

export default defineApiHandler({ scope: null }, async ({ event, supabase, accountId, scopes }) => {
  const q = getQuery(event)
  // The same rule as every list endpoint: a parameter we do not read is a
  // 400, never silently ignored.
  const unknown = Object.keys(q).find((k) => !ALLOWED_PARAMS.has(k))
  if (unknown) throw badRequest(`Unknown parameter "${unknown}". Accepted: since, type, page, page_size.`, unknown)

  const since = typeof q.since === 'string' ? q.since : ''
  if (!since) throw badRequest('"since" is required: an ISO 8601 datetime, e.g. since=2026-03-01T00:00:00Z.', 'since')
  if (Number.isNaN(Date.parse(since))) throw badRequest(`"since" must be an ISO 8601 datetime, got "${since}".`, 'since')

  const type = typeof q.type === 'string' && q.type !== '' ? q.type : undefined
  if (type !== undefined && !(type in TYPES)) throw badRequest(`"type" must be one of: ${Object.keys(TYPES).join(', ')}. Got "${type}".`, 'type')

  // Each type is read with the scope that reads the records themselves, so a
  // token that cannot list patients cannot learn which ones were deleted.
  // Without ?type, the feed holds whatever this token may read.
  const wanted = type ? [type] : Object.keys(TYPES).filter((t) => scopes.includes(TYPES[t]))
  const missing = wanted.find((t) => !scopes.includes(TYPES[t]))
  if (missing || wanted.length === 0) {
    const needed = missing ? `the "${TYPES[missing]}" scope` : 'the "patients:read" or "appointments:read" scope'
    throw new ApiError('forbidden', `This token is missing ${needed}. Create a token with it in QuiroFlow under Settings → Developers → API & Tokens.`)
  }

  const pagination = parsePagination(event)
  const sinceIso = new Date(since).toISOString()
  const query = () =>
    loose(supabase)
      .from('api_deleted_records')
      .select('resource_type, resource_id, deleted_at', { count: 'exact' })
      .eq('account_id', accountId)
      .in('resource_type', wanted)
      // Inclusive: something deleted at exactly the time a caller last saw
      // comes back again rather than being missed. Removing twice is harmless.
      .gte('deleted_at', sinceIso)

  const { data, error, count } = await query()
    .order('deleted_at', { ascending: true })
    .order('resource_id', { ascending: true })
    .range(pagination.offset, pagination.offset + pagination.pageSize - 1)
  if (error?.code === 'PGRST103') {
    const { count: total } = await query().limit(0)
    return listEnvelope(event, [], total ?? 0, pagination)
  }
  if (error) throw new ApiError('server_error', error.message)

  const rows = (data ?? []) as { resource_type: string; resource_id: string; deleted_at: string }[]
  return listEnvelope(
    event,
    rows.map((r) => ({ id: r.resource_id, type: r.resource_type, deleted_at: new Date(r.deleted_at).toISOString() })),
    count ?? 0,
    pagination,
  )
})
