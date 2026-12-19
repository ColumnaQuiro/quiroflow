import { composeVisitNote, parseVisitNote, visitNoteEditSections } from './visitNote'

// Spinal listings (visit_listings.listings): which segments were adjusted
// on a visit and on which side. A map from level to "L", "R" or "B" (both);
// a level that is not in the map was not listed.
//
// "X" is a segment marked as adjusted with no side recorded. Some programs
// chart it that way -- Pure Chiro Notes marks a segment with one tap and no
// side -- and a note imported from one has nothing truthful to put in L, R or
// B. It reads as the level alone ("C4"); choosing a side replaces it.
//
// "P" is posterior: a segment that moved straight back, with no side. It is
// its own choice, not a side, so choosing it replaces L, R or both and
// choosing a side replaces it. It reads "T4 P" in every language (posterior,
// posterior, posterior, posterior).

export type ListingSide = 'L' | 'R' | 'B' | 'X' | 'P'
/** What a practitioner can choose for a segment (X only ever comes from an import). */
export type ListingChoice = 'L' | 'R' | 'B' | 'P'
export const LISTING_CHOICES: readonly ListingChoice[] = ['L', 'P', 'R', 'B']
export type Listings = Record<string, ListingSide>

export const SPINE_LEVELS = [
  'OCC', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7',
  'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
  'L1', 'L2', 'L3', 'L4', 'L5', 'Sacrum', 'SI', 'Pelvis', 'Coccyx',
] as const

export const EXTREMITY_LEVELS = ['TMJ', 'Shoulder', 'Elbow', 'Wrist', 'Hand', 'Ribs', 'Hip', 'Knee', 'Ankle', 'Foot'] as const

const ORDER = [...SPINE_LEVELS, ...EXTREMITY_LEVELS] as string[]

/**
 * Tapping a side: on if off (or marked with no side, or posterior), off if it
 * was the only one, the other kept with "both". Tapping posterior: on, or off
 * if it was on.
 */
export function toggleListing(listings: Listings, level: string, side: 'L' | 'R' | 'P'): Listings {
  const now = listings[level]
  const next = { ...listings }
  if (side === 'P') {
    if (now === 'P') delete next[level]
    else next[level] = 'P'
    return next
  }
  if (!now || now === 'X' || now === 'P') next[level] = side
  else if (now === side) delete next[level]
  else if (now === 'B') next[level] = side === 'L' ? 'R' : 'L'
  else next[level] = 'B'
  return next
}

/** The segment set to `choice`, or taken out of the listing when `choice` is null. */
export function setListing(listings: Listings, level: string, choice: ListingChoice | null): Listings {
  const next = { ...listings }
  if (choice) next[level] = choice
  else delete next[level]
  return next
}

export function hasSide(listings: Listings, level: string, side: 'L' | 'R'): boolean {
  const v = listings[level]
  return v === side || v === 'B'
}

/** The letters for each side in the reader's language: L / R, or I / D (izquierda / derecha); P for posterior in all. */
export interface SideLetters { L: string; R: string; P: string }
export const SIDES_EN: SideLetters = { L: 'L', R: 'R', P: 'P' }
export function sideLettersFor(t: (en: string, es: string) => string): SideLetters {
  return { L: t('L', 'I'), R: t('R', 'D'), P: 'P' }
}
/** "L", "R", "L/R", "P" -- and "" for a segment marked with no side. */
export function sideText(side: ListingSide, letters: SideLetters = SIDES_EN): string {
  if (side === 'X') return ''
  return side === 'B' ? `${letters.L}/${letters.R}` : letters[side]
}

/** The level with its side after it, or alone when no side was recorded: "C5 R", "C4". */
export function levelWithSide(name: string, side: ListingSide, letters: SideLetters = SIDES_EN): string {
  const s = sideText(side, letters)
  return s ? `${name} ${s}` : name
}

const LISTED: readonly unknown[] = ['L', 'R', 'B', 'X', 'P'] satisfies ListingSide[]

/** "C1 · C5 R · T4 P · L5 L/R" (or "C1 · C5 D · T4 I · L5 I/D"), head to foot, then the extremities. */
export function listingSummary(listings: Listings | null | undefined, extremityName: (level: string) => string = (l) => l, letters: SideLetters = SIDES_EN): string {
  if (!listings) return ''
  return Object.keys(listings)
    .filter((k) => LISTED.includes(listings[k]))
    .sort((a, b) => (ORDER.indexOf(a) === -1 ? 999 : ORDER.indexOf(a)) - (ORDER.indexOf(b) === -1 ? 999 : ORDER.indexOf(b)))
    .map((k) => levelWithSide((EXTREMITY_LEVELS as readonly string[]).includes(k) ? extremityName(k) : k, listings[k]!, letters))
    .join(' · ')
}

// The listing, written into the note's Action as its first line -- "Ajustado:
// C5 D · L5 I/D" -- so the signed note and the notes history carry it. The
// line is recognised by its prefix in either language and kept in step as the
// segments are tapped; everything after it in Action is the practitioner's.
const LISTING_LINE_PREFIXES = ['Adjusted:', 'Ajustado:']

export function listingActionLine(summary: string, t: (en: string, es: string) => string): string {
  return summary ? t(`Adjusted: ${summary}`, `Ajustado: ${summary}`) : ''
}

/**
 * Free text split into its listing line (the first line, when it is one) and
 * the rest -- for turning a free-text note into sections, where that line
 * belongs at the top of Action rather than in Subjective.
 */
export function splitListingLine(text: string): { line: string; rest: string } {
  const lines = text ? text.split('\n') : []
  if (!lines.length || !LISTING_LINE_PREFIXES.some((p) => lines[0]!.startsWith(p))) return { line: '', rest: text }
  return { line: lines[0]!, rest: lines.slice(1).join('\n').trim() }
}

/** Action with its listing line set to `line` -- replaced, added at the top, or removed when empty. */
export function syncListingLine(action: string, line: string): string {
  const lines = action ? action.split('\n') : []
  const has = lines.length > 0 && LISTING_LINE_PREFIXES.some((p) => lines[0]!.startsWith(p))
  if (has) {
    if (line) lines[0] = line
    else lines.shift()
  } else if (line) {
    lines.unshift(line)
  }
  return lines.join('\n')
}

/**
 * A whole visit note with its listing line set to `line`: in Action when the
 * note is written in sections (My Day's SOAP note), on the first line when it
 * is free text (the record's note box, the app's free text). The patient
 * record's listing card writes through this, so a listing tapped there lands
 * in the note the way it does on My Day.
 */
export function noteWithListingLine(body: string, line: string): string {
  if (!parseVisitNote(body).structured) return syncListingLine(body, line)
  const sections = visitNoteEditSections(body)
  const action = syncListingLine(sections.Action, line)
  if (action === sections.Action) return body
  return composeVisitNote({ ...sections, Action: action })
}
