// "Mejoras sugeridas": changes to the receptionist's knowledge cards proposed
// from what the clinic's team answered when the receptionist could not
// (20261202093000_receptionist_suggestions.sql). The model call and the
// reads are server/utils/receptionistSuggestions.ts; this is the part that
// can be pinned by unit tests: which messages make an episode, what the
// model is told, what of its answer is kept, and what approving one does
// to the cards.
//
// A plain module (no Nuxt auto-imports).

import { sentBySystem } from './receptionistAutoReply'
import { HANDOVER_NOTE_PREFIX_EN } from './receptionistStaffNotesEn'

export type SuggestionKind = 'new_card' | 'add_lines' | 'correct_line'
export const SUGGESTION_KINDS: readonly SuggestionKind[] = ['new_card', 'add_lines', 'correct_line']

export type DismissReason = 'wrong' | 'team_answers' | 'one_off'
export const DISMISS_REASONS: readonly DismissReason[] = ['wrong', 'team_answers', 'one_off']

/** The start of the note the receptionist leaves in a conversation it hands over (receptionistSend.ts). */
export const HANDOVER_NOTE_PREFIX = 'He pasado esta conversación a una persona. Motivo: '

export interface SuggestionCard {
  id: string
  title: string
  lines: string[]
  footnote?: string
}

/** One message of a conversation, as the episodes read it. */
export interface SuggestionSourceMessage {
  inbound: boolean
  text: string
  at: string
  byAi: boolean
  /** Sent by an automation or a template: neither the receptionist nor a person. */
  automated: boolean
}

export interface SuggestionEpisodeMessage {
  from: 'patient' | 'receptionist' | 'team'
  text: string
}

export interface SuggestionEpisode {
  key: string
  kind: 'handover' | 'team_after' | 'draft_replaced'
  reason?: string
  messages: SuggestionEpisodeMessage[]
}

export interface ReceptionistSuggestion {
  kind: SuggestionKind
  cardId: string | null
  title: string
  addLines: string[]
  removeLines: string[]
  asked: string[]
  teamSaid: string | null
  aiSaid: string | null
  times: number
  conversationKeys: string[]
}

/** A suggestion waiting for the clinic, as the page reads it (GET /api/growth/receptionist/suggestions). */
export interface PendingReceptionistSuggestion extends ReceptionistSuggestion {
  id: string
  createdAt: string
}

export interface ReceptionistSuggestionsResponse {
  pending: PendingReceptionistSuggestion[]
  month: { applied: number; dismissed: number }
  ranAt: string | null
  /** Whether "Revisar ahora" can run here (a model key is configured). */
  canRefresh: boolean
}

/** What a suggestion is decided against: its kind, its card and its lines. */
export interface KnownSuggestion {
  kind: SuggestionKind
  cardId: string | null
  title: string
  addLines: string[]
}

const HOUR = 3600_000
/** How long after a handover the team's answer still counts as its answer. */
const ANSWER_WITHIN_MS = 48 * HOUR
/** How soon after the receptionist a person's message reads as following up on it. */
const FOLLOW_UP_WITHIN_MS = 3 * HOUR
/** How long after a draft the team's own message still reads as what they sent instead of it. */
const DRAFT_ANSWER_WITHIN_MS = 24 * HOUR
const MESSAGE_MAX = 400
export const MAX_SUGGESTIONS = 5
export const SUGGESTION_LINE_MAX = 300

function clip(text: string, max = MESSAGE_MAX): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function sorted(messages: SuggestionSourceMessage[]): SuggestionSourceMessage[] {
  return messages.filter((m) => !m.automated && m.text.trim()).sort((a, b) => a.at.localeCompare(b.at))
}

function asEpisodeMessage(m: SuggestionSourceMessage): SuggestionEpisodeMessage {
  return { from: m.inbound ? 'patient' : m.byAi ? 'receptionist' : 'team', text: clip(m.text) }
}

/**
 * A handover and what followed it: the last few messages before the note,
 * and the team's answer after it. Null when nobody from the clinic answered
 * within two days -- there is no fact to learn from then.
 */
