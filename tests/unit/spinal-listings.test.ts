import { describe, expect, it } from 'vitest'
import { hasSide, listingActionLine, listingSummary, setListing, sideLettersFor, noteWithListingLine, splitListingLine, syncListingLine, toggleListing } from '../../utils/spinalListings'

describe('spinal listings', () => {
  it('toggles a side on and off, and to both', () => {
    let l = toggleListing({}, 'C5', 'R')
    expect(l).toEqual({ C5: 'R' })
    l = toggleListing(l, 'C5', 'L')
    expect(l).toEqual({ C5: 'B' })
    expect(hasSide(l, 'C5', 'L') && hasSide(l, 'C5', 'R')).toBe(true)
    l = toggleListing(l, 'C5', 'R')
    expect(l).toEqual({ C5: 'L' })
    expect(toggleListing(l, 'C5', 'L')).toEqual({})
  })

  it('summarises head to foot, then the extremities', () => {
    expect(listingSummary({ L5: 'L', Knee: 'R', C5: 'R', T4: 'B' }, (x) => (x === 'Knee' ? 'Rodilla' : x))).toBe('C5 R · T4 L/R · L5 L · Rodilla R')
    expect(listingSummary(null)).toBe('')
  })

  it('shows a segment marked with no side as the level alone', () => {
    // Imported charts (Pure Chiro Notes) mark the segment without a side.
    expect(listingSummary({ C4: 'X', OCC: 'X', T6: 'R' })).toBe('OCC · C4 · T6 R')
    expect(listingSummary({ C4: 'X' }, (l) => l, sideLettersFor((_en: string, es: string) => es))).toBe('C4')
    expect(listingSummary({ C4: 'Q' } as never)).toBe('')
    expect(hasSide({ C4: 'X' }, 'C4', 'L') || hasSide({ C4: 'X' }, 'C4', 'R')).toBe(false)
  })

  it('takes posterior as its own choice: it replaces the sides, and a side replaces it', () => {
    expect(toggleListing({ C5: 'B' }, 'C5', 'P')).toEqual({ C5: 'P' })
    expect(toggleListing({ C5: 'P' }, 'C5', 'P')).toEqual({})
    expect(toggleListing({ C5: 'P' }, 'C5', 'L')).toEqual({ C5: 'L' })
    expect(toggleListing({ C4: 'X' }, 'C4', 'P')).toEqual({ C4: 'P' })
    expect(hasSide({ C5: 'P' }, 'C5', 'L') || hasSide({ C5: 'P' }, 'C5', 'R')).toBe(false)
    // P in every language.
    expect(listingSummary({ T4: 'P', C5: 'R' })).toBe('C5 R · T4 P')
    expect(listingSummary({ T4: 'P', C5: 'R' }, (l) => l, sideLettersFor((_en: string, es: string) => es))).toBe('C5 D · T4 P')
  })

  it('sets or clears a segment from the bar of choices', () => {
    expect(setListing({ C5: 'R' }, 'T4', 'P')).toEqual({ C5: 'R', T4: 'P' })
    expect(setListing({ C5: 'R' }, 'C5', 'B')).toEqual({ C5: 'B' })
    expect(setListing({ C5: 'R' }, 'C5', null)).toEqual({})
  })

  it('replaces "no side" with the side tapped', () => {
    expect(toggleListing({ C4: 'X' }, 'C4', 'L')).toEqual({ C4: 'L' })
    expect(toggleListing({ C4: 'X' }, 'C4', 'R')).toEqual({ C4: 'R' })
  })
})

describe('the listing in the note', () => {
  const es = (_en: string, es: string) => es
  const en = (en: string) => en
  it('says the sides in the reader’s language', () => {
    expect(listingSummary({ C5: 'R', L5: 'B', T6: 'L' }, (l) => l, sideLettersFor(es))).toBe('C5 D · T6 I · L5 I/D')
    expect(listingSummary({ C5: 'R', L5: 'B', T6: 'L' }, (l) => l, sideLettersFor(en))).toBe('C5 R · T6 L · L5 L/R')
  })
  it('writes the listing as the first line of Action and keeps it in step', () => {
    const line = listingActionLine('C5 D', es)
    expect(line).toBe('Ajustado: C5 D')
    // Added on top of what was already written.
    expect(syncListingLine('Movilización de cadera.', line)).toBe('Ajustado: C5 D\nMovilización de cadera.')
    // Replaced, never doubled.
    expect(syncListingLine('Ajustado: C5 D\nMovilización de cadera.', 'Ajustado: C5 D · L5 I')).toBe('Ajustado: C5 D · L5 I\nMovilización de cadera.')
    // An English line is recognised too.
    expect(syncListingLine('Adjusted: C5 R', 'Ajustado: C5 D')).toBe('Ajustado: C5 D')
    // Removed when nothing is listed any more; the rest is kept.
    expect(syncListingLine('Ajustado: C5 D\nMovilización de cadera.', '')).toBe('Movilización de cadera.')
    expect(syncListingLine('', '')).toBe('')
    expect(syncListingLine('', line)).toBe('Ajustado: C5 D')
  })

  it('sets the listing line in a whole note: in Action when it has sections, on top when it is free text', () => {
    const line = 'Ajustado: C1 I · L5 D'
    // Free text (the record's note box): the first line.
    expect(noteWithListingLine('Check sacro L', line)).toBe('Ajustado: C1 I · L5 D\nCheck sacro L')
    expect(noteWithListingLine('', line)).toBe(line)
    expect(noteWithListingLine('Ajustado: C1 I\nCheck sacro L', '')).toBe('Check sacro L')
    // In sections (My Day's note): Action's first line, the rest untouched.
    const soap = 'Subjective: Dolor lumbar.\n\nObjective: \n\nAction: Movilización.\n\nPlan: Volver en una semana.'
    expect(noteWithListingLine(soap, line)).toBe('Subjective: Dolor lumbar.\n\nObjective: \n\nAction: Ajustado: C1 I · L5 D\nMovilización.\n\nPlan: Volver en una semana.')
    expect(noteWithListingLine(noteWithListingLine(soap, line), 'Ajustado: C1 I')).toContain('Action: Ajustado: C1 I\nMovilización.')
    // Nothing to change: the same text back, not a rewritten one.
    expect(noteWithListingLine(soap, '')).toBe(soap)
  })

  it('splits the listing line off free text, and leaves other text whole', () => {
    expect(splitListingLine('Ajustado: C5 D · L5 I/D\nDolor 3/10.')).toEqual({ line: 'Ajustado: C5 D · L5 I/D', rest: 'Dolor 3/10.' })
    expect(splitListingLine('Adjusted: T6 L')).toEqual({ line: 'Adjusted: T6 L', rest: '' })
    expect(splitListingLine('Dolor 3/10.\nAjustado: C5 D')).toEqual({ line: '', rest: 'Dolor 3/10.\nAjustado: C5 D' })
    expect(splitListingLine('')).toEqual({ line: '', rest: '' })
  })
})
