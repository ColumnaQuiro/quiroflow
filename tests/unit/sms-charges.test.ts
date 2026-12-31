import { beforeEach, describe, expect, it, vi } from 'vitest'

// The monthly charge for a US clinic's texts: who is charged, once, and on
// which invoice. Stripe and the database are stand-ins that keep what they
// were given.

const stripe = {
  Decimal: { from: (n: number) => String(n) },
  subscriptions: { retrieve: vi.fn() },
  invoices: { create: vi.fn(), retrieve: vi.fn(), finalizeInvoice: vi.fn() },
  invoiceItems: { create: vi.fn() },
}
vi.mock('~/server/utils/platformBillingStripe', () => ({ stripeForPlatformBilling: async () => stripe }))

const { chargeSmsMonth } = await import('../../server/utils/smsCharges')

type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let segments: number

function database() {
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = []
    let patch: Row | null = null
    let added: Row | null = null
    let error: { code: string; message: string } | null = null
    const rows = () => tables[table]!.filter((row) => filters.every((f) => f(row)))
    const settle = () => {
      if (patch) rows().forEach((row) => Object.assign(row, patch))
      return { data: rows(), error }
    }
    const query = {
      select: () => query,
      order: () => query,
      not: () => query,
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), query),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), query),
      update: (v: Row) => ((patch = v), query),
      insert: (v: Row) => {
        if (tables[table]!.some((r) => r.account_id === v.account_id && r.month === v.month)) error = { code: '23505', message: 'duplicate' }
        else tables[table]!.push((added = { charged_at: null, created_at: '2027-02-01T07:15:00Z', ...v }))
        return query
      },
      single: async () => ({ data: added, error }),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (done: (r: unknown) => unknown) => Promise.resolve(settle()).then(done),
    }
    return query
  }
  return { from, rpc: async () => ({ data: [{ sent_segments: segments }], error: null }) } as never
}

/** 1 February, 1:15 in the morning in Texas. */
const FEB_1 = new Date('2027-02-01T07:15:00Z')
const run = (now = FEB_1) => chargeSmsMonth(database(), '2027-01-01', now)
const items = () => stripe.invoiceItems.create.mock.calls.map(([item]) => item)

beforeEach(() => {
  vi.clearAllMocks()
  segments = 320
  tables = {
    sms_connections: [{ account_id: 'a', status: 'active' }],
    subscriptions: [{ account_id: 'a', status: 'active', comped: false, stripe_customer_id: 'cus', stripe_subscription_id: 'sub' }],
    accounts: [{ id: 'a', region: 'us' }],
    clinics: [{ account_id: 'a', timezone: 'America/Chicago' }],
    sms_charges: [],
  }
  stripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub', status: 'active', cancel_at_period_end: false, cancel_at: null, items: { data: [{ price: { recurring: { interval: 'month', interval_count: 1 } } }] } })
  stripe.invoiceItems.create.mockImplementation(async (item: Row) => ({ id: `ii_${item.description}` }))
  stripe.invoices.create.mockResolvedValue({ id: 'in' })
  stripe.invoices.retrieve.mockResolvedValue({ id: 'in', status: 'draft' })
})

describe('Charging a month of texts', () => {
  it("leaves the fee and the texts on a monthly plan's next invoice", async () => {
    expect((await run()).charged).toEqual(['a'])
    expect(items()).toMatchObject([
      { subscription: 'sub', currency: 'usd', amount: 1200, description: 'Text messages, monthly fee' },
      { subscription: 'sub', currency: 'usd', quantity: 320, unit_amount_decimal: '3', description: 'Text messages sent, January 2027' },
    ])
    expect(stripe.invoices.create).not.toHaveBeenCalled()
    expect(tables.sms_charges).toMatchObject([{ month: '2027-01-01', sent: 320, sent_cents: 960, fee_cents: 1200 }])
  })

  it('charges it once, however often the job runs', async () => {
    await run()
    expect((await run()).charged).toEqual([])
    expect(items()).toHaveLength(2)
  })

  it('finishes a charge cut off half way with the figures it was claimed at', async () => {
    stripe.invoiceItems.create.mockRejectedValueOnce(new Error('Stripe is down'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    expect((await run()).charged).toEqual([])
    segments = 999
    expect((await run()).charged).toEqual(['a'])
    expect(items().at(-1)).toMatchObject({ quantity: 320 })
  })

  it('waits until the month is over where the clinic is', async () => {
    // 00:15 on the 1st in UTC is still 31 January in Texas.
    expect((await run(new Date('2027-02-01T00:15:00Z'))).charged).toEqual([])
    expect(tables.sms_charges).toEqual([])
  })

  it('gives an annual plan an invoice of its own', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub', status: 'active', cancel_at_period_end: false, cancel_at: null, items: { data: [{ price: { recurring: { interval: 'year', interval_count: 1 } } }] } })
    expect((await run()).charged).toEqual(['a'])
    expect(items().every((item) => item.invoice === 'in' && !item.subscription)).toBe(true)
    expect(stripe.invoices.finalizeInvoice).toHaveBeenCalledOnce()
  })

  it('charges only the last texts of a number switched off', async () => {
    tables.sms_connections![0]!.status = 'off'
    await run()
    expect(items()).toHaveLength(1)
    expect(items()[0]).toMatchObject({ quantity: 320 })
  })

  it.each([
    ['a complimentary account', { comped: true }],
    ['a trial', { status: 'trialing' }],
    ['a clinic with no card', { stripe_customer_id: null }],
  ])('does not charge %s', async (_, over) => {
    Object.assign(tables.subscriptions![0]!, over)
    expect((await run()).charged).toEqual([])
    expect(items()).toEqual([])
  })

  it('does not charge a clinic billed in euros', async () => {
    tables.accounts![0]!.region = 'es'
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    expect((await run()).charged).toEqual([])
  })
})
