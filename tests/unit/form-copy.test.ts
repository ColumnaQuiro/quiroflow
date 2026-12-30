import { describe, expect, it } from 'vitest'
import { formStillValid, openCopyToReuse } from '../../utils/formCopy'
import { patientFormCopy } from '../../server/utils/runAutomationActions'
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

describe('making the copy', () => {
  // The two tables it touches: the form, and the copies this patient has open.
  function fakeSupabase(open: { public_token: string; created_at: string; updated_at: string; language: string | null }[]) {
    const inserted: any[] = []
    const chain = (result: unknown): any => new Proxy({}, { get: (_, k) => (k === 'then' ? (ok: any) => ok(result) : () => chain(result)) })
    return {
      inserted,
      from: (table: string) => ({
        select: () => chain({ data: table === 'doc_templates' ? { title: 'Primera visita', fields: [], translations: null, updated_at: '2026-12-10T00:00:00Z' } : table === 'patient_docs' ? open : null }),
        insert: (row: any) => {
          inserted.push(row)
          return chain({ data: { public_token: 'nueva' }, error: null })
        },
      }),
    }
  }
  const patient = { id: 'p1', first_name: 'Lucía', last_name: 'Demo' } as any

  it('sends the open one again and makes nothing', async () => {
    const db = fakeSupabase([{ public_token: 'abierta', created_at: '2026-12-21T10:00:00Z', updated_at: '2026-12-21T10:00:00Z', language: null }])
    expect(await patientFormCopy(db, 'acc', patient, 'form')).toEqual({ token: 'abierta', created: false })
    expect(db.inserted).toEqual([])
  })

  it('makes one when there is none open', async () => {
    const db = fakeSupabase([])
    expect(await patientFormCopy(db, 'acc', patient, 'form')).toEqual({ token: 'nueva', created: true })
    expect(db.inserted).toHaveLength(1)
  })
})
