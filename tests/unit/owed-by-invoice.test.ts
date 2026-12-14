import { describe, it, expect } from 'vitest'
import { outstandingCentsOf, owedByInvoice, type OwedInvoice, type OwingPayment } from '../../utils/owing'
import { settleInvoiceIfCovered } from '../../utils/settleInvoice'

// What "Collect" and "Write off" offer on one receipt. Imported PracticeHub
// money names no receipt, so a receipt's total less what is allocated to it
// overstates what is owed on it -- and writing that figure off condoned money
// the patient had already paid.

const invoice = (over: Partial<OwedInvoice> & { id: string; created_at: string }): OwedInvoice => ({
  status: 'unpaid',
  total_cents: 5000,
  is_refund: false,
  ...over,
})

// A PracticeHub history: 90,00 paid on the day of a 45,00 visit, then a 50,00
// visit three days later. 5,00 owed.
const history: OwedInvoice[] = [
  invoice({ id: 'apr24', status: 'paid', total_cents: 4500, created_at: '2026-04-24T17:28:16Z' }),
  invoice({ id: 'apr27', total_cents: 5000, created_at: '2026-04-27T17:00:36Z' }),
]
const historyMoney: OwingPayment[] = [{ invoice_id: null, amount_cents: 9000, method: 'other' }]

describe('What is owed on each receipt', () => {
  it('is what the unallocated money left short, not the receipt total', () => {
    const owed = owedByInvoice(history, historyMoney)
    expect(owed.get('apr27')).toBe(500)
    expect(owed.has('apr24')).toBe(false)
  })

  it('covers the oldest visit first, so today’s visit is owed in full', () => {
    const invoices = [...history, invoice({ id: 'dec3', created_at: '2026-12-03T18:26:51Z' })]
    const owed = owedByInvoice(invoices, historyMoney)
    expect(owed.get('apr27')).toBe(500)
    expect(owed.get('dec3')).toBe(5000)
  })

  it('adds up to what the patient owes', () => {
    const invoices = [...history, invoice({ id: 'dec3', created_at: '2026-12-03T18:26:51Z' })]
    const owed = owedByInvoice(invoices, historyMoney)
    const sum = [...owed.values()].reduce((a, b) => a + b, 0)
    expect(sum).toBe(outstandingCentsOf(invoices, historyMoney))
  })

  it('is nothing once the 5,00 is written off on that receipt', () => {
    const owed = owedByInvoice(history, [...historyMoney, { invoice_id: 'apr27', amount_cents: 500, method: 'write_off' }])
    expect(owed.get('apr27')).toBe(0)
  })

  it('is the receipt’s remainder when no money sits unallocated', () => {
    const invoices = [invoice({ id: 'a', total_cents: 5500, created_at: '2026-12-01T10:00:00Z' })]
    expect(owedByInvoice(invoices, [{ invoice_id: 'a', amount_cents: 2000, method: 'cash' }]).get('a')).toBe(3500)
  })

  it('does not let spent credit cover another receipt', () => {
    // Credit is not money arriving (outstandingCentsOf): a 'credit' payment on
    // one receipt must not make another one look paid.
    const invoices = [
      invoice({ id: 'a', status: 'paid', total_cents: 5000, created_at: '2026-12-01T10:00:00Z' }),
      invoice({ id: 'b', total_cents: 5000, created_at: '2026-12-02T10:00:00Z' }),
    ]
    const payments: OwingPayment[] = [
      { invoice_id: 'a', amount_cents: 4500, method: 'bizum' },
      { invoice_id: 'a', amount_cents: 500, method: 'credit' },
    ]
    expect(owedByInvoice(invoices, payments).get('b')).toBe(5000)
  })

  it('leaves out void receipts and refunds', () => {
    const invoices = [
      invoice({ id: 'v', status: 'void', created_at: '2026-12-01T10:00:00Z' }),
      invoice({ id: 'r', is_refund: true, total_cents: -5000, created_at: '2026-12-02T10:00:00Z' }),
    ]
    expect(owedByInvoice(invoices, []).size).toBe(0)
  })
})

// A minimal stand-in for the two reads and one write settleInvoiceIfCovered makes.
function fakeSupabase(invoice: { total_cents: number; status: string }, payments: { amount_cents: number }[]) {
  const updates: unknown[] = []
  const from = (table: string) => ({
    select: () => ({
      eq: () => (table === 'invoices' ? { maybeSingle: async () => ({ data: invoice }) } : Promise.resolve({ data: payments })),
    }),
    update: (values: unknown) => ({
      eq: async () => {
        updates.push(values)
        return { error: null }
      },
    }),
  })
  return { client: { from }, updates }
}

describe('Settling a receipt partly paid by unallocated money', () => {
  it('settles it with the 5,00 that was left, given what else covered it', async () => {
    const { client, updates } = fakeSupabase({ total_cents: 5000, status: 'unpaid' }, [{ amount_cents: 500 }])
    expect(await settleInvoiceIfCovered(client, 'apr27', 4500)).toBe(true)
    expect(updates).toEqual([{ status: 'paid' }])
  })

  it('does not settle it on its own payments alone, as before', async () => {
    const { client, updates } = fakeSupabase({ total_cents: 5000, status: 'unpaid' }, [{ amount_cents: 500 }])
    expect(await settleInvoiceIfCovered(client, 'apr27')).toBe(false)
    expect(updates).toEqual([])
  })
})

