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
