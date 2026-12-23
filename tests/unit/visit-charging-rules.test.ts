import { describe, it, expect } from 'vitest'
import {
  bonoNextSessionCents,
  bonoPerSessionCents,
  bonoRemainingValueCents,
  bonoVisitChargeCents,
  chargeLeavesVisitOpen,
  creditExceedsSpendable,
  isVisitUpcoming,
  lineItemsTotalCents,
  linePriceChangeable,
  openingPaymentRows,
  splitPaymentCents,
  planInvoiceUnderBono,
  practiceHubChargedAtPurchase,
  visitDepositRestCents,
  visitLineMissing,
} from '../../utils/visitCharging'

// The decisions behind charging one visit, shared by the calendar's Billing
// tab and the staff app's visit screen -- see utils/visitCharging.ts.

const line = (id: string, over: Partial<{ price_cents: number; quantity: number; service_id: string | null }> = {}) => ({
  id,
  price_cents: 4400,
  quantity: 1,
  service_id: null,
  ...over,
})

describe('What a visit is worth against a bono', () => {
  it('is the price over the sessions, rounded once', () => {
    expect(bonoPerSessionCents({ price_cents: 26400, sessions_total: 6 })).toBe(4400)
    // 100 / 3 = 33.33 -> 33 cents
    expect(bonoPerSessionCents({ price_cents: 100, sessions_total: 3 })).toBe(33)
    // 200 / 3 = 66.67 -> 67 cents
    expect(bonoPerSessionCents({ price_cents: 200, sessions_total: 3 })).toBe(67)
  })

  it('is nothing for a bono with no sessions, not Infinity', () => {
    expect(bonoPerSessionCents({ price_cents: 26400, sessions_total: 0 })).toBe(0)
  })
})

// 400 / 12 = 33.33 a session, and 12 x 33.33 = 399.96: every bono whose price
// does not divide evenly finished with a few cents "paid ahead" (or owed, when
// the rate rounded up). The last session takes what is left instead.
describe('The last session of a bono takes what the rounding left', () => {
  const bono = (sessions_used: number, over: Partial<{ price_cents: number; sessions_total: number }> = {}) =>
    ({ price_cents: 40000, sessions_total: 12, sessions_used, ...over })

  it('charges the per-session rate before the last session', () => {
    expect(bonoNextSessionCents(bono(0))).toBe(3333)
    expect(bonoNextSessionCents(bono(10))).toBe(3333)
  })

  it('charges the remainder on the last session, rounded down or up', () => {
    expect(bonoNextSessionCents(bono(11))).toBe(3337)
    // 550 / 15 rounds UP to 36.67; the last one gives the extra cents back.
    expect(bonoNextSessionCents(bono(14, { price_cents: 55000, sessions_total: 15 }))).toBe(3662)
  })

  it('adds up to the price exactly, session by session', () => {
    for (const [price, total] of [[40000, 12], [55000, 15], [44500, 12], [26400, 6], [100, 3], [200, 3]]) {
      let charged = 0
      for (let used = 0; used < total; used++) charged += bonoNextSessionCents({ price_cents: price, sessions_total: total, sessions_used: used })
      expect(charged).toBe(price)
    }
  })

  it('is the plain rate when the count is not known', () => {
    expect(bonoNextSessionCents({ price_cents: 40000, sessions_total: 12 })).toBe(3333)
  })

  it('reaches the visit charge, unless the bono was invoiced when it was sold', () => {
    expect(bonoVisitChargeCents(bono(11))).toBe(3337)
    expect(bonoVisitChargeCents({ ...bono(11), charged_at_purchase: true })).toBe(0)
  })

  it('values what is left at what those sessions will be charged', () => {
    expect(bonoRemainingValueCents(bono(0))).toBe(40000)
    expect(bonoRemainingValueCents(bono(11))).toBe(3337)
    expect(bonoRemainingValueCents(bono(12))).toBe(0)
    expect(bonoRemainingValueCents({ price_cents: 26400, sessions_total: 6, sessions_used: 3 })).toBe(13200)
  })
})

