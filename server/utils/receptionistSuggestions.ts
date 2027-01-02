import { HANDOVER_NOTE_PREFIX_EN } from '~/utils/receptionistStaffNotesEn'
import type Anthropic from '@anthropic-ai/sdk'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { receptionistHandlesNewLeads } from '~/server/utils/receptionist'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf, localDay } from '~/utils/clinicClock'
import { effectiveSheet, sheetCards } from '~/utils/receptionistKnowledge'
import {
  HANDOVER_NOTE_PREFIX,
  SUGGESTIONS_SCHEMA,
  SUGGESTIONS_SYSTEM_PROMPT,
  cleanSuggestions,
  draftReplacedEpisode,
  handoverEpisode,
  suggestionsUserMessage,
  systemSent,
  teamAfterEpisode,
  type KnownSuggestion,
  type SuggestionCard,
  type SuggestionEpisode,
  type SuggestionKind,
  type SuggestionSourceMessage,
} from '~/utils/receptionistSuggestions'

// "Mejoras sugeridas" (20261202093000_receptionist_suggestions.sql): once a
// week, the handovers the receptionist made and the times the team wrote
// right after it, read by a model that proposes changes to the knowledge
// cards. What it is told and what is kept of its answer is
// utils/receptionistSuggestions.ts; this reads the conversations and writes
// the suggestions.
//
// Haiku: it reads at most a few dozen short episodes once a week per clinic,
// and what it proposes is only a proposal -- a person approves every line
// before the receptionist sees it.
export const SUGGESTIONS_MODEL = 'claude-haiku-5-5'
export const SUGGESTIONS_FEATURE = 'receptionist_suggestions'
const WINDOW_DAYS = 7
const MAX_DRAFT_CONVERSATIONS = 25
const MAX_HANDOVER_CONVERSATIONS = 30
const MAX_FOLLOW_UP_CONVERSATIONS = 25
/** After this, a decided suggestion keeps its title and lines and loses its evidence. */
const EVIDENCE_DAYS = 30

type Db = any

function keyOf(row: { patient_id?: string | null; lead_id?: string | null }): string | null {
  if (row.patient_id) return row.patient_id
  if (row.lead_id) return `lead:${row.lead_id}`
  return null
}

/** Each conversation's messages since `since`, oldest first, from WhatsApp and the other channels it carries, and the app. */
async function conversationMessages(service: Db, accountId: string, keys: string[], since: string): Promise<Map<string, SuggestionSourceMessage[]>> {
  const out = new Map<string, SuggestionSourceMessage[]>(keys.map((k) => [k, []]))
  const patientIds = keys.filter((k) => !k.startsWith('lead:'))
  const leadIds = keys.filter((k) => k.startsWith('lead:')).map((k) => k.slice(5))
  const columns = 'patient_id, lead_id, direction, body_preview, created_at, sent_by_ai, template_name, rule_id, automation_action_id, origin, purpose'
  const asMessage = (r: any, text: string | null, automated: boolean): SuggestionSourceMessage => ({
    inbound: r.direction === 'inbound',
    text: text ?? '',
    at: r.created_at,
    byAi: r.sent_by_ai === true,
    automated,
  })
  const waAutomated = (r: any) => r.direction !== 'inbound' && systemSent(r)

  for (let i = 0; i < patientIds.length; i += 100) {
    const chunk = patientIds.slice(i, i + 100)
    const [wa, app] = await Promise.all([
      service.from('whatsapp_messages').select(columns).eq('account_id', accountId).in('patient_id', chunk).gte('created_at', since).order('created_at').limit(3000),
      service.from('patient_app_messages').select('patient_id, direction, body, created_at, sent_by_ai').eq('account_id', accountId).in('patient_id', chunk).gte('created_at', since).order('created_at').limit(3000),
    ])
    for (const r of wa.data ?? []) out.get(r.patient_id)?.push(asMessage(r, r.body_preview, waAutomated(r)))
    for (const r of app.data ?? []) out.get(r.patient_id)?.push(asMessage(r, r.body, false))
  }
  for (let i = 0; i < leadIds.length; i += 100) {
    const chunk = leadIds.slice(i, i + 100)
    const { data } = await service.from('whatsapp_messages').select(columns).eq('account_id', accountId).in('lead_id', chunk).is('patient_id', null).gte('created_at', since).order('created_at').limit(3000)
    for (const r of data ?? []) out.get(`lead:${r.lead_id}`)?.push(asMessage(r, r.body_preview, waAutomated(r)))
  }
  return out
}