export function handoverEpisode(key: string, note: { body: string; at: string }, messages: SuggestionSourceMessage[]): SuggestionEpisode | null {
  const all = sorted(messages)
  const noteAt = new Date(note.at).getTime()
  const before = all.filter((m) => new Date(m.at).getTime() <= noteAt).slice(-6)
  const after: SuggestionSourceMessage[] = []
  for (const m of all) {
    const at = new Date(m.at).getTime()
    if (at <= noteAt || at > noteAt + ANSWER_WITHIN_MS) continue
    after.push(m)
    if (after.length >= 5) break
  }
  if (!after.some((m) => !m.inbound && !m.byAi)) return null
  const prefix = [HANDOVER_NOTE_PREFIX, HANDOVER_NOTE_PREFIX_EN].find((p) => note.body.startsWith(p)) ?? ''
  const reason = note.body.slice(prefix.length)
  return { key, kind: 'handover', reason: clip(reason, 300), messages: [...before, ...after].map(asEpisodeMessage) }
}

/**
 * A person from the clinic writing soon after the receptionist answered,
 * with no handover in between: often a correction ("cuenta con una hora,
 * que la primera es más larga") or something it left out. The newest one
 * in the conversation, or null.
 */
export function teamAfterEpisode(key: string, messages: SuggestionSourceMessage[]): SuggestionEpisode | null {
  const all = sorted(messages)
  for (let i = all.length - 1; i > 0; i--) {
    const team = all[i]!
    if (team.inbound || team.byAi) continue
    let j = i - 1
    while (j >= 0 && all[j]!.inbound) j--
    if (j < 0) continue
    const ai = all[j]!
    if (!ai.byAi) continue
    if (new Date(team.at).getTime() - new Date(ai.at).getTime() > FOLLOW_UP_WITHIN_MS) continue
    let k = j - 1
    while (k >= 0 && all[k]!.inbound) k--
    const asked = all.slice(k + 1, j).slice(-3)
    if (!asked.length) continue
    const more = all.slice(i + 1).filter((m) => !m.inbound && !m.byAi && new Date(m.at).getTime() - new Date(team.at).getTime() <= 15 * 60_000).slice(0, 1)
    return { key, kind: 'team_after', messages: [...asked, ai, team, ...more].map(asEpisodeMessage) }
  }
  return null
}

/** Case, spacing and punctuation aside, the same words. */
const sameWords = (text: string) => text.normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()

/**
 * A draft the receptionist left and what a person sent instead of it. At a
 * clinic that only drafts, the receptionist never writes in the conversation,
 * so neither of the two above ever finds anything there -- and it is where
 * the team corrects it most: of the 61 drafts waiting at one such clinic in
 * the last week of 2026, a person had written their own answer to 27 and
 * sent none as it was. Null when the draft was sent as written (by the
 * receptionist or a person) or nobody has written since.
 */
export function draftReplacedEpisode(key: string, draft: { body: string; at: string }, messages: SuggestionSourceMessage[]): SuggestionEpisode | null {
  const body = draft.body.trim()
  const drafted = sameWords(body)
  // '-' is the mark left when there was nothing to answer, not a draft.
  if (!drafted) return null
  const all = sorted(messages)
  const draftAt = new Date(draft.at).getTime()
  if (all.some((m) => !m.inbound && sameWords(m.text).startsWith(drafted))) return null
  const before = all.filter((m) => new Date(m.at).getTime() <= draftAt).slice(-4)
  if (!before.some((m) => m.inbound)) return null
  const next = all.filter((m) => {
    const at = new Date(m.at).getTime()
    return at > draftAt && at <= draftAt + DRAFT_ANSWER_WITHIN_MS
  })
  const first = next.findIndex((m) => !m.inbound)
  // The receptionist answering it after all is not the team's word.
  if (first < 0 || next[first]!.byAi) return null
  return { key, kind: 'draft_replaced', messages: [...before.map(asEpisodeMessage), { from: 'receptionist', text: clip(body) }, ...next.slice(0, first + 2).map(asEpisodeMessage)] }
}