describe('What a visit is charged against a bono', () => {
  it('is the per-session rate for a bono sold without an invoice', () => {
    expect(bonoVisitChargeCents({ price_cents: 80000, sessions_total: 20 })).toBe(4000)
    expect(bonoVisitChargeCents({ price_cents: 80000, sessions_total: 20, charged_at_purchase: false })).toBe(4000)
  })

  // A Bono 20 invoiced at 800 when it was sold, sessions at 0 in PracticeHub.
  // Charging 40 here billed a session the bono's own invoice had paid for.
  it('is nothing for a bono whose price was invoiced when it was sold', () => {
    expect(bonoVisitChargeCents({ price_cents: 80000, sessions_total: 20, charged_at_purchase: true })).toBe(0)
  })

  it('leaves what a session is worth alone', () => {
    expect(bonoPerSessionCents({ price_cents: 80000, sessions_total: 20 })).toBe(4000)
  })
})

describe('Whether PracticeHub has already invoiced a bono in full', () => {
  it('is no for a clinic that charges every visit', () => {
    expect(practiceHubChargedAtPurchase({ visits: 10, visits_left: 4, free_visits: 0 })).toBe(false)
    expect(practiceHubChargedAtPurchase({ visits: 10, visits_left: 0, free_visits: 0 })).toBe(false)
    expect(practiceHubChargedAtPurchase({ visits: 10, visits_left: 4 })).toBe(false)
  })

  // Bono 20 NEW: free_visits 19, the 800 on the visit it was bought at.
  it('is yes once the charged visit is behind it', () => {
    expect(practiceHubChargedAtPurchase({ visits: 20, visits_left: 15, free_visits: 19 })).toBe(true)
    expect(practiceHubChargedAtPurchase({ visits: 20, visits_left: 19, free_visits: 19 })).toBe(true)
    expect(practiceHubChargedAtPurchase({ visits: 20, visits_left: 0, free_visits: 19 })).toBe(true)
  })

  // Nothing invoiced yet: charging per session here is what collects it.
  it('is no while a visit PracticeHub would charge is still to come', () => {
    expect(practiceHubChargedAtPurchase({ visits: 20, visits_left: 20, free_visits: 19 })).toBe(false)
    // Paid in two instalments on two visits; only the first has happened.
    expect(practiceHubChargedAtPurchase({ visits: 20, visits_left: 19, free_visits: 18 })).toBe(false)
    expect(practiceHubChargedAtPurchase({ visits: 20, visits_left: 18, free_visits: 18 })).toBe(true)
  })
})

describe("An invoice's total", () => {
  it('counts quantity', () => {
    // The app's copy summed price_cents alone, so two of something cost one.
    expect(lineItemsTotalCents([line('a', { price_cents: 1500, quantity: 2 }), line('b', { price_cents: 4400 })])).toBe(7400)
  })

  it('is zero with no lines', () => {
    expect(lineItemsTotalCents([])).toBe(0)
  })
})

describe('Whether the visit has happened yet', () => {
  const now = new Date('2026-10-03T10:00:00Z')

  it('is upcoming when it starts later and nobody has checked in', () => {
    expect(isVisitUpcoming({ starts_at: '2026-10-03T10:30:00Z', checked_in_at: null }, now)).toBe(true)
  })

  it('is not upcoming once the patient has checked in early', () => {
    expect(isVisitUpcoming({ starts_at: '2026-10-03T10:30:00Z', checked_in_at: '2026-10-03T09:50:00Z' }, now)).toBe(false)
  })

  it('is not upcoming once its time has passed', () => {
    expect(isVisitUpcoming({ starts_at: '2026-10-03T09:00:00Z', checked_in_at: null }, now)).toBe(false)
  })

  it('is not upcoming when there is no appointment to read', () => {
    expect(isVisitUpcoming(null, now)).toBe(false)
  })
})

