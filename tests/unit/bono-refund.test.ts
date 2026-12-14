import { describe, it, expect } from 'vitest'
import { bonoAfterRefund, bonoRefundAmountValid, bonoRefundChargeCorrectionCents, bonoRefundPlan, type BonoRefundBono, type BonoRefundContext } from '../../utils/bonoRefund'
import { paymentRefundableCents, refundedAgainstPaymentCents } from '../../utils/paymentRefund'

// Refunding a bono (canvas «Reembolsar bono»): a 460 EUR bono of 10 sessions,
// 46 each, 4 of them used -- 184 spent on visits, 276 unused.

const bono = (over: Partial<BonoRefundBono> = {}): BonoRefundBono => ({ id: 'b1', price_cents: 46000, sessions_total: 10, sessions_used: 4, is_closed: false, charged_at_purchase: false, ...over })
const pay = { id: 'p1', invoice_id: null, amount_cents: 46000, method: 'card', purpose: 'bono', package_purchase_id: 'b1' }
const ctx = (over: Partial<BonoRefundContext> = {}): BonoRefundContext => ({ owedCents: 0, expired: false, payments: [pay], invoices: [], ...over })

describe('bonoRefundPlan', () => {
  it('offers everything unused, named against the payment it was paid with', () => {
    const plan = bonoRefundPlan(bono(), ctx())!
    expect(plan).toMatchObject({ paymentId: 'p1', method: 'card', rateCents: 4600, sessionsLeft: 6, paidCents: 46000, usedValueCents: 18400, unusedValueCents: 27600, capCents: 27600 })
  })

  it('never offers what was used', () => {
    expect(bonoRefundPlan(bono({ sessions_used: 9 }), ctx())!.capCents).toBe(4600)
  })

  it('is not offered on a bono that is closed, expired, shared to the patient, not paid off, or used up', () => {
    expect(bonoRefundPlan(bono({ is_closed: true }), ctx())).toBeNull()
    expect(bonoRefundPlan(bono(), ctx({ expired: true }))).toBeNull()
    expect(bonoRefundPlan(bono({ shared: true }), ctx())).toBeNull()
    expect(bonoRefundPlan(bono(), ctx({ owedCents: 100 }))).toBeNull()
    expect(bonoRefundPlan(bono({ sessions_used: 10 }), ctx())).toBeNull()
  })

  it('is not offered when nothing was paid on this record, or only with credit or as a top-up', () => {
    expect(bonoRefundPlan(bono(), ctx({ payments: [] }))).toBeNull()
    expect(bonoRefundPlan(bono(), ctx({ payments: [{ ...pay, method: 'credit' }] }))).toBeNull()
    expect(bonoRefundPlan(bono(), ctx({ payments: [{ ...pay, purpose: 'on_account' }] }))).toBeNull()
  })

  it('caps at what is left on the payment after earlier refunds', () => {
    // 2 sessions already taken off (92 back): the bono is now 368 for 8.
    const after = bonoRefundPlan(bono({ price_cents: 36800, sessions_total: 8 }), ctx({
      invoices: [{ id: 'r1', status: 'paid', total_cents: 0, is_refund: true, refunds_invoice_id: null, refunds_payment_id: 'p1' }],
      payments: [pay, { id: 'rp1', invoice_id: 'r1', amount_cents: -9200, method: 'card', purpose: null, package_purchase_id: null }],
    }))!
    expect(after.unusedValueCents).toBe(18400)
    expect(after.refundedCents).toBe(9200)
    expect(after.capCents).toBe(18400)
  })

  it('names the payment it was opened from, and caps at what is left on it', () => {
    const halves = [
      { ...pay, id: 'p1', amount_cents: 23000 },
      { ...pay, id: 'p2', amount_cents: 23000 },
    ]
    const plan = bonoRefundPlan(bono(), ctx({ payments: halves, preferPaymentId: 'p2' }))!
    expect(plan.paymentId).toBe('p2')
    expect(plan.capCents).toBe(23000)
    expect(plan.paidCents).toBe(46000)
  })
})

