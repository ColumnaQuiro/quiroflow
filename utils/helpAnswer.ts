import { HELP_GUIDES, HELP_SCREENS } from './helpScreens'

// What the help assistant answers with, and how it is read back.
//
// The model fills in HELP_ANSWER_SCHEMA; readHelpAnswer turns that into what
// is stored (help_assistant_messages.payload) and drawn by both front ends
// (components/help). Everything that leads somewhere -- the screen, the
// guide, who can change it, the free times -- is decided or checked in code.
//
// Relative imports only: the staff app auto-imports this directory.

/** Free times of one day, by practitioner. */
export interface HelpSlotDay {
  date: string
  people: { id: string | null; name: string | null; times: string[] }[]
}
export interface HelpSlots {
  typeId: string
  clinicId: string
  days: HelpSlotDay[]
}
export type HelpOutcome = 'answered' | 'unknown' | 'person' | 'off_topic' | 'limit_hour' | 'limit_day' | 'unavailable' | 'denied'

export interface HelpPayload {
  outcome: HelpOutcome
  steps?: string[]
  outro?: string
  screen?: string
  guide?: string
  followUps?: string[]
  slots?: HelpSlots
  /** The role cannot open `screen`: who can. */
  canDo?: { id: string; name: string }[]
  /** Which of them has been asked. */
  asked?: string[]
  /** What to pass to the team, in the person's own words. */
  teamMessage?: string
}

export interface HelpMessage {
  id: string
  from: 'me' | 'assistant' | 'colleague' | 'team'
  body: string
  at: string
  /** Who wrote it, on a thread with people. */
  author?: string | null
  payload?: HelpPayload | null
  source?: string | null
  imageUrl?: string | null
  feedback?: 'up' | 'down' | null
}

export const HELP_MAX_QUESTION = 2000
/** What a screenshot may weigh once shrunk, as the server takes it. */
export const HELP_MAX_IMAGE_BYTES = 3_500_000

export const HELP_ANSWER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['outcome', 'intro', 'steps', 'outro', 'screen', 'guide', 'show_slots', 'source', 'follow_ups', 'team_message'],
  properties: {
    outcome: { type: 'string', enum: ['answered', 'unknown', 'person', 'off_topic'] },
    intro: { type: 'string', description: 'One or two sentences. Empty when the steps say it all.' },
    steps: { type: 'array', items: { type: 'string' }, description: 'What to do, in order, one action each, at most six. Empty when there is nothing to do.' },
    outro: { type: 'string', description: 'One sentence worth knowing after the steps. Usually empty.' },
    screen: { type: 'string', enum: ['none', ...HELP_SCREENS.map((s) => s.path)] },
    guide: { type: 'string', enum: ['none', ...HELP_GUIDES.map((g) => g.key)] },
    show_slots: { type: 'boolean' },
    source: { type: 'string', description: 'The url of the article used, or empty.' },
    follow_ups: { type: 'array', items: { type: 'string' }, description: 'At most two questions they are likely to ask next, in their words, that the articles answer.' },
    team_message: { type: 'string', description: 'Only with outcome person: their problem, in the first person, in one to three sentences, ready to send. Otherwise empty.' },
  },
}

export interface HelpModelAnswer {
  body: string
  source: string | null
  showSlots: boolean
  payload: HelpPayload
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const texts = (v: unknown, most: number) => (Array.isArray(v) ? v.map(text).filter(Boolean).slice(0, most) : [])

/** The model's JSON as an answer; null when it is not one. `clean` is applied to every text shown. */
export function readHelpAnswer(raw: string, clean: (s: string) => string): HelpModelAnswer | null {
  let v: Record<string, unknown>
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const said = text(v.outcome).toLowerCase()
  const outcome = (['answered', 'unknown', 'person', 'off_topic'] as const).find((o) => o === said)
  if (!outcome) return null
  const body = clean(text(v.intro))
  const steps = outcome === 'answered' ? texts(v.steps, 8).map(clean) : []
  // An answer with nothing in it is not one.
  if (outcome === 'answered' && !body && !steps.length) return null
  const guide = outcome === 'answered' ? HELP_GUIDES.find((g) => g.key === text(v.guide)) : undefined
  const screen = outcome === 'answered' ? (guide?.screen ?? HELP_SCREENS.find((s) => s.path === text(v.screen))?.path) : undefined
  const outro = outcome === 'answered' ? clean(text(v.outro)) : ''
  const followUps = outcome === 'answered' ? texts(v.follow_ups, 2).map(clean) : []
  const teamMessage = outcome === 'person' ? text(v.team_message) : ''
  return {
    body,
    source: text(v.source) || null,
    showSlots: outcome === 'answered' && v.show_slots === true,
    payload: {
      outcome,
      ...(steps.length ? { steps } : {}),
      ...(outro ? { outro } : {}),
      ...(screen ? { screen } : {}),
      ...(guide ? { guide: guide.key } : {}),
      ...(followUps.length ? { followUps } : {}),
      ...(teamMessage ? { teamMessage } : {}),
    },
  }
}

/** "Abre **Ajustes**." in pieces, the names of things in bold. */
export function helpBold(s: string): { text: string; bold: boolean }[] {
  return s.split(/\*\*(.+?)\*\*/gs).map((part, i) => ({ text: part, bold: i % 2 === 1 })).filter((p) => p.text)
}
export const withoutBold = (s: string) => s.replace(/\*\*(.+?)\*\*/gs, '$1')

/** What find_free_slots returned (server/utils/clinicMcp.ts), as the panel draws it. */
export function helpSlotsFrom(result: {
  appointment_type_id: string
  location_id: string
  days: { date: string; free: { starts: string; practitioner: string | null; practitioner_id: string | null }[] }[]
}): HelpSlots | null {
  const days = result.days
    .filter((d) => d.free.length)
    .slice(0, 3)
    .map((d) => {
      const people: HelpSlotDay['people'] = []
      for (const f of d.free) {
        let p = people.find((x) => x.id === f.practitioner_id)
        if (!p) people.push((p = { id: f.practitioner_id, name: f.practitioner_id ? f.practitioner : null, times: [] }))
        if (!p.times.includes(f.starts)) p.times.push(f.starts)
      }
      return { date: d.date, people }
    })
  return days.length ? { typeId: result.appointment_type_id, clinicId: result.location_id, days } : null
}

/** An answer as plain text: for the model's memory of it, and for the team. */
export function helpAnswerAsText(body: string, payload: HelpPayload | null | undefined): string {
  const steps = (payload?.steps ?? []).map((s, i) => `${i + 1}. ${s}`)
  const slots = (payload?.slots?.days ?? []).flatMap((d) => d.people.map((p) => `${d.date} ${p.name ?? ''}: ${p.times.join(', ')}`))
  return withoutBold([body, ...steps, payload?.outro ?? '', ...slots].filter(Boolean).join('\n'))
}

/** The first line of a question, as the list of conversations shows it. */
export function helpTitle(question: string): string {
  const flat = question.replace(/\s+/g, ' ').trim()
  return flat.length > 90 ? `${flat.slice(0, 87).trimEnd()}…` : flat
}

/** Long text in pieces an Inbox note can hold (inbox_notes: 2000 characters), split between lines where it can. */
export function helpNoteParts(s: string, max = 1900): string[] {
  const parts: string[] = []
  let left = s.trim()
  while (left.length > max) {
    const at = left.lastIndexOf('\n', max)
    const cut = at > max / 2 ? at : max
    parts.push(left.slice(0, cut).trim())
    left = left.slice(cut).trim()
  }
  if (left) parts.push(left)
  return parts
}