describe('An invoice the visit carries when a bono then pays for it', () => {
  it('is deleted when it holds only the visit and nothing was collected', () => {
    expect(planInvoiceUnderBono([line('visit')], 0)).toEqual({ action: 'delete' })
  })

  it('is never deleted once money was taken against it -- payments cascade', () => {
    expect(planInvoiceUnderBono([line('visit', { price_cents: 5500 })], 1)).toEqual({ action: 'reprice', removeLineId: 'visit', totalCents: 0 })
  })

  it('keeps the extras and drops the covered visit line', () => {
    const plan = planInvoiceUnderBono(
      [line('visit', { price_cents: 5500 }), line('cream', { price_cents: 1200, quantity: 2, service_id: 'svc-cream' })],
      0,
    )
    expect(plan).toEqual({ action: 'reprice', removeLineId: 'visit', totalCents: 2400 })
  })

  it('reprices without removing anything when there is no visit line', () => {
    const plan = planInvoiceUnderBono([line('cream', { price_cents: 1200, service_id: 'svc-cream' })], 0)
    expect(plan).toEqual({ action: 'reprice', removeLineId: null, totalCents: 1200 })
  })
})

describe('Spending credit on a visit', () => {
  it('is refused past what is spendable', () => {
    expect(creditExceedsSpendable(5000, 4000)).toBe(true)
  })

  it('is allowed up to exactly what is spendable', () => {
    expect(creditExceedsSpendable(4000, 4000)).toBe(false)
  })

  it('never blocks a payment that spends no credit, whatever the figure reads', () => {
    expect(creditExceedsSpendable(0, -1200)).toBe(false)
  })
})

describe('The payment form a visit opens with', () => {
  it('opens on the default method when there is no credit', () => {
    expect(openingPaymentRows(10000, 0, 'card')).toEqual([{ method: 'card', cents: 10000 }])
  })

  it('opens on credit when it covers the visit', () => {
    expect(openingPaymentRows(10000, 10000, 'card')).toEqual([{ method: 'credit', cents: 10000 }])
  })

  it('never offers more credit than is due', () => {
    expect(openingPaymentRows(4400, 10000, 'card')).toEqual([{ method: 'credit', cents: 4400 }])
  })

  it('splits when credit covers part of it, the rest on the default method', () => {
    expect(openingPaymentRows(10000, 5000, 'card')).toEqual([
      { method: 'credit', cents: 5000 },
      { method: 'card', cents: 5000 },
    ])
  })

  it('leaves a fully paid visit alone', () => {
    expect(openingPaymentRows(0, 5000, 'cash')).toEqual([{ method: 'cash', cents: 0 }])
  })
})

describe('visitLineMissing', () => {
  const open = { invoiceStatus: 'unpaid', coveredByBono: false, chargedToThirdParty: false, visitPriceCents: 6500 }

  it('offers the visit on a receipt left with no lines, raised while the type cost 0 €', () => {
    expect(visitLineMissing({ ...open, lines: [] })).toBe(true)
  })

  it('offers it when the visit line is still at the 0 € it was raised with', () => {
    expect(visitLineMissing({ ...open, lines: [{ price_cents: 0, service_id: null }] })).toBe(true)
  })

  it('a service on the receipt is not the visit', () => {
    expect(visitLineMissing({ ...open, lines: [{ price_cents: 1500, service_id: 'svc' }] })).toBe(true)
  })

  it('does not offer it when the visit is already on at a price', () => {
    expect(visitLineMissing({ ...open, lines: [{ price_cents: 6500, service_id: null }] })).toBe(false)
  })

  it('does not offer it on a closed receipt, a bono visit or a type with no price', () => {
    expect(visitLineMissing({ ...open, invoiceStatus: 'paid', lines: [] })).toBe(false)
    expect(visitLineMissing({ ...open, invoiceStatus: 'void', lines: [] })).toBe(false)
    expect(visitLineMissing({ ...open, invoiceStatus: null, lines: [] })).toBe(false)
    expect(visitLineMissing({ ...open, coveredByBono: true, lines: [] })).toBe(false)
    // An insurer paying the whole visit leaves the patient's line at 0 € on purpose.
    expect(visitLineMissing({ ...open, chargedToThirdParty: true, lines: [{ price_cents: 0, service_id: null }] })).toBe(false)
    expect(visitLineMissing({ ...open, visitPriceCents: 0, lines: [] })).toBe(false)
  })
})