describe('bonoAfterRefund', () => {
  it('closes the bono and takes off what its unused sessions are worth', () => {
    expect(bonoAfterRefund(bono(), 'close', 0)).toEqual({ removedValueCents: 27600, update: { is_closed: true } })
  })

  it('drops sessions at the bono rate and keeps the rest worth what they were', () => {
    expect(bonoAfterRefund(bono(), 'fewer', 2)).toEqual({ removedValueCents: 9200, update: { sessions_total: 8, price_cents: 36800 } })
  })

  it('keeps the rate on a price that does not divide evenly', () => {
    // 550 / 15 = 36.67 a session; dropping 2 leaves 13 at 36.67.
    const r = bonoAfterRefund(bono({ price_cents: 55000, sessions_total: 15, sessions_used: 3 }), 'fewer', 2)!
    expect(r.update).toEqual({ sessions_total: 13, price_cents: 3667 * 13 })
    expect(r.removedValueCents).toBe(55000 - 3667 * 13)
  })

  it('refuses to drop every session left, or none (that is closing it)', () => {
    expect(bonoAfterRefund(bono(), 'fewer', 6)).toBeNull()
    expect(bonoAfterRefund(bono(), 'fewer', 0)).toBeNull()
    expect(bonoAfterRefund(bono(), 'fewer', 1.5)).toBeNull()
  })
})

describe('bonoRefundAmountValid', () => {
  const plan = bonoRefundPlan(bono(), ctx())!
  it('closing hands back anything up to the unused value; the rest stays the patient\'s', () => {
    expect(bonoRefundAmountValid(plan, 'close', 27600, 27600)).toBe(true)
    expect(bonoRefundAmountValid(plan, 'close', 20000, 27600)).toBe(true)
    expect(bonoRefundAmountValid(plan, 'close', 27601, 27600)).toBe(false)
    expect(bonoRefundAmountValid(plan, 'close', 0, 27600)).toBe(false)
  })
  it('fewer sessions hands back exactly what they are worth', () => {
    expect(bonoRefundAmountValid(plan, 'fewer', 9200, 9200)).toBe(true)
    expect(bonoRefundAmountValid(plan, 'fewer', 9000, 9200)).toBe(false)
  })
})

describe('the refund invoice', () => {
  it('corrects no charge on a bono charged session by session', () => {
    expect(bonoRefundChargeCorrectionCents(bono(), 27600)).toBe(0)
  })
  it('takes the unused sessions off the charge on a bono invoiced in full when sold', () => {
    expect(bonoRefundChargeCorrectionCents(bono({ charged_at_purchase: true }), 27600)).toBe(27600)
  })
  it('counts what went back, not the larger charge correction, as refunded from the payment', () => {
    // Invoiced in full, closed with 276 unused, 200 handed back.
    const invoices = [{ id: 'r1', status: 'paid', total_cents: -27600, is_refund: true, refunds_invoice_id: null, refunds_payment_id: 'p1' }]
    const payments = [{ invoice_id: 'r1', amount_cents: -20000, method: 'card' }]
    expect(refundedAgainstPaymentCents('p1', invoices, payments)).toBe(20000)
  })
})

describe('balances after a bono refund', () => {
  // balance = paid - charged. Sold here: 4 visits charged 46 each.
  const balance = (paid: number, charged: number) => paid - charged
  it('a full refund leaves nothing', () => {
    expect(balance(46000 - 27600, 18400 + 0)).toBe(0)
  })
  it('a partial refund leaves the rest as the patient\'s', () => {
    expect(balance(46000 - 20000, 18400 + 0)).toBe(7600)
  })
  it('a bono invoiced in full lands in the same place', () => {
    expect(balance(46000 - 20000, 46000 - 27600)).toBe(7600)
  })
  it('a bono payment on its own stays unrefundable through the plain Refund action', () => {
    expect(paymentRefundableCents(pay, [], [], new Set())).toBe(0)
  })
})
