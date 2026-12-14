import { beforeEach, describe, expect, it, vi } from 'vitest'

const insertLead = vi.fn()
vi.mock('~/server/utils/leads', () => ({ insertLead: (...args: unknown[]) => insertLead(...args) }))
vi.mock('~/server/utils/receptionist', () => ({ receptionistHandlesNewLeads: async () => false }))

const { earlierMessageNumbers, leadForWhatsAppSender } = await import('../../server/utils/whatsappLeads')

// The clinic wrote first to a number that was nobody's; the reply made a lead,
// and with Growth the Inbox showed the two as separate chats (14 Dec 2026).

interface Call { table: string; op: string; args: unknown[] }

function fakeSupabase() {
  const calls: Call[] = []
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {}
    const record = (op: string) => (...args: unknown[]) => { calls.push({ table, op, args }); return chain }
    for (const op of ['update', 'insert', 'select', 'eq', 'in', 'is', 'maybeSingle']) chain[op] = record(op)
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null })
    return chain
  }
  return { calls, client: { from: builder } as never }
}

describe('a WhatsApp lead made from a reply', () => {
  beforeEach(() => insertLead.mockReset())

  it('takes the earlier messages of its number that had no owner', async () => {
    insertLead.mockResolvedValue({ data: { id: 'lead-1' }, error: null })
    const { calls, client } = fakeSupabase()

    expect(await leadForWhatsAppSender(client, 'acct-1', '34600000000', 'Ana')).toBe('lead-1')

    const adopt = calls.filter((c) => c.table === 'whatsapp_messages')
    expect(adopt.find((c) => c.op === 'update')?.args[0]).toEqual({ lead_id: 'lead-1' })
    expect(adopt).toContainEqual({ table: 'whatsapp_messages', op: 'eq', args: ['account_id', 'acct-1'] })
    expect(adopt).toContainEqual({ table: 'whatsapp_messages', op: 'in', args: ['phone_number', ['34600000000', '+34600000000']] })
    expect(adopt).toContainEqual({ table: 'whatsapp_messages', op: 'is', args: ['patient_id', null] })
    expect(adopt).toContainEqual({ table: 'whatsapp_messages', op: 'is', args: ['lead_id', null] })
  })

  it('touches no messages when the lead could not be made', async () => {
    insertLead.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const { calls, client } = fakeSupabase()
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await leadForWhatsAppSender(client, 'acct-1', '34600000000', null)).toBeNull()
    expect(calls.some((c) => c.table === 'whatsapp_messages')).toBe(false)
  })

  it('looks the number up as Meta writes it and with a "+"', () => {
    expect(earlierMessageNumbers('34600000000')).toEqual(['34600000000', '+34600000000'])
    expect(earlierMessageNumbers('+34600000000')).toEqual(['+34600000000', '34600000000'])
  })
})
