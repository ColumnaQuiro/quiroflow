import { describe, expect, it } from 'vitest'
import { bonoCardExpiryNote, bonoExpiryButtonLabel, bonoUsable } from '../../utils/bonoExpiry'
import { bonoCollectPrefillCents, bonoDueCents, bonoInstallmentLine, type BonoInstallmentPlan, type BonoOwedPosition } from '../../utils/bonoInstallments'
import { SCHEDULE_TONE, scheduleIntervalLabel, scheduleStatusLabel } from '../../utils/paymentSchedules'
import { canAnnulFactura, facturaOutstandingCents, type FacturaForOutstanding } from '../../utils/facturaOutstanding'
import { cardBrandName, cardExpiryText, cardLabelText } from '../../utils/cardDetails'
import { appliedCreditNote, owedReceiptsOf, receiptCoveredElsewhereCents } from '../../utils/owing'

// What the patient's Billing tab used to work out inline, now in utils so it
// can be read and tested on its own.

const es = (_en: string, es: string) => es
const en = (en: string, _es: string) => en
const day = (d: string) => d
const money = (cents: number) => `${cents / 100} €`
const TODAY = '2026-12-18'

describe('the bono card’s expiry note', () => {
  it('names the date while it is far off', () => {
    expect(bonoCardExpiryNote({ expires_at: '2027-12-14' }, TODAY, es, day)).toEqual({ text: 'caduca el 2027-12-14', soon: false })
    expect(bonoCardExpiryNote({ expires_at: '2027-12-14' }, TODAY, en, day)?.text).toBe('expires on 2027-12-14')
  })

  it('counts the days, in amber, in its last 30', () => {
    expect(bonoCardExpiryNote({ expires_at: '2027-01-07' }, TODAY, es, day)).toEqual({ text: 'caduca en 20 días, el 2027-01-07', soon: true })
    expect(bonoCardExpiryNote({ expires_at: '2026-12-19' }, TODAY, es, day)).toEqual({ text: 'caduca mañana, el 2026-12-19', soon: true })
  })

  it('says the rule while it waits for a first session', () => {
    const waiting = { expires_at: null, expires_after_count: 6, expires_after_unit: 'month', expires_from: 'first_session' }
    expect(bonoCardExpiryNote(waiting, TODAY, es, day)).toEqual({ text: 'caduca 6 meses después de la 1.ª sesión', soon: false })
  })

  it('says nothing once it has expired, or when it never does', () => {
    expect(bonoCardExpiryNote({ expires_at: TODAY }, TODAY, es, day)).toBeNull()
    expect(bonoCardExpiryNote({ expires_at: null }, TODAY, es, day)).toBeNull()
  })

  it('offers to extend an expired bono and to change or set any other', () => {
    expect(bonoExpiryButtonLabel({ expires_at: '2026-12-01' }, TODAY, es)).toBe('Ampliar caducidad')
    expect(bonoExpiryButtonLabel({ expires_at: '2027-12-14' }, TODAY, es)).toBe('Cambiar caducidad')
    expect(bonoExpiryButtonLabel({ expires_at: null }, TODAY, es)).toBe('Caducidad')
  })

  it('lets a session come off only an open, unexpired bono with sessions left', () => {
    const open = { is_closed: false, expires_at: '2027-12-14', sessions_total: 10, sessions_used: 3 }
    expect(bonoUsable(open, TODAY)).toBe(true)
    expect(bonoUsable({ ...open, is_closed: true }, TODAY)).toBe(false)
    expect(bonoUsable({ ...open, expires_at: '2026-12-01' }, TODAY)).toBe(false)
    expect(bonoUsable({ ...open, sessions_used: 10 }, TODAY)).toBe(false)
  })
})

function position(plan: BonoInstallmentPlan, priceCents: number, paidCents: number): BonoOwedPosition {
  const owedCents = priceCents - paidCents
  return { plan, priceCents, owedCents, dueCents: bonoDueCents(owedCents, plan) }
}
const twoPlazos = (sessionsUsed: number): BonoInstallmentPlan => ({ installments: 2, installmentCents: 25000, installmentAmounts: null, sessionsTotal: 10, sessionsUsed })

