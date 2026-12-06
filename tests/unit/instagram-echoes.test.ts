import { beforeEach, describe, expect, it, vi } from 'vitest'

// 6 Dec 2026: a clinic answered an Instagram lead from the Instagram app, and
// the Inbox showed only the lead's side of the conversation. The webhook
// skipped every echo -- right for a reply written in the Inbox, which is
// stored when it is sent, and wrong for one written in the app, which was
// stored nowhere. The thread read as unanswered and the conversation sat in
// "needs reply", then "expiring".

const notifyInboxTeamMembers = vi.fn(async () => {})
const leadForInstagramSender = vi.fn(async () => 'lead-from-dm')
const personAnsweredLead = vi.fn(async () => {})
vi.mock('~/server/utils/whatsappWebhookAuth', () => ({ webhookMayActOnAccount: async () => true }))
vi.mock('~/server/utils/pushNotifications', () => ({ notifyInboxTeamMembers }))
vi.mock('~/server/utils/instagramLeads', () => ({ leadForInstagramSender }))
vi.mock('~/server/utils/whatsappCoexistence', () => ({ personAnsweredLead }))
// A Nitro auto-import in the module under test.
vi.stubGlobal('withMessagingTokens', async () => {})

const { handleInstagramEntries } = await import('../../server/utils/instagramWebhook')

type Row = Record<string, unknown>
const CLINIC_IG = 'ig-clinic'
const PERSON = 'igsid-person'

/** Just enough of supabase-js for the webhook: eq/is filters, reads, inserts with a unique wamid. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: ((r: Row) => boolean)[] = []
    let op: { kind: 'select' } | { kind: 'insert'; row: Row } = { kind: 'select' }
    const run = () => {
      if (op.kind === 'insert') {
        const row = op.row
        if (row.wamid && rows.some((r) => r.wamid === row.wamid)) return { data: null, error: { code: '23505', message: 'duplicate' } }
        rows.push(row)
        return { data: null, error: null }
      }
      return { data: rows.filter((r) => filters.every((f) => f(r))), error: null }
    }
    const q: any = {
      select: () => q,
      eq: (col: string, value: unknown) => (filters.push((r) => r[col] === value), q),
      is: (col: string, value: unknown) => (filters.push((r) => (r[col] ?? null) === value), q),
      limit: () => q,
      insert: (row: Row) => ((op = { kind: 'insert', row }), q),
      maybeSingle: async () => {
        const { data, error } = run() as { data: Row[] | null; error: unknown }
        return { data: data?.[0] ?? null, error }
      },
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(run()).then(resolve, reject),
    }
    return q
  }
  return { from } as any
}

const auth = { kind: 'signature' } as any
const raw = Buffer.from('{}')

function dm(message: Row, opts: { echo?: boolean; timestamp?: number } = {}) {
  const clinic = { id: CLINIC_IG }
  const person = { id: PERSON }
  return [{ id: CLINIC_IG, messaging: [{ sender: opts.echo ? clinic : person, recipient: opts.echo ? person : clinic, timestamp: opts.timestamp, message: { ...message, ...(opts.echo ? { is_echo: true } : {}) } }] }]
}

let tables: Record<string, Row[]>
beforeEach(() => {
  vi.clearAllMocks()
  tables = {
    accounts: [{ id: 'acc-1', instagram_user_id: CLINIC_IG, instagram_access_token: 'token' }],
    leads: [{ id: 'lead-1', account_id: 'acc-1', external_source: 'instagram', external_id: PERSON, deleted_at: null }],
    whatsapp_messages: [],
  }
})

describe('a message the clinic sent from the Instagram app', () => {
  it('is stored as the clinic\'s reply in the lead\'s thread', async () => {
    const result = await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', text: 'Te esperamos el día 15' }, { echo: true, timestamp: 1765013000000 }) as any, auth, raw)

    expect(result).toEqual({ stored: 1, unverified: 0 })
    expect(tables.whatsapp_messages).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        lead_id: 'lead-1',
        channel: 'instagram',
        direction: 'outbound',
        origin: 'business_app',
        sent_by_ai: false,
        wamid: 'm-1',
        external_contact_id: PERSON,
        body_preview: 'Te esperamos el día 15',
        created_at: new Date(1765013000000).toISOString(),
      }),
    ])
  })

  it('is a person taking over the lead, with no push and no new lead', async () => {
    await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', text: 'Hola' }, { echo: true }) as any, auth, raw)

    expect(personAnsweredLead).toHaveBeenCalledWith(expect.anything(), 'acc-1', 'lead-1', 'Replied from the Instagram app')
    expect(notifyInboxTeamMembers).not.toHaveBeenCalled()
    expect(leadForInstagramSender).not.toHaveBeenCalled()
  })

  it('reads a timestamp in seconds as seconds', async () => {
    await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', text: 'Hola' }, { echo: true, timestamp: 1765013000 }) as any, auth, raw)
    expect(tables.whatsapp_messages![0]!.created_at).toBe(new Date(1765013000000).toISOString())
  })

  it('keeps a photo with no words as a message', async () => {
    await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', attachments: [{ type: 'image' }] }, { echo: true }) as any, auth, raw)
    expect(tables.whatsapp_messages![0]!.body_preview).toBe('(image)')
  })
})

describe('an echo that is not a new conversation message', () => {
  it('stores nothing for a reply the Inbox already stored', async () => {
    tables.whatsapp_messages!.push({ id: 'row-1', wamid: 'm-1', direction: 'outbound', origin: null })

    const result = await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', text: 'Desde el Inbox' }, { echo: true }) as any, auth, raw)

    expect(result.stored).toBe(0)
    expect(tables.whatsapp_messages).toHaveLength(1)
    expect(personAnsweredLead).not.toHaveBeenCalled()
  })

  it('stores nothing for somebody who never wrote to the clinic', async () => {
    tables.leads = []

    const result = await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', text: '¿Me pasas la factura?' }, { echo: true }) as any, auth, raw)

    expect(result.stored).toBe(0)
    expect(tables.whatsapp_messages).toHaveLength(0)
  })

  it('stores nothing for a clinic that is not ours', async () => {
    tables.accounts = []

    const result = await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-1', text: 'Hola' }, { echo: true }) as any, auth, raw)

    expect(result.stored).toBe(0)
    expect(tables.whatsapp_messages).toHaveLength(0)
  })
})

describe('a message the person sent', () => {
  it('is still stored as theirs, with the push', async () => {
    const result = await handleInstagramEntries(fakeDb(tables), dm({ mid: 'm-2', text: 'Es para pedir cita' }) as any, auth, raw)

    expect(result.stored).toBe(1)
    expect(tables.whatsapp_messages![0]).toEqual(expect.objectContaining({ direction: 'inbound', lead_id: 'lead-from-dm', external_contact_id: PERSON }))
    expect(notifyInboxTeamMembers).toHaveBeenCalledOnce()
    expect(personAnsweredLead).not.toHaveBeenCalled()
  })
})
