import { describe, expect, it } from 'vitest'
import { foldLedgerRows, ledgerEntryAmount, ledgerPaidWith } from '../../utils/ledgerEntries'
import { ledgerMoney, type LedgerRow } from '../../utils/ledgerRows'

const words = { t: (_en: string, es: string) => es, method: (k: string) => ({ cash: 'Efectivo', card: 'Tarjeta' })[k] ?? k }
const row = (r: Partial<LedgerRow> & { key: string }): LedgerRow =>
  ({ kind: 'receipt', ref: '', date: '2026-12-01T10:00:00Z', description: '', sub: '', debitCents: 0, creditCents: 0, statusText: '', statusTone: 'neutral', detail: [], ...r }) as unknown as LedgerRow
const payment = (key: string, cents: number, method: string, over: Partial<LedgerRow> = {}) =>
  row({ key, kind: 'paymentIn', paymentId: key, paymentAmountCents: cents, paymentMethod: method, creditCents: cents, ...over })

describe('foldLedgerRows', () => {
  it('puts the payments of a receipt inside it, oldest first', () => {
    const out = foldLedgerRows([
      payment('late', 2500, 'card', { paymentInvoiceId: 'r1', date: '2026-12-03T10:00:00Z' }),
      payment('early', 2000, 'cash', { paymentInvoiceId: 'r1', date: '2026-12-02T10:00:00Z' }),
      row({ key: 'receipt', invoiceId: 'r1', debitCents: 4500 }),
    ])
    expect(out.map((e) => e.key)).toEqual(['receipt'])
    expect(out[0]!.payments.map((p) => p.key)).toEqual(['early', 'late'])
  })

  it('leaves a payment alone when its receipt is not there', () => {
    const out = foldLedgerRows([payment('p1', 2000, 'cash', { paymentInvoiceId: 'gone' }), payment('p2', 1000, 'cash')])
    expect(out.map((e) => e.key)).toEqual(['p1', 'p2'])
    expect(out.every((e) => e.payments.length === 0)).toBe(true)
  })

  it('shows a top-up once: its payment goes inside the credit row', () => {
    const out = foldLedgerRows([row({ key: 'c1', kind: 'credit', creditPaymentId: 'p1', creditCents: 5000 }), payment('p1', 5000, 'cash')])
    expect(out).toHaveLength(1)
    expect(out[0]!.payments.map((p) => p.key)).toEqual(['p1'])
  })

  it('never shows one payment twice', () => {
    const out = foldLedgerRows([
      row({ key: 'receipt', invoiceId: 'r1' }),
      row({ key: 'c1', kind: 'credit', creditPaymentId: 'p1' }),
      payment('p1', 5000, 'cash', { paymentInvoiceId: 'r1' }),
    ])
    expect(out.flatMap((e) => e.payments).map((p) => p.key)).toEqual(['p1'])
  })
})

describe('ledgerEntryAmount', () => {
  it('signs money in, money back and nothing moved', () => {
    expect(ledgerEntryAmount(row({ key: 'a', debitCents: 4500 }))).toBe(ledgerMoney(4500))
    expect(ledgerEntryAmount(payment('b', 4500, 'cash'))).toBe(`+${ledgerMoney(4500)}`)
    expect(ledgerEntryAmount(row({ key: 'c', kind: 'paymentOut', debitCents: 4500 }))).toBe(ledgerMoney(-4500))
    expect(ledgerEntryAmount(row({ key: 'd', kind: 'refundReceipt', creditCents: 4500 }))).toBe(ledgerMoney(-4500))
    expect(ledgerEntryAmount(row({ key: 'e', debitCents: 4500, voided: true }))).toBe('—')
    expect(ledgerEntryAmount(row({ key: 'f', debitCents: 4500, noMoneyMoved: true }))).toBe('—')
  })
})

describe('ledgerPaidWith', () => {
  it('names one method alone and several with their amounts', () => {
    const receipt = row({ key: 'r', invoiceId: 'r1' })
    expect(ledgerPaidWith(receipt, [payment('p', 4500, 'cash')], words)).toBe('Efectivo')
    expect(ledgerPaidWith(receipt, [payment('p', 2000, 'cash'), payment('q', 2500, 'card')], words)).toBe(`Efectivo ${ledgerMoney(2000)} + Tarjeta ${ledgerMoney(2500)}`)
  })

  it('names the bono of a bono visit, and the note of a receipt settled elsewhere', () => {
    expect(ledgerPaidWith(row({ key: 'v', kind: 'bonoVisit', bonoName: 'Bono 10' }), [], words)).toBe('Bono 10')
    expect(ledgerPaidWith(row({ key: 'n', invoiceId: 'r1', invoiceOpenCents: 0, note: 'Pagado con otro bono.' }), [], words)).toBe('Pagado con otro bono')
    expect(ledgerPaidWith(row({ key: 'u', invoiceId: 'r1', invoiceOpenCents: 4500 }), [], words)).toBe('—')
  })
})
