import { describe, expect, it } from 'vitest'
import { insertPhrase, matchPhrases, phrasesForType, slashQuery } from '../../utils/notePhrases'

const P = (name: string, body = `${name} sentence.`, appointment_type_ids: string[] = []) => ({ id: name, name, body, section: null, appointment_type_ids })

describe('quick text', () => {
  it('shows a visit its own phrases first, then those for every type', () => {
    const list = [P('ROF'), P('EXAM', 'x', ['exam']), P('ADJ', 'x', ['adj']), P('KIDS')]
    expect(phrasesForType(list, 'exam').map((p) => p.name)).toEqual(['EXAM', 'KIDS', 'ROF'])
    expect(phrasesForType(list, null).map((p) => p.name)).toEqual(['KIDS', 'ROF'])
  })

  it('finds the "/name" being typed, and not a slash inside a word', () => {
    expect(slashQuery('/ex', 3)).toEqual({ start: 0, query: 'ex' })
    expect(slashQuery('Pain since Monday. /re', 22)).toEqual({ start: 19, query: 're' })
    expect(slashQuery('Line one\n/', 10)).toEqual({ start: 9, query: '' })
    expect(slashQuery('C5 L/R', 6)).toBeNull()
    expect(slashQuery('10/12', 5)).toBeNull()
    expect(slashQuery('/ex am', 6)).toBeNull()
    // Only up to the caret.
    expect(slashQuery('/exam and more', 3)).toEqual({ start: 0, query: 'ex' })
  })

  it('matches names that start with the query first, then any name or sentence containing it, ignoring case and accents', () => {
    const list = [P('RE-EXAM', 'Re-examination.'), P('EXAM', 'Initial exam.'), P('ROF', 'Report of findings.'), P('Cervical', 'Revisión cervical.')]
    expect(matchPhrases(list, 'ex').map((p) => p.name)).toEqual(['EXAM', 'RE-EXAM'])
    expect(matchPhrases(list, 'find').map((p) => p.name)).toEqual(['ROF'])
    expect(matchPhrases(list, 'revision').map((p) => p.name)).toEqual(['Cervical'])
    expect(matchPhrases(list, '').map((p) => p.name)).toEqual(['Cervical', 'EXAM', 'RE-EXAM', 'ROF'])
    expect(matchPhrases(list, 'zzz')).toEqual([])
  })

  it('writes the phrase where the cursor is, set apart from what is around it', () => {
    // Into an empty box.
    expect(insertPhrase('', 0, 0, 'Initial exam.')).toEqual({ text: 'Initial exam.', caret: 13 })
    // In place of the "/ex" being typed.
    expect(insertPhrase('Pain 6/10. /ex', 11, 14, 'Initial exam.')).toEqual({ text: 'Pain 6/10. Initial exam.', caret: 24 })
    // At the end after a finished sentence: its own line.
    expect(insertPhrase('Pain 6/10.', 10, 10, 'Initial exam.')).toEqual({ text: 'Pain 6/10.\nInitial exam.', caret: 24 })
    // After an unfinished word: a space.
    expect(insertPhrase('Pain', 4, 4, 'since Monday')).toEqual({ text: 'Pain since Monday', caret: 17 })
    // In the middle: spaces both sides, the caret after the phrase and its space.
    expect(insertPhrase('AB', 1, 1, 'x')).toEqual({ text: 'A x B', caret: 4 })
  })
})