export const SUGGESTIONS_SYSTEM_PROMPT = `You help a chiropractic clinic in Spain improve what its AI receptionist knows. The receptionist answers patients and leads on WhatsApp and Instagram. Besides the clinic's settings, it knows a set of knowledge cards the clinic wrote: each card is one topic with a few short lines of fact it repeats to patients.

You are given the clinic's cards and episodes from the last week:
- "handed over": the receptionist passed the conversation to a person, with the reason it gave, and then a person from the clinic ("Team") answered.
- "team wrote after": the receptionist answered, and shortly after a person from the clinic wrote in the same conversation, often to correct or complete it.
- "draft replaced": the receptionist only left a draft, nobody received it, and a person from the clinic sent their own answer instead. Most differ only in wording: that is not a fact to learn. What matters is a fact the team gave that the draft lacked or had wrong.

Propose changes to the cards that let the receptionist answer the same kind of question itself next time, using ONLY facts a person from the clinic actually wrote in these episodes. Never invent a fact, a number, a name or a place the team did not write.

Three kinds:
- new_card: a topic no card covers. card_id is "". title is the topic, two to four words in Spanish. add_lines are the facts. The cards titled La clínica, Qué tratamos, Primera visita, Seguimiento y planes, Pagos y mutuas, Cómo llegar y aparcar and Niños y embarazo are the sections of the clinic's sheet: a fact about one of those topics is add_lines to that card, even when the card does not exist yet (then new_card with exactly that title).
- add_lines: a card covers the topic but lacks this fact. card_id is that card's id and title is its title; add_lines are only the new lines.
- correct_line: a line of a card is wrong, because the team contradicted what the receptionist said from it. card_id and title of that card; remove_lines are the wrong lines copied exactly as they are written on the card; add_lines replace them.

Never propose:
- prices, appointment types, what a visit is called or how long it lasts, bonos or packages, the address, the phone, opening hours or holidays: these come from the clinic's settings.
- free times, bookings, cancellations, or anything about one person's own visits, payments or records.
- medical or clinical advice, a diagnosis, or what to do about symptoms.
- anything only a person should decide: complaints, refunds, exceptions, special cases.
- something already on a card, or already in the waiting or dismissed suggestions listed.
- an answer that would not hold for the next patient who asks.
If nothing qualifies, return no suggestions: an empty list is a good answer, and better than a weak suggestion.

Writing:
- add_lines in Spanish, as the clinic would tell a patient, one fact per line, under 200 characters each ("Hay zona azul en la misma calle."). No names of patients or staff.
- asked: up to three of the questions patients asked, shortened and rewritten so nobody can be identified: no names, phone numbers, dates or health details.
- team_said: what the team wrote that the suggestion rests on, in one short sentence, without names.
- ai_said: for correct_line, what the receptionist said that was wrong, in one short sentence; otherwise "".
- episodes: the numbers of every episode the suggestion rests on.
At most ${MAX_SUGGESTIONS} suggestions, the ones that came up most first. Episodes about the same fact are one suggestion.`

const STRINGS = { type: 'array', items: { type: 'string' } }

export const SUGGESTIONS_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...SUGGESTION_KINDS] },
          card_id: { type: 'string' },
          title: { type: 'string' },
          add_lines: STRINGS,
          remove_lines: STRINGS,
          asked: STRINGS,
          team_said: { type: 'string' },
          ai_said: { type: 'string' },
          episodes: { type: 'array', items: { type: 'integer' } },
        },
        required: 'kind card_id title add_lines remove_lines asked team_said ai_said episodes'.split(' '),
        additionalProperties: false,
      },
    },
  },
  required: ['suggestions'],
  additionalProperties: false,
}

const EPISODE_NAMES: Record<SuggestionEpisode['kind'], string> = { handover: 'handed over', team_after: 'team wrote after', draft_replaced: 'draft replaced' }

const SPEAKER: Record<SuggestionEpisodeMessage['from'], string> = { patient: 'Patient', receptionist: 'Receptionist', team: 'Team' }

