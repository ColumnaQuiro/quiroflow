import { describe, it, expect } from 'vitest'
import { readInboxReads } from '../../utils/inboxReads'
import { readInboxSnoozes } from '../../utils/inboxSnooze'

// The web Inbox and the app read each person's read times and snoozes
// through these two; the web asks for lead threads only, the app for all.
function fakeClient(rows: Record<string, unknown>[]) {
  const calls: unknown[][] = []
  const query = {
    select: (...a: unknown[]) => (calls.push(['select', ...a]), query),
    eq: (...a: unknown[]) => (calls.push(['eq', ...a]), query),
    like: (...a: unknown[]) => (calls.push(['like', ...a]), query),
    then: (resolve: (v: { data: unknown }) => unknown) => resolve({ data: rows }),
  }
  return { calls, client: { from: (table: string) => (calls.push(['from', table]), query) } }
}

describe('Inbox read state', () => {
  it('reads one person’s read times, keyed by conversation', async () => {
    const { calls, client } = fakeClient([
      { conversation_key: 'patient:1', last_read_at: '2026-12-01T10:00:00+00:00' },
      { conversation_key: 'lead:2', last_read_at: '1970-01-01T00:00:00+00:00' },
    ])
    const reads = await readInboxReads(client, 'tm-1')
    expect(reads).toEqual({ 'patient:1': '2026-12-01T10:00:00+00:00', 'lead:2': '1970-01-01T00:00:00+00:00' })
    expect(calls).toContainEqual(['from', 'inbox_reads'])
    expect(calls).toContainEqual(['eq', 'team_member_id', 'tm-1'])
    expect(calls.some((c) => c[0] === 'like')).toBe(false)
  })

  it('keeps to lead threads when asked', async () => {
    const { calls, client } = fakeClient([])
    expect(await readInboxReads(client, 'tm-1', 'lead:')).toEqual({})
    expect(calls).toContainEqual(['like', 'conversation_key', 'lead:%'])
  })

  it('reads one person’s snoozes, keyed by conversation, without the key in the row', async () => {
    const { calls, client } = fakeClient([{ conversation_key: 'lead:2', snoozed_until: '2026-12-02T08:00:00Z', created_at: '2026-12-01T08:00:00Z' }])
    const snoozes = await readInboxSnoozes(client, 'tm-1', 'lead:')
    expect(snoozes).toEqual({ 'lead:2': { snoozed_until: '2026-12-02T08:00:00Z', created_at: '2026-12-01T08:00:00Z' } })
    expect(calls).toContainEqual(['from', 'inbox_snoozes'])
    expect(calls).toContainEqual(['like', 'conversation_key', 'lead:%'])
  })

  it('reads nothing as no snoozes', async () => {
    const { client } = fakeClient(null as never)
    expect(await readInboxSnoozes(client, 'tm-1')).toEqual({})
  })
})
