import { describe, expect, it } from 'vitest'
import type { FacturaRow } from '../../types/patientFacturas'
import { amountCorrectedText, bonoMoneyOf, bonoPaidLine, facturaAnnulQuestionOf, giftBonoPayment, paymentAmountCorrectable, type MoneyLedger, type MoneyPayment } from '../../utils/moneyCorrections'

const es = (_en: string, text: string) => text
const words = { t: es, methodName: (k: string) => k, formatShortDate: () => '3 dic', formatShortDateYear: () => '3 dic 2026' }

const pay = (over: Partial<MoneyPayment> = {}): MoneyPayment => ({ id: 'p1', invoice_id: null, amount_cents: 48000, method: 'cash', paid_at: '2026-12-03T10:00:00Z', package_purchase_id: 'b1', ...over })
const factura = (over: Partial<FacturaRow> = {}): FacturaRow => ({
  id: 'f1', number: 'F-1', kind: 'simplified', description: 'Bono', amount_cents: 48000, issued_at: '2026-12-03', recipient_name: null, recipient_nif: null, recipient_address: null,
  recipient_patient_id: null, payment_id: 'p1', rectifies_factura_id: null, rectification_type: null, annulled_at: null, ...over,
})
const ledger = (over: Partial<MoneyLedger> = {}): MoneyLedger => ({ invoices: [], payments: [pay()], creditPaymentIds: new Set(), gocardlessPaymentIds: [], facturas: [factura()], ...over })
const refundOf = (cents: number) => ({
  invoices: [{ id: 'r1', status: 'paid', total_cents: 0, is_refund: true, refunds_invoice_id: null, refunds_payment_id: 'p1' }],
  payments: [pay(), pay({ id: 'p2', invoice_id: 'r1', amount_cents: -cents, package_purchase_id: 'b1' })],
})

describe('gifting a bono', () => {
  it('asks about the money still on it, naming the factura in force', () => {
    const l = ledger({ facturas: [factura(), factura({ id: 'f2', number: 'R-1', kind: 'rectificativa', payment_id: null, rectifies_factura_id: 'f1', rectification_type: 'S' })] })
    const q = giftBonoPayment(bonoMoneyOf(l.payments, l), l, words)
    expect(q).toMatchObject({ cents: 48000, count: 1, method: 'cash', facturaNumbers: ['R-1'], notMadePossible: true })
    expect(q!.text).toMatch(/en efectivo del 3 dic/)
  })
  it('asks nothing once it was all returned', () => {
    const l = ledger(refundOf(48000))
    expect(giftBonoPayment(bonoMoneyOf(l.payments, l), l, words)).toBeNull()
  })
  it('a payment partly returned, or charged by a processor, was made', () => {
    const part = ledger(refundOf(1000))
    expect(giftBonoPayment(bonoMoneyOf(part.payments, part), part, words)).toMatchObject({ cents: 47000, notMadePossible: false })
    const debit = ledger({ gocardlessPaymentIds: ['p1'] })
    expect(giftBonoPayment(bonoMoneyOf(debit.payments, debit), debit, words)!.notMadePossible).toBe(false)
  })
  it('credit spent on it is not money', () => {
    const l = ledger({ payments: [pay({ method: 'credit' })] })
    expect(bonoMoneyOf(l.payments, l)).toMatchObject({ cents: 0, creditCents: 48000 })
  })
  it('says who gifted it, or how it was paid', () => {
    const money = bonoMoneyOf([pay()], ledger())
    expect(bonoPaidLine({ gifted_at: '2026-12-26', gifted_by_name: 'Marta' }, money, words)).toBe('Regalado el 3 dic 2026 por Marta')
    expect(bonoPaidLine({}, money, words)).toBe('Pagado el 3 dic 2026, en efectivo')
  })
})

describe('annulling a factura', () => {
  it('offers both answers for a payment that stands', () => {
    expect(facturaAnnulQuestionOf(factura(), ledger())).toMatchObject({ refundableCents: 48000, notMadePossible: true })
  })
  it('asks nothing when its payment is gone or already returned', () => {
    expect(facturaAnnulQuestionOf(factura({ payment_id: null }), ledger())).toBeNull()
    expect(facturaAnnulQuestionOf(factura(), ledger(refundOf(48000)))).toBeNull()
  })
})

describe('correcting an amount', () => {
  it('only on what correct_payment_amount() accepts', () => {
    expect(paymentAmountCorrectable(pay(), ledger())).toBe(true)
    expect(paymentAmountCorrectable(pay({ package_purchase_id: null }), ledger())).toBe(false)
    expect(paymentAmountCorrectable(pay({ stripe_payment_intent_id: 'pi' }), ledger())).toBe(false)
    expect(paymentAmountCorrectable(pay({ processor: true }), ledger())).toBe(false)
    expect(paymentAmountCorrectable(pay(), ledger({ creditPaymentIds: new Set(['p1']) }))).toBe(false)
    expect(paymentAmountCorrectable(pay(), ledger(refundOf(100)))).toBe(false)
  })
  it('says when the receipt is owed again', () => {
    expect(amountCorrectedText(4000, 'R-2', 'INV-9', es)).toMatch(/rectificativa R-2\. INV-9 ya no está pagado del todo/)
    expect(amountCorrectedText(4000, null, null, es)).toMatch(/^Importe corregido a 40,00.€\.$/)
  })
})