/** The drafts left this week that are still the last one of their conversation, newest first. */
async function weekDrafts(service: Db, accountId: string, since: string): Promise<Map<string, { body: string; at: string }>> {
  const [patients, leads] = await Promise.all([
    service.from('inbox_reply_drafts').select('conversation_key, body, created_at').eq('account_id', accountId).neq('body', '-').gte('created_at', since).order('created_at', { ascending: false }).limit(200),
    service.from('leads').select('id, ai_draft_body, ai_draft_created_at').eq('account_id', accountId).not('ai_draft_body', 'is', null).is('deleted_at', null).gte('ai_draft_created_at', since).order('ai_draft_created_at', { ascending: false }).limit(200),
  ])
  for (const { error } of [patients, leads]) if (error) console.error('[receptionist-suggestions] could not read the drafts:', error.message)
  const drafts = [
    ...((patients.data ?? []) as { conversation_key: string; body: string; created_at: string }[]).map((d) => ({ key: d.conversation_key, body: d.body, at: d.created_at })),
    ...((leads.data ?? []) as { id: string; ai_draft_body: string; ai_draft_created_at: string }[]).map((d) => ({ key: `lead:${d.id}`, body: d.ai_draft_body, at: d.ai_draft_created_at })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  return new Map(drafts.map((d) => [d.key, { body: d.body, at: d.at }]))
}

/** The week's episodes: handovers the team answered, the team writing right after the receptionist, and drafts they answered in their own words. */
export async function weekEpisodes(service: Db, accountId: string, now: Date): Promise<SuggestionEpisode[]> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString()
  // A day earlier for the messages, so the question before a handover early in the week is there.
  const readFrom = new Date(now.getTime() - (WINDOW_DAYS + 1) * 86_400_000).toISOString()

  const { data: notes } = await service
    .from('inbox_notes')
    .select('conversation_key, body, created_at')
    .eq('account_id', accountId)
    .is('author_id', null)
    .or(`body.like."${HANDOVER_NOTE_PREFIX}%",body.like."${HANDOVER_NOTE_PREFIX_EN}%"`)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(100)
  // The newest handover in each conversation.
  const handovers = new Map<string, { body: string; at: string }>()
  for (const n of (notes ?? []) as { conversation_key: string; body: string; created_at: string }[]) {
    if (!handovers.has(n.conversation_key) && handovers.size < MAX_HANDOVER_CONVERSATIONS) handovers.set(n.conversation_key, { body: n.body, at: n.created_at })
  }

  // Conversations the receptionist wrote in this week, other than those
  // handed over: the only ones a person can have followed it up in. Newest
  // first, and it is looked at below whether a person did.
  const { data: aiRows, error: aiError } = await service
    .from('whatsapp_messages')
    .select('patient_id, lead_id, created_at')
    .eq('account_id', accountId)
    .eq('direction', 'outbound')
    .eq('sent_by_ai', true)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(2000)
  if (aiError) console.error('[receptionist-suggestions] could not read its messages:', aiError.message)
  const followUps: string[] = []
  for (const r of (aiRows ?? []) as { patient_id: string | null; lead_id: string | null }[]) {
    const key = keyOf(r)
    if (!key || handovers.has(key) || followUps.includes(key)) continue
    followUps.push(key)
    if (followUps.length >= MAX_FOLLOW_UP_CONVERSATIONS * 4) break
  }
  const drafts = await weekDrafts(service, accountId, since)
  const drafted = [...drafts.keys()].filter((key) => !handovers.has(key))

  const messages = await conversationMessages(service, accountId, [...new Set([...handovers.keys(), ...followUps, ...drafted])], readFrom)
  const episodes: SuggestionEpisode[] = []
  for (const [key, note] of handovers) {
    const e = handoverEpisode(key, note, messages.get(key) ?? [])
    if (e) episodes.push(e)
  }
  const take = (keys: string[], max: number, read: (key: string) => SuggestionEpisode | null) => {
    const found: SuggestionEpisode[] = []
    for (const key of keys) {
      if (found.length >= max) break
      const e = read(key)
      if (e) found.push(e)
    }
    return found
  }
  const followed = take(followUps, MAX_FOLLOW_UP_CONVERSATIONS, (key) => teamAfterEpisode(key, messages.get(key) ?? []))
  const told = new Set(followed.map((e) => e.key))
  const replaced = take(drafted.filter((key) => !told.has(key)), MAX_DRAFT_CONVERSATIONS, (key) => draftReplacedEpisode(key, drafts.get(key)!, messages.get(key) ?? []))
  return [...episodes, ...followed, ...replaced]
}

async function askModel(client: Anthropic, userMessage: string): Promise<unknown> {
  const message = await client.beta.messages.create(
    {
      model: SUGGESTIONS_MODEL,
      max_tokens: 4000,
      // A judgement over short texts with explicit rules; thinking would
      // spend tokens the answer does not need.
      thinking: { type: 'disabled' },
      output_config: { format: { type: 'json_schema', schema: SUGGESTIONS_SCHEMA as Record<string, unknown> } },
      system: SUGGESTIONS_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }],
    },
    { timeout: 45_000, maxRetries: 1 },
  )
  if (message.stop_reason !== 'end_turn') return null
  const text = message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export interface SuggestionsRun {
  /** False when there is no model key (local, CI): nothing was looked at. */
  available: boolean
  episodes: number
  suggested: number
}