describe('A special price on the visit (seniors, students...)', () => {
  const visitLine = { service_id: null, package_purchase_id: null }
  const open = { invoiceStatus: 'unpaid', totalCents: 4500, paymentCount: 0, coveredByBono: false, chargedToThirdParty: false, line: visitLine }

  it('can be set on an open receipt nothing has been paid on', () => {
    expect(linePriceChangeable(open)).toBe(true)
  })

  it('is closed once any money is taken -- that payment has its factura', () => {
    // Part paid: still 'unpaid', but a factura exists for what came in.
    expect(linePriceChangeable({ ...open, paymentCount: 1 })).toBe(false)
    expect(linePriceChangeable({ ...open, invoiceStatus: 'paid', paymentCount: 1 })).toBe(false)
  })

  it('is closed on a paid or void receipt', () => {
    expect(linePriceChangeable({ ...open, invoiceStatus: 'paid' })).toBe(false)
    expect(linePriceChangeable({ ...open, invoiceStatus: 'void' })).toBe(false)
    expect(linePriceChangeable({ ...open, invoiceStatus: null })).toBe(false)
  })

  it('is open on a free visit\'s 0 € receipt, raised paid with nothing paid on it', () => {
    expect(linePriceChangeable({ ...open, invoiceStatus: 'paid', totalCents: 0 })).toBe(true)
  })

  it('is only the visit itself: not a service, not a bono session', () => {
    expect(linePriceChangeable({ ...open, line: { service_id: 'svc', package_purchase_id: null } })).toBe(false)
    expect(linePriceChangeable({ ...open, line: { service_id: null, package_purchase_id: 'bono' } })).toBe(false)
  })

  it('is not offered on a visit drawn from a bono or split with an insurer', () => {
    expect(linePriceChangeable({ ...open, coveredByBono: true })).toBe(false)
    expect(linePriceChangeable({ ...open, chargedToThirdParty: true })).toBe(false)
  })
})

describe('splitPaymentCents (dividir el pago in the quick checkout)', () => {
  it('charges one part in full', () => {
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: '' }])).toEqual({ rows: [{ method: 'cash', cents: 5000 }], restCents: 5000, error: null })
  })

  it('gives the last part the rest, whatever is typed in it', () => {
    const out = splitPaymentCents(5000, [
      { method: 'cash', amount: '20,00 €' },
      { method: 'card', amount: '99' },
    ])
    expect(out.rows).toEqual([
      { method: 'cash', cents: 2000 },
      { method: 'card', cents: 3000 },
    ])
    expect(out.error).toBeNull()
  })

  it('drops parts at 0, including a last part with nothing left', () => {
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: '20' }, { method: 'bizum', amount: '0' }, { method: 'card', amount: '' }]).rows).toEqual([
      { method: 'cash', cents: 2000 },
      { method: 'card', cents: 3000 },
    ])
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: '50' }, { method: 'card', amount: '' }]).rows).toEqual([{ method: 'cash', cents: 5000 }])
  })

  it('refuses parts that add up to more than is due, and amounts that are not one', () => {
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: '60' }, { method: 'card', amount: '' }]).error).toBe('over')
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: 'veinte' }, { method: 'card', amount: '' }]).error).toBe('amount')
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: '-5' }, { method: 'card', amount: '' }]).error).toBe('amount')
  })

  it('reads a point as decimals and thousands as Spain writes them', () => {
    expect(splitPaymentCents(200000, [{ method: 'cash', amount: '1.234,50' }, { method: 'card', amount: '' }]).rows[0]).toEqual({ method: 'cash', cents: 123450 })
    expect(splitPaymentCents(5000, [{ method: 'cash', amount: '12.5' }, { method: 'card', amount: '' }]).rows[0]).toEqual({ method: 'cash', cents: 1250 })
  })
})