export function suggestionsUserMessage(input: { personaName: string; cards: SuggestionCard[]; waiting: KnownSuggestion[]; dismissed: KnownSuggestion[]; episodes: SuggestionEpisode[] }): string {
  const cards = input.cards.length
    ? input.cards.map((c) => [`[id: ${c.id}] ${c.title}`, ...c.lines.map((l) => `- ${l}`)].join('\n')).join('\n\n')
    : '(none yet)'
  const known = (list: KnownSuggestion[]) => (list.length ? list.map((s) => `- ${s.title}: ${s.addLines.join(' / ')}`).join('\n') : '(none)')
  const episodes = input.episodes
    .map((e, i) => {
      const head = `## Episode ${i + 1} · ${EPISODE_NAMES[e.kind]}`
      const reason = e.reason ? `Reason the receptionist gave: ${e.reason}` : null
      return [head, reason, ...e.messages.map((m) => `${SPEAKER[m.from]}: ${m.text}`)].filter(Boolean).join('\n')
    })
    .join('\n\n')
  return `The receptionist is called ${input.personaName}.

# Cards
${cards}

# Already suggested, waiting for the clinic
${known(input.waiting)}

# Dismissed by the clinic: do not suggest these again
${known(input.dismissed)}

# Episodes
${episodes}`
}

/**
 * Whether the system sent an outbound message, rather than a person or the
 * receptionist (sentBySystem), for the episodes. `purpose` tells nothing by
 * itself: 'other' is what every message a person writes is stored with, in
 * the Inbox and from the phone. Read as "sent by an automation" it hid 99% of
 * what the teams wrote, and the weekly run found 2 episodes across all the
 * clinics in a week with 47 handovers answered (21-28 Dec 2026).
 */
export function systemSent(m: { template_name?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null; purpose?: string | null }): boolean {
  return sentBySystem(m) || Boolean(m.purpose && m.purpose !== 'other')
}

/** For telling two suggestions apart: case, spacing and closing punctuation do not count. */
export function sameSuggestionText(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[.。!¡?¿\s]+$/u, '').trim()
  return norm(a) === norm(b)
}

function lineList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const v of value) {
    if (typeof v !== 'string') continue
    const line = v.replace(/\s+/g, ' ').trim().slice(0, SUGGESTION_LINE_MAX)
    if (!line || line.includes('___') || out.some((o) => sameSuggestionText(o, line))) continue
    out.push(line)
    if (out.length >= max) break
  }
  return out
}

/**
 * What of the model's answer is kept. Anything that does not fit the cards
 * as they are now is dropped rather than guessed at: a correction of a line
 * the card does not have, lines the card already says, a repeat of one
 * waiting or dismissed.
 */