/**
 * Looks at one account's last week and writes what it would change, as
 * pending suggestions. Safe to run again: what is already waiting or was
 * dismissed is shown to the model and filtered out of its answer.
 */
export async function generateReceptionistSuggestions(service: Db, accountId: string, now = new Date()): Promise<SuggestionsRun> {
  const apiKey = useRuntimeConfig().anthropicApiKey
  if (!apiKey) return { available: false, episodes: 0, suggested: 0 }

  await clearOldEvidence(service, accountId, now)

  const [{ data: config }, episodes, { data: known }] = await Promise.all([
    service.from('receptionist_config').select('persona_name, knowledge, knowledge_sheet').eq('account_id', accountId).maybeSingle(),
    weekEpisodes(service, accountId, now),
    service.from('receptionist_suggestions').select('kind, card_id, title, add_lines, status').eq('account_id', accountId).in('status', ['pending', 'dismissed']).order('created_at', { ascending: false }).limit(200),
  ])
  // The cards "Lo que sabe" renders to, the same ones the prompt is given and
  // the apply route changes (utils/receptionistKnowledge.ts).
  const cards: SuggestionCard[] = sheetCards(effectiveSheet(config?.knowledge_sheet ?? null, config?.knowledge ?? []))
  const asKnown = (r: any): KnownSuggestion => ({ kind: r.kind as SuggestionKind, cardId: r.card_id, title: r.title, addLines: r.add_lines ?? [] })
  const waiting = ((known ?? []) as any[]).filter((r) => r.status === 'pending').map(asKnown)
  const dismissed = ((known ?? []) as any[]).filter((r) => r.status === 'dismissed').map(asKnown)

  let suggested = 0
  if (episodes.length) {
    const client = await createAnthropicClient(apiKey, { feature: SUGGESTIONS_FEATURE, accountId })
    const answer = await askModel(client, suggestionsUserMessage({ personaName: config?.persona_name || 'la recepcionista', cards, waiting, dismissed, episodes }))
    const suggestions = cleanSuggestions(answer, { cards, episodes, known: [...waiting, ...dismissed] })
    if (suggestions.length) {
      const { error } = await service.from('receptionist_suggestions').insert(
        suggestions.map((s) => ({
          account_id: accountId,
          kind: s.kind,
          card_id: s.cardId,
          title: s.title,
          add_lines: s.addLines,
          remove_lines: s.removeLines,
          asked: s.asked,
          team_said: s.teamSaid,
          ai_said: s.aiSaid,
          times: s.times,
          conversation_keys: s.conversationKeys,
        })),
      )
      if (error) throw new Error(`could not save the suggestions: ${error.message}`)
      suggested = suggestions.length
    }
  }

  await service.from('receptionist_suggestion_runs').upsert({ account_id: accountId, ran_at: now.toISOString(), episodes: episodes.length, suggested }, { onConflict: 'account_id' })
  return { available: true, episodes: episodes.length, suggested }
}