// Two visits owed at 45,00 each, then a 420,00 bono of 12 bought with 180,00
// paid by transfer and today's visit drawn from it. The bono's money is the
// bono's: it pays sessions, not the two visits from before.
describe('Money paid towards a bono', () => {
  const bono = { id: 'bono', price_cents: 42000, sessions_total: 12, sessions_used: 1, charged_at_purchase: false }
  const owedVisits: OwedInvoice[] = [
    invoice({ id: 'sep7', total_cents: 4500, created_at: '2026-09-07T11:13:50Z' }),
    invoice({ id: 'oct13', total_cents: 4500, created_at: '2026-10-13T20:05:19Z' }),
    invoice({ id: 'today', status: 'paid', total_cents: 3500, created_at: '2026-12-11T11:14:44Z' }),
  ]
  const bonoPayment: OwingPayment = { invoice_id: null, amount_cents: 18000, method: 'transfer', package_purchase_id: 'bono' }

  it('does not settle visits owed from before', () => {
    const owed = owedByInvoice(owedVisits, [bonoPayment], [bono])
    expect(owed.get('sep7')).toBe(4500)
    expect(owed.get('oct13')).toBe(4500)
    expect(outstandingCentsOf(owedVisits, [bonoPayment], [bono])).toBe(9000)
  })

  it('read without the bono, still settles them (the old reading)', () => {
    expect(outstandingCentsOf(owedVisits, [bonoPayment])).toBe(0)
  })

  it('still lets other unallocated money cover them', () => {
    const money = [bonoPayment, { invoice_id: null, amount_cents: 9000, method: 'cash' }]
    expect(outstandingCentsOf(owedVisits, money, [bono])).toBe(0)
  })

  it('holds back only what the sessions have not spent', () => {
    // 12 sessions at 35,00: six drawn spend 210,00, more than the 180,00 paid.
    const usedUp = { ...bono, sessions_used: 6 }
    const visits = [...owedVisits, ...[1, 2, 3, 4, 5].map((n) => invoice({ id: `s${n}`, status: 'paid', total_cents: 3500, created_at: `2026-12-1${n}T10:00:00Z` }))]
    expect(outstandingCentsOf(visits, [bonoPayment], [usedUp])).toBe(9000)
  })

  it('leaves a bono invoiced when sold to its own invoice', () => {
    const invoiced = { ...bono, charged_at_purchase: true }
    expect(outstandingCentsOf(owedVisits, [bonoPayment], [invoiced])).toBe(0)
  })
})

// A 380,00 bono of 10 at 38,00, paid by card, 4 used, and a 45,00 visit
// unpaid beside it. Then the bono is refunded (utils/bonoRefund): the refund
// is a payment of its own and the bono's payment stays as it was.
describe('Money paid towards a bono that was refunded', () => {
  const bono = { id: 'bono', price_cents: 38000, sessions_total: 10, sessions_used: 4, charged_at_purchase: false, is_closed: false }
  const visits: OwedInvoice[] = [
    invoice({ id: 'owed', total_cents: 4500, created_at: '2026-12-07T10:00:00Z' }),
    ...[1, 2, 3, 4].map((n) => invoice({ id: `s${n}`, status: 'paid', total_cents: 3800, created_at: `2026-11-0${n}T10:00:00Z` })),
  ]
  const paid: OwingPayment = { invoice_id: null, amount_cents: 38000, method: 'card', package_purchase_id: 'bono' }
  const refundInvoice = { ...invoice({ id: 'ref', status: 'paid', total_cents: 0, created_at: '2026-12-14T10:00:00Z' }), is_refund: true }

  it('owes the visit before the refund: the bono money is the bono\'s', () => {
    expect(outstandingCentsOf(visits, [paid], [bono])).toBe(4500)
  })

  it('closed with 200,00 handed back, the 28,00 left covers part of the visit', () => {
    const refund: OwingPayment = { invoice_id: 'ref', amount_cents: -20000, method: 'card', package_purchase_id: null }
    expect(outstandingCentsOf([...visits, refundInvoice], [paid, refund], [{ ...bono, is_closed: true }])).toBe(1700)
  })

  it('closed with everything unused handed back, the visit is owed in full', () => {
    const refund: OwingPayment = { invoice_id: 'ref', amount_cents: -22800, method: 'card', package_purchase_id: null }
    expect(outstandingCentsOf([...visits, refundInvoice], [paid, refund], [{ ...bono, is_closed: true }])).toBe(4500)
  })

  it('with two sessions taken off, only the six still to use are held', () => {
    const refund: OwingPayment = { invoice_id: 'ref', amount_cents: -7600, method: 'card', package_purchase_id: null }
    const fewer = { ...bono, sessions_total: 8, price_cents: 30400 }
    expect(outstandingCentsOf([...visits, refundInvoice], [paid, refund], [fewer])).toBe(4500)
  })
})