export function cleanSuggestions(value: unknown, ctx: { cards: SuggestionCard[]; episodes: SuggestionEpisode[]; known: KnownSuggestion[] }): ReceptionistSuggestion[] {
  const items = (value as { suggestions?: unknown } | null)?.suggestions
  if (!Array.isArray(items)) return []
  const out: ReceptionistSuggestion[] = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    let kind = SUGGESTION_KINDS.includes(r.kind as SuggestionKind) ? (r.kind as SuggestionKind) : null
    if (!kind) continue
    let title = typeof r.title === 'string' ? r.title.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    let addLines = lineList(r.add_lines, 8)
    const removeLines = lineList(r.remove_lines, 8)
    const card = typeof r.card_id === 'string' && r.card_id ? ctx.cards.find((c) => c.id === r.card_id) ?? null : null

    if (kind === 'correct_line') {
      if (!card || !removeLines.length || !removeLines.every((l) => card.lines.some((cl) => sameSuggestionText(cl, l)))) continue
    } else if (kind === 'add_lines' && !card) {
      // The card it named is not there: as a card of its own, if it has a title.
      kind = 'new_card'
    }
    if (card && kind !== 'new_card') title = card.title
    // Lines the card already says are not news.
    if (card && kind === 'add_lines') addLines = addLines.filter((l) => !card.lines.some((cl) => sameSuggestionText(cl, l)))
    if (!title || !addLines.length) continue
    // A new card on a topic a card already has is lines for that card.
    if (kind === 'new_card') {
      const sameTopic = ctx.cards.find((c) => sameSuggestionText(c.title, title))
      if (sameTopic) {
        addLines = addLines.filter((l) => !sameTopic.lines.some((cl) => sameSuggestionText(cl, l)))
        if (!addLines.length) continue
        kind = 'add_lines'
        title = sameTopic.title
      }
    }
    const cardId = kind === 'new_card' ? null : (card ?? ctx.cards.find((c) => sameSuggestionText(c.title, title)))?.id ?? null

    const repeats = (s: { kind: SuggestionKind; cardId: string | null; title: string; addLines: string[] }) =>
      (sameSuggestionText(s.title, title) || (cardId !== null && s.cardId === cardId)) && addLines.every((l) => s.addLines.some((sl) => sameSuggestionText(sl, l)))
    if (ctx.known.some(repeats) || out.some(repeats)) continue

    const indices = Array.isArray(r.episodes) ? r.episodes.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= ctx.episodes.length) : []
    const keys = [...new Set(indices.map((n) => ctx.episodes[n - 1]!.key))]
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, 300) : null)
    out.push({
      kind,
      cardId,
      title,
      addLines,
      removeLines: kind === 'correct_line' ? removeLines : [],
      asked: lineList(r.asked, 3),
      teamSaid: text(r.team_said),
      aiSaid: kind === 'correct_line' ? text(r.ai_said) : null,
      times: Math.max(1, keys.length),
      conversationKeys: keys.slice(0, 20),
    })
    if (out.length >= MAX_SUGGESTIONS) break
  }
  return out
}

/** What a person changed before approving: the lines, and where they go (a card's id, or null for a card of its own). */
export interface SuggestionEdit {
  title?: string
  lines?: string[]
  cardId?: string | null
}

export type SuggestionApplyResult = { cards: SuggestionCard[] } | { error: 'card_gone' | 'line_gone' | 'empty' }

/**
 * The cards once a suggestion is approved, as the person may have edited
 * it. The cards are the ones saved now, not the ones the page read: a card
 * edited meanwhile keeps its edit, and a correction whose line has since
 * been changed by hand is refused rather than applied somewhere else.
 */
export function applySuggestion(cards: SuggestionCard[], s: Pick<ReceptionistSuggestion, 'kind' | 'cardId' | 'title' | 'addLines' | 'removeLines'>, edit: SuggestionEdit = {}, newId: () => string = () => crypto.randomUUID()): SuggestionApplyResult {
  const lines = edit.lines !== undefined ? lineList(edit.lines, 20) : s.addLines
  if (!lines.length) return { error: 'empty' }

  if (s.kind === 'correct_line') {
    const card = cards.find((c) => c.id === s.cardId)
    if (!card) return { error: 'card_gone' }
    const at = card.lines.findIndex((l) => s.removeLines.some((r) => sameSuggestionText(r, l)))
    if (at < 0) return { error: 'line_gone' }
    const kept = card.lines.filter((l) => !s.removeLines.some((r) => sameSuggestionText(r, l)))
    const before = card.lines.slice(0, at).filter((l) => kept.includes(l))
    const next = [...before, ...lines, ...kept.slice(before.length)]
    return { cards: cards.map((c) => (c.id === card.id ? { ...c, lines: next } : c)) }
  }

  const target = edit.cardId !== undefined ? edit.cardId : s.kind === 'add_lines' ? s.cardId : null
  if (target) {
    const card = cards.find((c) => c.id === target)
    if (!card) return { error: 'card_gone' }
    const fresh = lines.filter((l) => !card.lines.some((cl) => sameSuggestionText(cl, l)))
    return { cards: cards.map((c) => (c.id === card.id ? { ...c, lines: [...c.lines, ...fresh] } : c)) }
  }
  const title = (edit.title ?? s.title).replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!title) return { error: 'empty' }
  return { cards: [...cards, { id: newId(), title, lines }] }
}