/** What patients asked and the team said stays only while it helps decide. */
async function clearOldEvidence(service: Db, accountId: string, now: Date) {
  const before = new Date(now.getTime() - EVIDENCE_DAYS * 86_400_000).toISOString()
  const { error } = await service
    .from('receptionist_suggestions')
    .update({ asked: [], team_said: null, ai_said: null, conversation_keys: [] })
    .eq('account_id', accountId)
    .neq('status', 'pending')
    .lt('decided_at', before)
    .neq('conversation_keys', '{}')
  if (error) console.error('[receptionist-suggestions] could not clear old evidence:', error.message)
}

/** Monday from 07:00 to noon where the clinic is: the weekly run's window. */
export function suggestionsDue(now: Date, timeZone: string): boolean {
  const day = clinicDateOf(now, timeZone)
  if (new Date(`${day}T12:00:00Z`).getUTCDay() !== 1) return false
  const m = localDay(now, timeZone).minutesSinceMidnight
  return m >= 7 * 60 && m < 12 * 60
}

/**
 * Rides on same-day-cron (every 15 minutes). For each clinic with the
 * receptionist on whose Monday morning it is, claims this week's run and
 * hands it to its own function call (/api/automations/receptionist-suggestions,
 * through pg_net like the receptionist's replies), so a slow model call never
 * holds up the cron's other work. Best-effort: never throws.
 */
export async function dispatchDueReceptionistSuggestions(service: Db, opts: { url: string; secret: string; now?: Date }): Promise<number> {
  const now = opts.now ?? new Date()
  // Monday morning somewhere falls on a Sunday, Monday or Tuesday in UTC;
  // the other 96 ticks a day of the rest of the week read nothing.
  if (![0, 1, 2].includes(now.getUTCDay())) return 0
  let dispatched = 0
  try {
    const { data: configs } = await service.from('receptionist_config').select('account_id').eq('enabled', true)
    const accountIds = ((configs ?? []) as { account_id: string }[]).map((c) => c.account_id)
    if (!accountIds.length) return 0
    const { data: clinics } = await service.from('clinics').select('account_id, timezone, created_at').in('account_id', accountIds).is('archived_at', null).order('created_at')
    const zone = new Map<string, string>()
    for (const c of (clinics ?? []) as { account_id: string; timezone: string | null }[]) if (!zone.has(c.account_id)) zone.set(c.account_id, c.timezone || DEFAULT_CLINIC_TIMEZONE)

    for (const accountId of accountIds) {
      const tz = zone.get(accountId) ?? DEFAULT_CLINIC_TIMEZONE
      if (!suggestionsDue(now, tz)) continue
      const today = clinicDateOf(now, tz)
      // Claimed before it is sent: a second tick in the window finds it done.
      await service.from('receptionist_suggestion_runs').upsert({ account_id: accountId }, { onConflict: 'account_id', ignoreDuplicates: true })
      const { data: claimed } = await service
        .from('receptionist_suggestion_runs')
        .update({ ran_on: today })
        .eq('account_id', accountId)
        .or(`ran_on.is.null,ran_on.neq.${today}`)
        .select('account_id')
      if (!(claimed ?? []).length) continue
      const { error } = await service.rpc('dispatch_receptionist_reply', { p_url: opts.url, p_secret: opts.secret, p_body: { accountId } })
      if (error) {
        console.error('[receptionist-suggestions] could not dispatch', accountId, error.message)
        await service.from('receptionist_suggestion_runs').update({ ran_on: null }).eq('account_id', accountId)
        continue
      }
      dispatched++
    }
  } catch (err) {
    console.error('[receptionist-suggestions] dispatch failed', (err as Error)?.message ?? err)
  }
  return dispatched
}

/** Whether the account's receptionist is on and on its subscription: who gets suggestions. */
export async function receptionistWantsSuggestions(service: Db, accountId: string): Promise<boolean> {
  return receptionistHandlesNewLeads(service, accountId)
}
