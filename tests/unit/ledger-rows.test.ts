import { describe, expect, it } from 'vitest'
import { buildLedgerRows, ledgerMoney, type LedgerRowsInput, type LedgerSourceInvoice, type LedgerSourcePayment } from '../../utils/ledgerRows'

// The rows of a patient's ledger (utils/ledgerRows.ts), in English, with the
// dates and payment methods left as they are so what a row says is plain.

const format = { t: (en: string) => en, date: (iso: string) => iso.slice(0, 10), method: (key: string) => `[${key}]` }

function invoice(over: Partial<LedgerSourceInvoice> & { id: string }): LedgerSourceInvoice {
  return { invoice_number: `R-${over.id}`, status: 'issued', total_cents: 2000, created_at: '2026-12-01T10:00:00Z', is_refund: false, refunds_invoice_id: null, refunds_payment_id: null, ...over }
}
function payment(over: Partial<LedgerSourcePayment> & { id: string }): LedgerSourcePayment {
  return { invoice_id: null, amount_cents: 2000, method: 'card', paid_at: '2026-12-01T11:00:00Z', team_members: { full_name: 'Desk' }, ...over }
}
function rows(over: Partial<LedgerRowsInput>) {
  return buildLedgerRows({ patientId: 'me', invoices: [], payments: [], credits: [], packageSessions: [], lineItemDescriptions: {}, ...over }, format)
}
const byKey = (list: ReturnType<typeof rows>, key: string) => list.find((r) => r.key === key)!

describe('a receipt', () => {
  it('owes its total while nothing pays it, and offers nothing to refund', () => {
    const r = byKey(rows({ invoices: [invoice({ id: 'i1' })], lineItemDescriptions: { i1: ['Adjustment'] } }), 'invoice-i1')
    expect(r.kind).toBe('receipt')
    expect(r.statusText).toBe(`Unpaid ${ledgerMoney(2000)}`)
    expect(r.statusTone).toBe('danger')
    expect(r.invoiceOpenCents).toBe(2000)
    expect(r.refundableCents).toBe(0)
    expect(r.sub).toBe('Adjustment')
  })

  it('is paid once a payment covers it, and the payment can be refunded on the receipt', () => {
    const list = rows({ invoices: [invoice({ id: 'i1' })], payments: [payment({ id: 'p1', invoice_id: 'i1' })] })
    const r = byKey(list, 'invoice-i1')
    expect(r.statusText).toBe('Paid')
    expect(r.invoiceOpenCents).toBe(0)
    expect(r.refundableCents).toBe(2000)
    const p = byKey(list, 'payment-p1')
    expect(p.statusText).toBe('Applied')
    expect(p.statusTitle).toBe('Applied to R-i1')
    expect(p.paymentRefundableCents).toBe(2000)
    expect(p.paymentAmountCorrectable).toBe(true)
  })

  it('cannot be refunded in cash when it was written off', () => {
    const list = rows({ invoices: [invoice({ id: 'i1', status: 'paid' })], payments: [payment({ id: 'w', invoice_id: 'i1', method: 'write_off' })] })
    expect(byKey(list, 'invoice-i1').refundableCents).toBe(0)
    expect(byKey(list, 'payment-w').paymentMethodChangeable).toBe(false)
  })

  it('moves no money and owes nothing when void', () => {
    const r = byKey(rows({ invoices: [invoice({ id: 'i1', status: 'void' })] }), 'invoice-i1')
    expect(r.statusText).toBe('Void')
    expect(r.debitCents).toBe(0)
    expect(r.invoiceOpenCents).toBe(0)
  })
})

describe('a refund', () => {
  it('reads as money back against the receipt it corrects', () => {
    const list = rows({
      invoices: [invoice({ id: 'i1', status: 'paid' }), invoice({ id: 'rf', is_refund: true, total_cents: -500, refunds_invoice_id: 'i1', created_at: '2026-12-02T10:00:00Z' })],
      payments: [payment({ id: 'p1', invoice_id: 'i1' }), payment({ id: 'p2', invoice_id: 'rf', amount_cents: -500, paid_at: '2026-12-02T10:00:00Z' })],
    })
    const r = byKey(list, 'invoice-rf')
    expect(r.kind).toBe('refundReceipt')
    expect(r.description).toBe('Refund — R-i1')
    expect(r.creditCents).toBe(500)
    expect(byKey(list, 'invoice-i1').refundableCents).toBe(1500)
    const out = byKey(list, 'payment-p2')
    expect(out.kind).toBe('paymentOut')
    expect(out.debitCents).toBe(500)
    expect(out.statusText).toBe('Refunded')
  })

  it('names the payment it returned when that payment had no receipt', () => {
    const list = rows({
      invoices: [invoice({ id: 'rf', is_refund: true, total_cents: -500, refunds_payment_id: 'p1' })],
      payments: [payment({ id: 'p1', paid_at: '2026-11-20T10:00:00Z' })],
    })
    expect(byKey(list, 'invoice-rf').description).toBe('Refund — payment of 2026-11-20')
  })
})

