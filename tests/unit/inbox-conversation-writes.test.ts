import { describe, expect, it } from 'vitest'
import { inboxSnoozedNotice, setInboxSnooze } from '../../utils/inboxSnooze'
import { clearPatientHandover, patientReplyDraftStore } from '../../utils/inboxAiState'
import { INBOX_MARKED_UNREAD_AT, writeInboxReads } from '../../utils/inboxReads'

// The writes the web Inbox and the app both make on a conversation: what each
// sends, and what each returns. A fake client records every call in order.
function fakeSupabase(result: { error?: { message: string } | null; data?: unknown } = {}) {
  const calls: unknown[][] = []
  const chain: any = new Proxy({}, {
    get(_, name: string) {
      if (name === 'then') return (resolve: (v: unknown) => void) => resolve({ error: result.error ?? null, data: result.data ?? null })
      return (...args: unknown[]) => {
        calls.push([name, ...args])
        return chain
      }
    },
  })
  return { client: chain, calls }
}

const en = (english: string) => english

describe('Snoozing a conversation', () => {
  it('writes the row with the time it was snoozed', async () => {
    const { client, calls } = fakeSupabase()
    const error = await setInboxSnooze(client, { accountId: 'acc', teamMemberId: 'tm', key: 'p1', at: '2026-12-21T08:00:00Z', createdAt: '2026-12-20T10:00:00Z' })
    expect(error).toBe(null)
    expect(calls).toEqual([
      ['from', 'inbox_snoozes'],
      ['upsert', { account_id: 'acc', team_member_id: 'tm', conversation_key: 'p1', snoozed_until: '2026-12-21T08:00:00Z', created_at: '2026-12-20T10:00:00Z' }],
    ])
  })

  it('brings it back by deleting only my row for it', async () => {
    const { client, calls } = fakeSupabase()
    await setInboxSnooze(client, { accountId: 'acc', teamMemberId: 'tm', key: 'lead:9', at: null })
    expect(calls).toEqual([['from', 'inbox_snoozes'], ['delete'], ['eq', 'team_member_id', 'tm'], ['eq', 'conversation_key', 'lead:9']])
  })

  it('returns the error message when the write is refused', async () => {
    const { client } = fakeSupabase({ error: { message: 'denied' } })
    expect(await setInboxSnooze(client, { accountId: 'acc', teamMemberId: 'tm', key: 'p1', at: null })).toBe('denied')
  })

  it('says it failed, that it is back, or until when', () => {
    expect(inboxSnoozedNotice('2026-12-21T08:00:00Z', true, en)).toBe("Couldn't snooze it. Try again.")
    expect(inboxSnoozedNotice(null, false, en)).toBe('Back in your Inbox.')
    expect(inboxSnoozedNotice('2026-12-21T08:00:00Z', false, en)).toMatch(/^Snoozed until .*21.*Dec.*\.$/)
  })
})

describe("A patient's handover and the receptionist's draft", () => {
  it('clears the handover on the patient’s conversation', async () => {
    const { client, calls } = fakeSupabase()
    expect(await clearPatientHandover(client, 'p1')).toBe(null)
    expect(calls).toEqual([['from', 'inbox_reply_drafts'], ['update', { handed_over_at: null }], ['eq', 'conversation_key', 'p1']])
  })

  it('reads the draft only while it is not dismissed', async () => {
    const { client, calls } = fakeSupabase({ data: { body: 'Hola' } })
    expect(await patientReplyDraftStore(client, 'p1').load()).toBe('Hola')
    expect(calls).toEqual([['from', 'inbox_reply_drafts'], ['select', 'body'], ['eq', 'conversation_key', 'p1'], ['is', 'dismissed_at', null], ['maybeSingle']])
  })

  it('is no draft when there is no row', async () => {
    const { client } = fakeSupabase()
    expect(await patientReplyDraftStore(client, 'p1').load()).toBe(null)
  })

  it('dismisses only the draft still waiting', async () => {
    const { client, calls } = fakeSupabase()
    await patientReplyDraftStore(client, 'p1').dismiss()
    expect(calls[0]).toEqual(['from', 'inbox_reply_drafts'])
    expect(calls[1]![0]).toBe('update')
    expect(calls.slice(2)).toEqual([['eq', 'conversation_key', 'p1'], ['is', 'dismissed_at', null]])
  })
})

describe('Read marks', () => {
  it('writes every key in one upsert', async () => {
    const { client, calls } = fakeSupabase()
    await writeInboxReads(client, 'acc', 'tm', ['p1', 'lead:2'], INBOX_MARKED_UNREAD_AT)
    expect(calls).toEqual([
      ['from', 'inbox_reads'],
      ['upsert', [
        { account_id: 'acc', team_member_id: 'tm', conversation_key: 'p1', last_read_at: '1970-01-01T00:00:00.000Z' },
        { account_id: 'acc', team_member_id: 'tm', conversation_key: 'lead:2', last_read_at: '1970-01-01T00:00:00.000Z' },
      ]],
    ])
  })

  it('writes nothing for no keys', async () => {
    const { client, calls } = fakeSupabase()
    expect(await writeInboxReads(client, 'acc', 'tm', [], '2026-12-20T10:00:00Z')).toBe(null)
    expect(calls).toEqual([])
  })
})
