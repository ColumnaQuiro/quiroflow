import { describe, expect, it } from 'vitest'
import { formStillValid, openCopyToReuse } from '../../utils/formCopy'
import { answersOf, changedAnswers } from '../../utils/docDraft'
import type { DocField } from '../../utils/docFields'

const copy = (id: string, created: string, updated = created, language: string | null = null) => ({ id, created_at: created, updated_at: updated, language })

describe('the copy of a form a patient is sent', () => {
  const form = { updatedAt: '2026-12-10T00:00:00Z', language: null }

  it('is the open one they already have, however old, not another', () => {
    expect(openCopyToReuse([copy('a', '2026-12-21T10:00:00Z')], form)?.id).toBe('a')
    expect(openCopyToReuse([copy('a', '2026-12-21T10:00:00Z'), copy('b', '2026-12-25T10:00:00Z')], form)?.id).toBe('b')
    expect(openCopyToReuse([], form)).toBeNull()
  })

  it('is the one they have started, even if a newer one was made', () => {
    const started = copy('a', '2026-12-21T10:00:00Z', '2026-12-22T09:00:00Z')
    expect(openCopyToReuse([copy('b', '2026-12-25T10:00:00Z'), started], form)?.id).toBe('a')
  })

  it('is a new one when the clinic changed the form or the language is another, unless they had started', () => {
    expect(openCopyToReuse([copy('old', '2026-12-01T10:00:00Z')], form)).toBeNull()
    expect(openCopyToReuse([copy('es', '2026-12-21T10:00:00Z')], { ...form, language: 'en' })).toBeNull()
    expect(openCopyToReuse([copy('old', '2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z')], { ...form, language: 'en' })?.id).toBe('old')
  })
})

describe('a form already filled in', () => {
  it('counts for good, or for as long as the form is valid', () => {
    const now = new Date('2026-12-30T00:00:00Z')
    expect(formStillValid('2020-01-01T00:00:00Z', null, now)).toBe(true)
    expect(formStillValid('2026-06-30T12:00:00Z', 12, now)).toBe(true)
    expect(formStillValid('2025-06-30T12:00:00Z', 12, now)).toBe(false)
  })
})

describe('the answers a draft saves', () => {
  const field = (id: string, value?: unknown) => ({ id, type: 'short_text', label: id, value }) as unknown as DocField

  it('are only the ones that changed, a cleared one included', () => {
    const saved = answersOf([field('a', 'uno'), field('b'), field('c', ['x'])])
    expect(changedAnswers(saved, [field('a', 'uno'), field('b', null), field('c', ['x'])])).toEqual([])
    expect(changedAnswers(saved, [field('a', ''), field('b', 'dos'), field('c', ['x', 'y'])])).toEqual([
      { id: 'a', value: '' },
      { id: 'b', value: 'dos' },
      { id: 'c', value: ['x', 'y'] },
    ])
    expect(changedAnswers(saved, [field('a'), field('b'), field('c', ['x'])])).toEqual([{ id: 'a', value: null }])
  })
})