describe('payments', () => {
  it('leaves out credit spent, which is not money coming in', () => {
    const list = rows({ payments: [payment({ id: 'c', method: 'credit' })] })
    expect(list.find((r) => r.key === 'payment-c')).toBeUndefined()
  })

  it('say what they were for and who took them', () => {
    const list = rows({
      payments: [
        payment({ id: 'a', paid_at: '2026-12-01T09:00:00Z' }),
        payment({ id: 'b', package_purchase_id: 'pk', stripe_payment_intent_id: 'pi_1', team_members: null, paid_at: '2026-12-02T09:00:00Z' }),
        payment({ id: 'c', team_members: null, paid_at: '2026-12-03T09:00:00Z' }),
      ],
      gocardlessPaymentRefs: { c: 'PM123' },
    })
    expect(byKey(list, 'payment-a').description).toBe('Payment on account')
    expect(byKey(list, 'payment-a').recordedBy).toBe('Desk')
    expect(byKey(list, 'payment-b').description).toBe('Bono payment')
    expect(byKey(list, 'payment-b').recordedBy).toBe('Automatic (card on file)')
    expect(byKey(list, 'payment-c').recordedBy).toBe('Automatic (direct debit)')
    expect(byKey(list, 'payment-c').note).toBe('GoCardless PM123')
    expect(byKey(list, 'payment-c').paymentDateChangeable).toBe(false)
  })

  it('are numbered oldest first and listed newest first', () => {
    const list = rows({ payments: [payment({ id: 'late', paid_at: '2026-12-05T09:00:00Z' }), payment({ id: 'early', paid_at: '2026-12-01T09:00:00Z' })] })
    expect(list.map((r) => r.ref)).toEqual(['PAY-2', 'PAY-1'])
  })
})

describe('account credit', () => {
  it('keeps a running figure, leaving a balance adjustment out of it', () => {
    const list = rows({
      credits: [
        { id: 'c1', amount_cents: 3000, reason: null, method: 'cash', invoice_id: null, created_at: '2026-12-01T09:00:00Z' },
        { id: 'c2', amount_cents: -41600, reason: 'Cutover', method: null, invoice_id: null, created_at: '2026-12-02T09:00:00Z', external_reference: 'bono-cutover-1' },
        { id: 'c3', amount_cents: -1000, reason: 'Spent', method: null, invoice_id: null, created_at: '2026-12-03T09:00:00Z' },
      ],
    })
    expect(byKey(list, 'credit-c1').statusText).toBe(`${ledgerMoney(3000)} in credit`)
    expect(byKey(list, 'credit-c2').statusText).toBe('Balance adjustment')
    expect(byKey(list, 'credit-c3').statusText).toBe(`${ledgerMoney(2000)} in credit`)
    expect(byKey(list, 'credit-c1').description).toBe('Account credit')
    expect(byKey(list, 'credit-c1').detail).toContainEqual({ label: 'Method', value: '[cash]' })
  })
})

describe('bono sessions', () => {
  it('show a visit drawn from a bono as moving no money', () => {
    const list = rows({ packageSessions: [{ id: 's1', package_name: 'Bono 10', package_purchase_id: 'pk', amount_cents: 2450, used_at: '2026-12-01T09:00:00Z', appointment_id: 'a1' } as never] })
    const r = byKey(list, 'pkgsession-s1')
    expect(r.noMoneyMoved).toBe(true)
    expect(r.debitCents).toBe(0)
    expect(r.ref).toBe('PKG-1')
    expect(r.statusText).toBe(`${ledgerMoney(2450)} from bono`)
    expect(r.bonoKey).toBe('pk')
  })

  it('show a relative’s visit on the owner’s bono as a debit on the owner', () => {
    const list = rows({
      sharedBonoDraws: [{ invoice_id: 'i9', invoice_number: 'R-9', created_at: '2026-12-01T09:00:00Z', patient_id: 'kid', owner_patient_id: 'me', package_name: 'Bono 10', amount_cents: 2450, other_patient: { first_name: 'Alex', last_name: 'Doe' } }],
    })
    const r = byKey(list, 'shared-bono-i9')
    expect(r.description).toBe('Bono session used by Alex Doe')
    expect(r.debitCents).toBe(2450)
  })
})

describe('what a payment row offers', () => {
  it('a payment a processor charged can be neither rewritten nor deleted', () => {
    const p = byKey(rows({ invoices: [invoice({ id: 'i1' })], payments: [payment({ id: 'p1', invoice_id: 'i1', processor: true })] }), 'payment-p1')
    expect(p).toMatchObject({ paymentMethodChangeable: false, paymentAmountCorrectable: false, paymentDateChangeable: false, paymentDeletable: false, paymentRefundableCents: 2000 })
  })
  it('a payment with a refund against it stays; once that refund is void it can go', () => {
    const refund = invoice({ id: 'r1', is_refund: true, total_cents: -500, refunds_invoice_id: 'i1', refunds_payment_id: 'p1' })
    const payments = [payment({ id: 'p1', invoice_id: 'i1' }), payment({ id: 'p2', invoice_id: 'r1', amount_cents: -500 })]
    expect(byKey(rows({ invoices: [invoice({ id: 'i1' }), refund], payments }), 'payment-p1').paymentDeletable).toBe(false)
    expect(byKey(rows({ invoices: [invoice({ id: 'i1' }), { ...refund, status: 'void' }], payments }), 'payment-p1').paymentDeletable).toBe(true)
  })
  it('a receipt whose bono money went back has nothing left to refund', () => {
    const list = rows({
      invoices: [invoice({ id: 'i1' }), invoice({ id: 'r1', is_refund: true, total_cents: 0, refunds_invoice_id: 'i1', refunds_payment_id: 'p1' })],
      payments: [payment({ id: 'p1', invoice_id: 'i1' }), payment({ id: 'p2', invoice_id: 'r1', amount_cents: -2000 })],
    })
    expect(byKey(list, 'invoice-i1').refundableCents).toBe(0)
  })
})
