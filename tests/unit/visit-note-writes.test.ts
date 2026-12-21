import { describe, expect, it } from 'vitest'
import { nextVisitNoteRetryMs, updateVisitNote, visitNoteFailureKind, VISIT_NOTE_FIRST_RETRY_MS, VISIT_NOTE_MAX_RETRY_MS } from '../../utils/visitNoteWrites'

// What the web's and the app's note autosaves agree on: when to try again,
// what a failure was, and what an update that changed no row means.
describe('Retrying a failed note save', () => {
  it('waits twice as long each time, up to half a minute', () => {
    const waits = [VISIT_NOTE_FIRST_RETRY_MS]
    while (waits.length < 6) waits.push(nextVisitNoteRetryMs(waits.at(-1)!))
    expect(waits).toEqual([2000, 4000, 8000, 16000, 30000, 30000])
    expect(nextVisitNoteRetryMs(VISIT_NOTE_MAX_RETRY_MS)).toBe(VISIT_NOTE_MAX_RETRY_MS)
  })
})

describe('Why a note save failed', () => {
  it('is offline whatever the error when the device is', () => {
    expect(visitNoteFailureKind({ code: '42501' }, false)).toBe('offline')
  })
  it('is refused for a write RLS forbids and for a read-only account', () => {
    expect(visitNoteFailureKind({ code: '42501' }, true)).toBe('refused')
    expect(visitNoteFailureKind({ code: 'PT423' }, true)).toBe('refused')
  })
  it('is a plain failure otherwise', () => {
    expect(visitNoteFailureKind({ code: '57014' }, true)).toBe('failed')
    expect(visitNoteFailureKind(new Error('network'), true)).toBe('failed')
    expect(visitNoteFailureKind(null, true)).toBe('failed')
  })
})

// A fake client: the update answers `updated`, the existence check `still`.
function fakeSupabase(answers: { updated: unknown[] | null; error?: { code: string } | null; still?: { id: string } | null }) {
  const calls: unknown[][] = []
  let step = 0
  const chain: any = new Proxy({}, {
    get(_, name: string) {
      if (name === 'then') {
        return (resolve: (v: unknown) => void) => {
          step++
          resolve(step === 1 ? { data: answers.updated, error: answers.error ?? null } : { data: answers.still ?? null, error: null })
        }
      }
      return (...args: unknown[]) => {
        calls.push([name, ...args])
        return chain
      }
    },
  })
  return { client: chain, calls }
}

describe('Updating a note as it is typed', () => {
  it('returns the row read back', async () => {
    const row = { id: 'n1', body: 'Lumbar pain, better.', created_at: '2026-12-20T09:00:00Z' }
    const { client, calls } = fakeSupabase({ updated: [row] })
    expect(await updateVisitNote(client, 'n1', { body: row.body }, 'id, body, created_at')).toEqual({ row, gone: false })
    expect(calls).toEqual([['from', 'visit_notes'], ['update', { body: row.body }], ['eq', 'id', 'n1'], ['select', 'id, body, created_at']])
  })

  it('is gone when no row changed and the note is not there any more', async () => {
    const { client, calls } = fakeSupabase({ updated: [], still: null })
    expect(await updateVisitNote(client, 'n1', { body: 'x' }, 'id')).toEqual({ row: null, gone: true })
    expect(calls.slice(4)).toEqual([['from', 'visit_notes'], ['select', 'id'], ['eq', 'id', 'n1'], ['maybeSingle']])
  })

  it('is refused, not gone, when no row changed but the note is still there', async () => {
    const { client } = fakeSupabase({ updated: [], still: { id: 'n1' } })
    expect(await updateVisitNote(client, 'n1', { body: 'x' }, 'id')).toEqual({ row: null, gone: false })
  })

  it('throws what the update throws', async () => {
    const { client } = fakeSupabase({ updated: null, error: { code: '42501' } })
    await expect(updateVisitNote(client, 'n1', { body: 'x' }, 'id')).rejects.toEqual({ code: '42501' })
  })
})