// Charged on arrival in a clinic that marks «En consulta»: the visit stays
// open so the patient keeps their place in «Hoy en la clínica».
describe('chargeLeavesVisitOpen', () => {
  const arrived = { checked_in_at: '2026-12-16T09:30:00Z', flow_with_practitioner_at: null }
  it('keeps it open between arrival and the session, where the clinic marks the session', () => {
    expect(chargeLeavesVisitOpen(['arrived', 'withp'], arrived)).toBe(true)
  })
  it('closes it as before once they have been in, or where the clinic does not mark the session', () => {
    expect(chargeLeavesVisitOpen(['arrived', 'withp'], { ...arrived, flow_with_practitioner_at: '2026-12-16T09:50:00Z' })).toBe(false)
    expect(chargeLeavesVisitOpen(['arrived'], arrived)).toBe(false)
    expect(chargeLeavesVisitOpen([], arrived)).toBe(false)
  })
  it('closes it when nobody marked the arrival: charging is what says they came', () => {
    expect(chargeLeavesVisitOpen(['arrived', 'withp'], { checked_in_at: null, flow_with_practitioner_at: null })).toBe(false)
    expect(chargeLeavesVisitOpen(['arrived', 'withp'], null)).toBe(false)
  })
})

// A 100 € first visit booked online with 50 € down read as paid in full, and
// the other 50 € could not be charged (23 Dec 2026).
describe('What a booking deposit leaves to charge', () => {
  const deposit = { description: 'First visit (deposit)', price_cents: 5000, quantity: 1, service_id: null }
  const paid = { invoiceStatus: 'paid', coveredByBono: false, chargedToThirdParty: false, visitPriceCents: 10000, lines: [deposit] }

  it('is the price less the deposit, whether or not the deposit is paid', () => {
    expect(visitDepositRestCents(paid)).toBe(5000)
    expect(visitDepositRestCents({ ...paid, invoiceStatus: 'unpaid' })).toBe(5000)
  })

  it('is nothing once the rest is on the receipt', () => {
    expect(visitDepositRestCents({ ...paid, lines: [deposit, { ...deposit, description: 'First visit' }] })).toBe(0)
  })

  it('does not count a product on the receipt as the visit', () => {
    expect(visitDepositRestCents({ ...paid, lines: [deposit, { description: 'Pillow', price_cents: 3000, quantity: 1, service_id: 'svc' }] })).toBe(5000)
  })

  it('is nothing when the deposit was the whole price, or more', () => {
    expect(visitDepositRestCents({ ...paid, visitPriceCents: 5000 })).toBe(0)
    expect(visitDepositRestCents({ ...paid, visitPriceCents: 4000 })).toBe(0)
  })

  it('leaves alone a visit charged at a lower price that is not a deposit', () => {
    expect(visitDepositRestCents({ ...paid, lines: [{ ...deposit, description: 'First visit' }] })).toBe(0)
  })

  it('is nothing without a standing receipt, or when a bono or a third party pays', () => {
    expect(visitDepositRestCents({ ...paid, invoiceStatus: null })).toBe(0)
    expect(visitDepositRestCents({ ...paid, invoiceStatus: 'void' })).toBe(0)
    expect(visitDepositRestCents({ ...paid, coveredByBono: true })).toBe(0)
    expect(visitDepositRestCents({ ...paid, chargedToThirdParty: true })).toBe(0)
  })
})
