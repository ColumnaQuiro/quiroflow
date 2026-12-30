import { describe, expect, it } from 'vitest'
import { buildCollabMonth, buildReserve, invoicesTheClinic, lineConcept, monthResult, partsLabel, type CollabMonthInput, type MonthPayment, type MonthVisit } from '../../utils/collabMonth'
import { EMPTY_PAY_PLAN, type PayPlan } from '../../utils/payPlan'

const es = (_en: string, s: string) => s
const euros = (c: number) => `${c / 100} €`
const NORA: PayPlan = {
  ...EMPTY_PAY_PLAN,
  sessions_pct: 50,
  session_brackets: [{ scope: 'centro', from_cents: 400000, pct: 60 }, { scope: 'all', from_cents: 520000, pct: 75 }],
  own_pct: 60,
  irpf_pct: 7,
}
const visit = (over: Partial<MonthVisit> & { id: string }): MonthVisit => ({ at: '2027-01-10T10:00:00.000Z', practitionerId: 'nora', patientId: `p-${over.id}`, typeName: 'Ajuste', valueCents: 4000, own: false, bonoName: null, ...over })
const pay = (over: Partial<MonthPayment> & { id: string }): MonthPayment => ({ at: '2027-01-10T10:30:00.000Z', cents: 4000, method: 'bizum', practitionerId: 'nora', patientId: 'x', appointmentId: null, typeName: null, bonoName: null, onAccount: false, own: false, needsReceipt: true, hasReceipt: false, ...over })
const input = (over: Partial<CollabMonthInput>): CollabMonthInput => ({
  month: '2027-01', from: '2026-12-31T23:00:00.000Z', to: '2027-01-31T23:00:00.000Z', dayOf: (iso) => iso.slice(0, 10),
  visits: [], payments: [], seenBefore: new Set(), sales: [], plans: new Map([['nora', NORA]]), employees: new Set(), members: ['nora'],
  purchases: [], sessionUses: [], previousReserve: null, provisionPct: 25, ...over,
})

describe('buildCollabMonth', () => {
  it('works out the month of the design: 5.400 of activity, 2.870 of commission, 2.669,10 to pay', () => {
    const m = buildCollabMonth(input({ visits: [
      visit({ id: 'a', at: '2027-01-04T09:00:00.000Z', valueCents: 440000 }),
      visit({ id: 'b', at: '2027-01-20T09:00:00.000Z', valueCents: 100000, own: true }),
    ] }))
    const nora = m.people[0]!
    expect(nora).toMatchObject({ activityCents: 540000, commissionCents: 287000, irpfCents: 20090, payableCents: 266910, clinicCents: 253000 })
    expect(m.lines.reduce((s, l) => s + l.commissionCents, 0)).toBe(287000)
    expect(partsLabel(m.lines[1]!.parts, es, euros)).toBe('800 € al 60 % y 200 € al 75 %')
    expect(invoicesTheClinic(nora)).toBe(true)
  })

  it('selling a bono pays no commission; it joins the visit paid with it', () => {
    const m = buildCollabMonth(input({
      visits: [visit({ id: 'v', patientId: 'laura', typeName: 'Primera visita', valueCents: 5000 })],
      payments: [
        pay({ id: 'p1', patientId: 'laura', appointmentId: 'v', cents: 5000 }),
        pay({ id: 'p2', patientId: 'laura', bonoName: 'Bono A', cents: 15000 }),
      ],
    }))
    expect(m.lines).toHaveLength(1)
    expect(m.lines[0]).toMatchObject({ collectedCents: 20000, activityCents: 5000, reserveCents: 15000, commissionCents: 2500, clinicCents: 2500 })
    expect(m.lines[0]!.missing).toHaveLength(2)
    expect(lineConcept(m.lines[0]!, es)).toBe('Primera visita y Bono A')
  })

  it('counts a bono session as activity with nothing collected', () => {
    const m = buildCollabMonth(input({ visits: [visit({ id: 'v', bonoName: 'Bono A', valueCents: 3750 })] }))
    expect(m.lines[0]).toMatchObject({ collectedCents: 0, activityCents: 3750, commissionCents: 1875 })
    expect(m.people[0]!.bonoVisits).toEqual({ count: 1, cents: 3750 })
    expect(lineConcept(m.lines[0]!, es)).toBe('Sesión de Bono A')
  })

  it('does not draft an invoice for somebody on the payroll', () => {
    const m = buildCollabMonth(input({ visits: [visit({ id: 'v' })], employees: new Set(['nora']) }))
    expect(invoicesTheClinic(m.people[0]!)).toBe(false)
  })
})