describe('a bono in plazos', () => {
  it('says how many are paid and when the next one falls due', () => {
    expect(bonoInstallmentLine(position(twoPlazos(0), 50000, 25000), es, money)).toBe('1 de 2 plazos pagados · el siguiente (250 €) tras la sesión 5')
  })

  it('gives only the count once a plazo is due, or when all are paid', () => {
    expect(bonoInstallmentLine(position(twoPlazos(5), 50000, 25000), es, money)).toBe('1 de 2 plazos pagados')
    expect(bonoInstallmentLine(position(twoPlazos(5), 50000, 50000), es, money)).toBe('2 de 2 plazos pagados')
  })

  it('says nothing for a bono paid at once', () => {
    const atOnce: BonoInstallmentPlan = { installments: null, installmentCents: null, installmentAmounts: null, sessionsTotal: 10, sessionsUsed: 0 }
    expect(bonoInstallmentLine(position(atOnce, 50000, 0), es, money)).toBe('')
  })

  it('is collected a plazo at a time: what is due, else the next plazo, never more than is owed', () => {
    const uneven = (sessionsUsed: number): BonoInstallmentPlan => ({ installments: 2, installmentCents: null, installmentAmounts: [30000, 20000], sessionsTotal: 10, sessionsUsed })
    // 100 paid of the first 300: 200 of it is due now.
    expect(bonoCollectPrefillCents(position(uneven(0), 50000, 10000))).toBe(20000)
    // First plazo paid, second not due yet: the second, paid ahead.
    expect(bonoCollectPrefillCents(position(uneven(0), 50000, 30000))).toBe(20000)
    // 50 of the second already paid ahead: only the 150 left.
    expect(bonoCollectPrefillCents(position(uneven(0), 50000, 35000))).toBe(15000)
  })

  it('is collected whole when it was sold to be paid at once', () => {
    const atOnce: BonoInstallmentPlan = { installments: null, installmentCents: null, installmentAmounts: null, sessionsTotal: 10, sessionsUsed: 0 }
    expect(bonoCollectPrefillCents(position(atOnce, 50000, 38000))).toBe(12000)
  })
})

describe('autopay in words', () => {
  it('names the status, and leaves an unknown one as stored', () => {
    expect(scheduleStatusLabel('past_due', es)).toBe('Pago fallido')
    expect(scheduleStatusLabel('canceled', en)).toBe('Stopped')
    expect(scheduleStatusLabel('paused_by_stripe', es)).toBe('paused_by_stripe')
    expect(SCHEDULE_TONE.past_due).toBe('danger')
  })

  it('names the period after "every"', () => {
    expect(scheduleIntervalLabel('month', 1, es)).toBe('mes')
    expect(scheduleIntervalLabel('month', 3, es)).toBe('3 meses')
    expect(scheduleIntervalLabel('week', 2, en)).toBe('2 weeks')
    expect(scheduleIntervalLabel('fortnight', 2, es)).toBe('2 fortnight')
  })
})

describe('what a factura still documents', () => {
  const full = (over: Partial<FacturaForOutstanding> = {}): FacturaForOutstanding => ({
    id: 'f1',
    kind: 'full',
    amount_cents: 5000,
    payment_id: null,
    rectifies_factura_id: null,
    annulled_at: null,
    ...over,
  })
  const rect = (id: string, of: string, cents: number): FacturaForOutstanding => ({ id, kind: 'rectificativa', amount_cents: cents, payment_id: null, rectifies_factura_id: of, annulled_at: null })

  it('is its amount less its own rectificativas', () => {
    const f = full()
    expect(facturaOutstandingCents(f, [f, rect('r1', 'f1', -2000), rect('r2', 'other', -1000)])).toBe(3000)
  })

  it('is nothing once annulled outright', () => {
    const f = full({ annulled_at: '2026-12-01T10:00:00Z' })
    expect(facturaOutstandingCents(f, [f])).toBe(0)
  })

  it('can be annulled only with its payment removed and something left to cancel', () => {
    const f = full()
    expect(canAnnulFactura(f, [f])).toBe(true)
    expect(canAnnulFactura(full({ payment_id: 'p1' }), [])).toBe(false)
    expect(canAnnulFactura(rect('r1', 'f1', -2000), [])).toBe(false)
    expect(canAnnulFactura(f, [f, rect('r1', 'f1', -5000)])).toBe(false)
  })
})

