// Quick text (Settings > Quick text, note_phrases): a clinic's short
// sentences a practitioner adds to a visit note with one tap, from the
// buttons above the note, or by typing "/" and the start of the phrase's name
// in any box of it. Asked for by a US clinic moving from Pure Chiro Notes,
// whose "macros" did the same ("EXAM" -> "The member came in for an initial
// chiropractic new client detailed exam…").
//
// Not a template: a template is the shape a note opens in
// (utils/noteTemplates.ts); a phrase is a sentence dropped into whichever
// note is being written, where the cursor is.

export type PhraseSection = 'Subjective' | 'Objective' | 'Action' | 'Plan'
export const PHRASE_SECTIONS: readonly PhraseSection[] = ['Subjective', 'Objective', 'Action', 'Plan']

export interface NotePhrase {
  id: string
  name: string
  body: string
  /** Where a tapped phrase goes when no box of the note has had the cursor. Null: the first box. */
  section: PhraseSection | null
  /** The appointment types whose notes show it as a button. Empty: every type. */
  appointment_type_ids: string[]
}

/** The phrases shown as buttons on a visit of this type: its own, then those for every type, each in name order. */
export function phrasesForType<P extends Pick<NotePhrase, 'name' | 'appointment_type_ids'>>(phrases: P[], appointmentTypeId: string | null | undefined): P[] {
  const own = phrases.filter((p) => !!appointmentTypeId && p.appointment_type_ids.includes(appointmentTypeId))
  const all = phrases.filter((p) => !p.appointment_type_ids.length)
  return [...byName(own), ...byName(all)]
}

function byName<P extends Pick<NotePhrase, 'name'>>(list: P[]): P[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
}

/**
 * The "/name" being typed just before the caret, or null: a slash at the
 * start of the box or after a space or line break, then letters, digits,
 * dashes or underscores up to the caret. "10/12" and "L/R" are not one -- the
 * slash follows a character -- and neither is a slash followed by a space.
 */
export function slashQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const m = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(before)
  if (!m) return null
  return { start: before.length - m[1]!.length - 1, query: m[1]! }
}

/** Phrases whose name starts with the query, then those whose name or sentence contains it; at most `limit`. */
export function matchPhrases<P extends Pick<NotePhrase, 'name' | 'body'>>(phrases: P[], query: string, limit = 6): P[] {
  const q = fold(query)
  if (!q) return byName(phrases).slice(0, limit)
  const starts = phrases.filter((p) => fold(p.name).startsWith(q))
  const contains = phrases.filter((p) => !starts.includes(p) && (fold(p.name).includes(q) || fold(p.body).includes(q)))
  return [...byName(starts), ...byName(contains)].slice(0, limit)
}

function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * The text with `phrase` in place of [from, to), and the caret just after it.
 * Set apart from what is around it by a space; at the end of a box, after a
 * finished sentence, on a line of its own.
 */
export function insertPhrase(text: string, from: number, to: number, phrase: string): { text: string; caret: number } {
  const before = text.slice(0, from)
  const after = text.slice(to)
  let lead = ''
  if (before && !/\s$/.test(before)) lead = !after.trim() && /[.!?…]$/.test(before) ? '\n' : ' '
  const trail = after && !/^\s/.test(after) ? ' ' : ''
  const head = `${before}${lead}${phrase}`
  return { text: `${head}${trail}${after}`, caret: head.length + trail.length }
}