describe('buildReserve', () => {
  const base = { from: '2026-12-31T23:00:00.000Z', to: '2027-01-31T23:00:00.000Z', previousReserve: null }
  const bono = { name: 'Bono A', priceCents: 15000, sessionsTotal: 4, closed: false, paidCents: 15000, payments: [] }

  it('opens, moves and closes, seen from a later month', () => {
    const r = buildReserve({
      ...base,
      purchases: [
        { ...bono, id: '1', patientId: 'a', purchasedAt: '2026-12-01T10:00:00.000Z', sessionsUsed: 3 },
        { ...bono, id: '2', patientId: 'b', purchasedAt: '2027-01-10T10:00:00.000Z', sessionsUsed: 1 },
      ],
      sessionUses: [
        { purchaseId: '1', usedAt: '2027-01-05T10:00:00.000Z', cents: 3750 },
        { purchaseId: '1', usedAt: '2027-02-05T10:00:00.000Z', cents: 3750 },
        { purchaseId: '2', usedAt: '2027-01-12T10:00:00.000Z', cents: 3750 },
      ],
    })
    expect(r).toMatchObject({ startCents: 11250, startSessions: 3, soldCents: 15000, doneCents: 7500, doneSessions: 2, offCents: 0, endCents: 18750, endSessions: 5, endPatients: 2 })
  })

  it('counts only what has been paid', () => {
    const at = '2027-01-10T10:00:00.000Z'
    const one = (over: object, sessionUses: { purchaseId: string; usedAt: string; cents: number }[] = []) =>
      buildReserve({ ...base, purchases: [{ ...bono, id: '1', patientId: 'a', purchasedAt: at, sessionsUsed: 0, ...over }], sessionUses })
    const use = { purchaseId: '1', usedAt: '2027-01-12T10:00:00.000Z', cents: 3750 }
    expect(one({ paidCents: 0 })).toMatchObject({ soldCents: 0, endCents: 0, endSessions: 4, offCents: 0 })
    // 50 of 150 paid and one session of 37,50 done.
    expect(one({ paidCents: 5000, payments: [{ at, cents: 5000 }], sessionsUsed: 1 }, [use])).toMatchObject({ soldCents: 5000, doneCents: 3750, endCents: 1250, offCents: 0 })
    // Two sessions done on the same 50: nothing left of it, and never below zero.
    expect(one({ paidCents: 5000, payments: [{ at, cents: 5000 }], sessionsUsed: 2 }, [use, use])).toMatchObject({ doneCents: 5000, endCents: 0, offCents: 0 })
  })

  it('takes a later payment in the month it came, and what it paid for already done with it', () => {
    const p = { ...bono, id: '1', patientId: 'a', purchasedAt: '2026-12-01T10:00:00.000Z', sessionsUsed: 1, paidCents: 15000, payments: [{ at: '2027-01-15T10:00:00.000Z', cents: 10000 }, { at: '2027-02-15T10:00:00.000Z', cents: 5000 }] }
    expect(buildReserve({ ...base, purchases: [p], sessionUses: [] })).toMatchObject({ startCents: 0, soldCents: 10000, doneCents: 3750, doneSessions: 0, endCents: 6250, offCents: 0 })
  })

  it('says what a closed bono took with it', () => {
    const r = buildReserve({ ...base, previousReserve: { cents: 11250, sessions: 3 }, purchases: [{ ...bono, id: '1', patientId: 'a', purchasedAt: '2026-12-01T10:00:00.000Z', sessionsUsed: 1, closed: true }], sessionUses: [] })
    expect(r).toMatchObject({ startCents: 11250, endCents: 0, offCents: -11250 })
  })
})

describe('monthResult', () => {
  const m = buildCollabMonth(input({ visits: [visit({ id: 'a', valueCents: 440000 }), visit({ id: 'b', at: '2027-01-20T09:00:00.000Z', valueCents: 100000, own: true })] }))
  it('takes costs and the provision off, then says what to set aside', () => {
    expect(monthResult(m, 53000)).toMatchObject({ beforeCostsCents: 253000, profitCents: 200000, provisionCents: 50000, withdrawableCents: 150000, setAsideCents: 50000 + 20090 })
  })
  it('provisions nothing on a loss', () => {
    expect(monthResult(m, 300000)).toMatchObject({ profitCents: -47000, provisionCents: 0, withdrawableCents: -47000 })
  })
})