describe('a saved card in words', () => {
  it('reads brand, last four and expiry', () => {
    expect(cardBrandName('mastercard')).toBe('Mastercard')
    expect(cardLabelText({ brand: 'visa', last4: '4242' })).toBe('Visa •••• 4242')
    expect(cardExpiryText(4, 2027)).toBe('04/27')
    expect(cardExpiryText(null, 2027)).toBeNull()
  })
})

describe('what "Owed now" is made of', () => {
  const inv = (id: string, created_at: string, total_cents: number, status = 'unpaid', is_refund = false) => ({ id, invoice_number: id.toUpperCase(), created_at, status, is_refund, total_cents })

  it('lists each unpaid receipt with what is left on it, oldest first', () => {
    const invoices = [inv('a', '2026-02-01', 5000), inv('b', '2026-01-01', 3000), inv('c', '2026-01-15', 2000, 'paid'), inv('d', '2026-01-20', 900, 'unpaid', true), inv('e', '2026-01-10', 1000)]
    const payments = [
      { invoice_id: 'a', amount_cents: 2000 },
      { invoice_id: 'e', amount_cents: 1000 },
      { invoice_id: null, amount_cents: 500 },
    ]
    expect(owedReceiptsOf(invoices, payments)).toEqual([
      { id: 'b', number: 'B', at: '2026-01-01', leftCents: 3000 },
      { id: 'a', number: 'A', at: '2026-02-01', leftCents: 3000 },
    ])
  })
})

describe('where spent credit went', () => {
  const invoices = [
    { id: 'i1', invoice_number: 'R-1' },
    { id: 'i2', invoice_number: 'R-2' },
    { id: 'i3', invoice_number: 'R-3' },
  ]

  it('names the receipts it paid, two and a count', () => {
    const credits = [
      { amount_cents: -1000, invoice_id: 'i1' },
      { amount_cents: -500, invoice_id: 'i2' },
      { amount_cents: -200, invoice_id: 'i3' },
      { amount_cents: 3000, invoice_id: null },
    ]
    expect(appliedCreditNote(credits, invoices, es, money)).toBe('17 € de crédito aplicado a R-1, R-2 y 1 más.')
  })

  it('says it went to charges when the receipts are not loaded, and nothing when none was spent', () => {
    expect(appliedCreditNote([{ amount_cents: -1000, invoice_id: 'gone' }], invoices, es, money)).toBe('10 € de crédito se ha aplicado a cargos.')
    expect(appliedCreditNote([{ amount_cents: 3000, invoice_id: null }], invoices, es, money)).toBeNull()
  })
})

describe('what money naming no receipt has already paid of one', () => {
  const receipt = { id: 'r1', total_cents: 5000 }

  it('is the total less its own payments and what is still owed', () => {
    // 50,00 receipt, 10,00 paid against it, 5,00 still owed: 35,00 came from elsewhere.
    expect(receiptCoveredElsewhereCents(receipt, [{ invoice_id: 'r1', amount_cents: 1000 }, { invoice_id: 'r2', amount_cents: 700 }], 500)).toBe(3500)
  })

  it('is nothing when the receipt is owed in full, or not owed on at all', () => {
    expect(receiptCoveredElsewhereCents(receipt, [], 5000)).toBe(0)
    expect(receiptCoveredElsewhereCents(receipt, [], undefined)).toBe(0)
    expect(receiptCoveredElsewhereCents(undefined, [], 500)).toBe(0)
  })
})
