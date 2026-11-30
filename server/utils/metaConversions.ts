import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { deleteAccountSecret, getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { metaErrorMessage } from '~/server/utils/metaLeadAds'
import { CAPI_BATCH, capiEvent, capiReadFrom, parseCapiState, type CapiEvent, type CapiLead, type CapiState } from '~/utils/metaConversions'

// Sends each clinic's lead stages to its Meta dataset (utils/metaConversions.ts
// says what and why). Run from lead-sequence-cron, which is already scheduled
// every 15 minutes: a stage moved by a booking is moved in SQL
// (lead_auto_stage), out of sight of any route, so reading what changed since
// the last tick is the one place that sees every move however it happened.
// A new *-cron endpoint would also need a hand-made pg_cron job.
//
// What is configured lives in account_secrets: the token is a secret, and the
// dataset id and the cursor are only ever read by the server, beside it.

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const LEAD_COLUMNS = 'id, full_name, email, phone, external_id, external_source, created_at, stage, stage_changed_at'

type LeadRow = CapiLead & { created_at: string; stage: string; stage_changed_at: string }

export interface CapiStatus {
  datasetId: string | null
  hasToken: boolean
  lastSentAt: string | null
  lastCount: number
  lastError: string | null
}

export async function metaConversionsStatus(supabase: SupabaseClient<Database>, accountId: string): Promise<CapiStatus> {
  const [datasetId, token, rawState] = await Promise.all([
    getAccountSecret(supabase, accountId, 'meta_capi_dataset_id'),
    getAccountSecret(supabase, accountId, 'meta_capi_access_token'),
    getAccountSecret(supabase, accountId, 'meta_capi_state'),
  ])
  const state = rawState ? parseCapiState(rawState) : null
  return { datasetId, hasToken: Boolean(token), lastSentAt: state?.lastSentAt ?? null, lastCount: state?.lastCount ?? 0, lastError: state?.lastError ?? null }
}

/** Saves the connection. Starts counting from now: what happened before it was connected is not sent. */
export async function saveMetaConversions(supabase: SupabaseClient<Database>, accountId: string, datasetId: string, token: string | null) {
  await setAccountSecret(supabase, accountId, 'meta_capi_dataset_id', datasetId)
  if (token) await setAccountSecret(supabase, accountId, 'meta_capi_access_token', token)
  const existing = await getAccountSecret(supabase, accountId, 'meta_capi_state')
  if (!existing) await saveState(supabase, accountId, { cursor: new Date().toISOString(), lastError: null })
}

export async function forgetMetaConversions(supabase: SupabaseClient<Database>, accountId: string) {
  for (const name of ['meta_capi_dataset_id', 'meta_capi_access_token', 'meta_capi_state'] as const) await deleteAccountSecret(supabase, accountId, name)
}

/** Asks Meta whether the token can reach the dataset; its name, or why not. */
export async function checkMetaDataset(datasetId: string, token: string): Promise<{ ok: true; name: string | null } | { ok: false; error: string }> {
  try {
    const r = await $fetch<{ name?: string }>(`${useRuntimeConfig().metaGraphBaseUrl}/${datasetId}`, { query: { fields: 'name', access_token: token } })
    return { ok: true, name: r.name ?? null }
  } catch (err) {
    return { ok: false, error: metaErrorMessage(err) }
  }
}

function saveState(supabase: SupabaseClient<Database>, accountId: string, state: CapiState) {
  return setAccountSecret(supabase, accountId, 'meta_capi_state', JSON.stringify(state))
}

/**
 * One clinic's events since the cursor, in one request. Meta refusing leaves
 * the cursor where it was, so the next tick sends them again -- the event ids
 * make a repeat a duplicate Meta discards -- until they are older than Meta
 * accepts, when capiReadFrom moves past them.
 */
export async function sendMetaConversions(supabase: SupabaseClient<Database>, accountId: string, now: Date = new Date()): Promise<{ sent: number; error: string | null }> {
  const [datasetId, token, rawState] = await Promise.all([
    getAccountSecret(supabase, accountId, 'meta_capi_dataset_id'),
    getAccountSecret(supabase, accountId, 'meta_capi_access_token'),
    getAccountSecret(supabase, accountId, 'meta_capi_state'),
  ])
  if (!datasetId || !token) return { sent: 0, error: null }
  const state = parseCapiState(rawState, now)
  const from = capiReadFrom(state, now)
  const until = now.toISOString()

  // Only leads that came from a Meta lead ad: Meta already holds what they
  // typed into its form, and reporting what became of them is what the
  // clinic connected this for. A walk-in, a phone call or a WhatsApp enquiry
  // never gave Meta anything, and is not handed to it here.
  //
  // From the cursor inclusive: a page that ended among rows sharing one
  // timestamp picks the rest up next time, and the ones already sent repeat
  // with the same event id, which Meta discards.
  const [created, moved] = await Promise.all([
    supabase.from('leads').select(LEAD_COLUMNS).eq('account_id', accountId).eq('external_source', 'facebook').is('deleted_at', null).gte('created_at', from).lte('created_at', until).order('created_at').limit(CAPI_BATCH),
    supabase.from('leads').select(LEAD_COLUMNS).eq('account_id', accountId).eq('external_source', 'facebook').is('deleted_at', null).neq('stage', 'new').gte('stage_changed_at', from).lte('stage_changed_at', until).order('stage_changed_at').limit(CAPI_BATCH),
  ])
  const readError = created.error?.message ?? moved.error?.message
  if (readError) {
    await saveState(supabase, accountId, { ...state, lastError: `Could not read the leads: ${readError}` })
    return { sent: 0, error: readError }
  }
  const createdRows = (created.data ?? []) as unknown as LeadRow[]
  const movedRows = (moved.data ?? []) as unknown as LeadRow[]

  // A full page means there may be more: stop at the earlier of the two
  // pages' ends, and the next tick carries on from there.
  let cursor = until
  if (createdRows.length === CAPI_BATCH) cursor = minIso(cursor, createdRows[createdRows.length - 1]!.created_at)
  if (movedRows.length === CAPI_BATCH) cursor = minIso(cursor, movedRows[movedRows.length - 1]!.stage_changed_at)

  const items = [
    ...createdRows.map((lead) => ({ lead, stage: 'new', at: lead.created_at })),
    ...movedRows.map((lead) => ({ lead, stage: lead.stage, at: lead.stage_changed_at })),
  ].filter((i) => ms(i.at) <= ms(cursor))
  const events = items.map((i) => capiEvent(i.lead, i.stage, i.at, sha256)).filter((e): e is CapiEvent => e !== null)

  const url = `${useRuntimeConfig().metaGraphBaseUrl}/${datasetId}/events`
  const post = (data: CapiEvent[]) => $fetch(url, { method: 'POST', body: { data, access_token: token } })
  let sent = events.length
  let refused: string | null = null
  if (events.length > 0) {
    try {
      await post(events)
    } catch (err) {
      // Meta refuses the whole batch for one bad event. One at a time, so a
      // single lead cannot hold back every newer one for days; if none goes
      // through it is the token or the dataset, and the cursor stays put.
      refused = metaErrorMessage(err)
      sent = 0
      if (events.length > 1) {
        for (const e of events) {
          try {
            await post([e])
            sent += 1
          } catch (one) {
            refused = metaErrorMessage(one)
          }
        }
      }
      if (sent === 0) {
        await saveState(supabase, accountId, { ...state, lastError: refused })
        return { sent: 0, error: refused }
      }
    }
  }
  await saveState(supabase, accountId, {
    cursor,
    lastSentAt: sent > 0 ? until : (state.lastSentAt ?? null),
    lastCount: sent > 0 ? sent : (state.lastCount ?? 0),
    lastError: refused ? `${events.length - sent} of ${events.length} refused: ${refused}` : null,
  })
  return { sent, error: refused }
}

/** Every clinic with a dataset connected, one after another. Never throws. */
export async function sweepMetaConversions(supabase: SupabaseClient<Database>): Promise<number> {
  const { data } = await supabase.from('account_secrets').select('account_id').eq('name', 'meta_capi_dataset_id')
  let sent = 0
  for (const { account_id } of (data ?? []) as { account_id: string }[]) {
    try {
      const result = await sendMetaConversions(supabase, account_id)
      sent += result.sent
      if (result.error) console.error('[meta-capi] refused for', account_id, result.error)
    } catch (err) {
      console.error('[meta-capi] failed for', account_id, (err as Error)?.message ?? err)
    }
  }
  return sent
}

// Postgres writes +00:00 and microseconds, toISOString Z and milliseconds: compared as times, not text.
const ms = (iso: string) => new Date(iso).getTime()
const minIso = (a: string, b: string) => (ms(a) <= ms(b) ? a : b)
