import { describe, expect, it } from 'vitest'
import { aiStateSettling, aiStatesFromMessages, leadAiState, withPauses, withPendingPauses } from '../../utils/inboxAiState'

// Only leads carried an ai_state, so the receptionist answering a patient
// left no sign on the row.
describe('Whether the receptionist has a conversation', () => {
  it('is handling a patient when it wrote last for the clinic', () => {
    const states = aiStatesFromMessages([], [
      { patient_id: 'a', created_at: '2026-10-14T09:00:00Z', sent_by_ai: false },
      { patient_id: 'a', created_at: '2026-10-14T10:00:00Z', sent_by_ai: true },
      { patient_id: 'b', created_at: '2026-10-14T09:00:00Z', sent_by_ai: true },
      { patient_id: 'b', created_at: '2026-10-14T10:00:00Z', sent_by_ai: false },
    ])
    expect(states).toEqual({ a: 'handling' })
  })

  it('needs a person after a handover nobody has answered', () => {
    const states = aiStatesFromMessages(
      [
        { conversation_key: 'a', handed_over_at: '2026-10-14T10:00:00Z' },
        { conversation_key: 'b', handed_over_at: '2026-10-14T10:00:00Z' },
      ],
      [
        { patient_id: 'a', created_at: '2026-10-14T10:00:05Z', sent_by_ai: true },
        { patient_id: 'b', created_at: '2026-10-14T11:00:00Z', sent_by_ai: false },
      ],
    )
    expect(states).toEqual({ a: 'needs_human' })
  })

  it("reads a lead's own state", () => {
    expect(leadAiState('handling')).toBe('handling')
    expect(leadAiState('blocked')).toBe('needs_human')
    expect(leadAiState('paused')).toBeNull()
  })

  // "Tomar el control" (inbox_ai_pauses) outranks what the messages say: a
  // person took it, whether the AI wrote last, handed it over or never wrote.
  it('reads a patient a person took over as paused, whatever the messages say', () => {
    const states = withPauses({ a: 'handling', b: 'needs_human', c: 'handling' }, ['a', 'b', 'd'])
    expect(states).toEqual({ a: 'paused', b: 'paused', c: 'handling', d: 'paused' })
  })
})

// "Tomar el control" shows on the click, and a read that began before the
// save landed cannot put the old state back.
describe('Pauses still being saved', () => {
  const read = { states: { a: 'handling' as const, b: 'paused' as const }, drafts: new Set(['a']), pausedBy: { b: 'Ana' } }

  it('shows a conversation being taken over as paused, by whoever is taking it', () => {
    const shown = withPendingPauses(read, new Map([['a', true], ['c', true]]), 'Luis')
    expect(shown.states).toEqual({ a: 'paused', b: 'paused', c: 'paused' })
    expect(shown.pausedBy).toEqual({ a: 'Luis', b: 'Ana', c: 'Luis' })
    expect(shown.drafts).toBe(read.drafts)
  })

  it('keeps the name already recorded for a conversation paused again', () => {
    expect(withPendingPauses(read, new Map([['b', true]]), 'Luis').pausedBy.b).toBe('Ana')
  })

  it('shows one being handed back as no longer paused, leaving other states alone', () => {
    const shown = withPendingPauses(read, new Map([['b', false], ['a', false]]), 'Luis')
    expect(shown.states).toEqual({ a: 'handling' })
    expect(shown.pausedBy).toEqual({})
  })

  it('is what was read when nothing is being saved', () => {
    expect(withPendingPauses(read, new Map(), 'Luis')).toBe(read)
  })
})

describe('A lead taken over, while reads are on their way', () => {
  const lay = (read: string, value: string) => value

  it('keeps the change over reads while it is saving and over reads that began before it saved', () => {
    const s = aiStateSettling<string>()
    const before = s.reading()
    s.saving('l1', 'paused')
    expect(s.over('l1', 'handling', s.reading(), lay)).toBe('paused')
    s.saved('l1', 'paused')
    expect(s.over('l1', 'handling', before, lay)).toBe('paused')
  })

  it('lets a read that began after the save through, and stops laying it over', () => {
    const s = aiStateSettling<string>()
    s.saving('l1', 'paused')
    s.saved('l1', 'paused')
    const after = s.reading()
    expect(s.over('l1', 'handling', after, lay)).toBe('handling')
    expect(s.over('l1', 'none', 0, lay)).toBe('none')
  })

  it('drops a change that failed, and leaves other leads alone', () => {
    const s = aiStateSettling<string>()
    s.saving('l1', 'paused')
    s.failed('l1')
    expect(s.over('l1', 'handling', s.reading(), lay)).toBe('handling')
    expect(s.over('l2', 'needs_human', s.reading(), lay)).toBe('needs_human')
  })
})
