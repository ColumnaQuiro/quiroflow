import { describe, expect, it } from 'vitest'
import { splitSessions, type SessionPlan } from '../../utils/sessionBrackets'
import { computePay, EMPTY_PAY_PLAN, payFactsByMember, withholding } from '../../utils/payPlan'
import { plansInMonth } from '../../composables/usePayMonth'

// 50 % of the clinic's patients, 60 % above 4.000 EUR of them; 60 % of their
// own; 75 % of whatever passes 5.200 EUR in all.
const PLAN: SessionPlan = {
  sessions_pct: 50,
  session_brackets: [{ scope: 'centro', from_cents: 400000, pct: 60 }, { scope: 'all', from_cents: 520000, pct: 75 }],
  own_pct: 60,
  own_brackets: [],
}
const centro = (euros: number) => ({ cents: euros * 100, own: false })
const own = (euros: number) => ({ cents: euros * 100, own: true })

describe('splitSessions', () => {
  it('pays 4.000 of the clinic and then 2.000 of their own as 3.320', () => {
    const r = splitSessions(PLAN, [centro(4000), own(2000)])
    expect(r.commissionCents).toBe(332000)
    expect(r.buckets.map((b) => [b.key, b.activityCents, b.commissionCents])).toEqual([['centro:0', 400000, 200000], ['own:0', 120000, 72000], ['all:0', 80000, 60000]])
  })

  it('pays only the euros above each amount at its %, splitting one visit', () => {
    const r = splitSessions(PLAN, [centro(4400), own(790), { cents: 4000, own: false }])
    // 5.190 done: 10 EUR more at 60 %, the other 30 at 75 %.
    expect(r.lines[2]).toEqual({ commissionCents: 600 + 2250, parts: [{ cents: 1000, pct: 60 }, { cents: 3000, pct: 75 }] })
  })

  it('adds up to the cent whatever the visits', () => {
    const lines = Array.from({ length: 137 }, (_, i) => ({ cents: 3333 + (i % 7), own: i % 5 === 0 }))
    const r = splitSessions({ ...PLAN, sessions_pct: 33.33, own_pct: 47.5 }, lines)
    expect(r.lines.reduce((s, l) => s + l.commissionCents, 0)).toBe(r.commissionCents)
    expect(r.activityCents).toBe(lines.reduce((s, l) => s + l.cents, 0))
  })

  it('pays their own like the rest when the plan does not tell them apart', () => {
    expect(splitSessions({ sessions_pct: 40, session_brackets: [], own_pct: null, own_brackets: [] }, [centro(100), own(100)]).buckets).toMatchObject([{ key: 'centro:0', activityCents: 20000, commissionCents: 8000 }])
  })

  it('tells their own apart even at 0 %', () => {
    expect(splitSessions({ sessions_pct: 40, session_brackets: [], own_pct: 0, own_brackets: [] }, [own(100)]).commissionCents).toBe(0)
  })

  it('takes a refund off at the % reached', () => {
    expect(splitSessions(PLAN, [centro(100), centro(-40)]).commissionCents).toBe(3000)
  })
})

describe('pay with brackets', () => {
  it('works the month out in date order, with the withholding', () => {
    const facts = payFactsByMember({
      payments: [],
      visits: [
        { id: 'b', at: '2027-01-20', practitionerId: 'n', patientId: 'p2', valueCents: 100000, own: false },
        { id: 'a', at: '2027-01-04', practitionerId: 'n', patientId: 'p1', valueCents: 440000, own: false },
      ],
      seenBefore: new Set(),
      sales: [],
    }).get('n')!
    expect(facts.sessions!.map((s) => s.id)).toEqual(['a', 'b'])
    const plan = { ...EMPTY_PAY_PLAN, ...PLAN, irpf_pct: 7 }
    // 4.000 at 50, 1.200 at 60, 200 at 75.
    const pay = computePay(plan, facts)
    expect(pay.totalCents).toBe(200000 + 72000 + 15000)
    expect(withholding(plan, 287000)).toEqual({ irpfPct: 7, irpfCents: 20090, payableCents: 266910 })
  })

  it('keeps a flat % as it always was, with or without the visits', () => {
    const base = { paymentsCents: 0, visits: 2, sessionValueCents: 8325, newPatients: 0, salesCents: 0 }
    const plan = { ...EMPTY_PAY_PLAN, sessions_pct: 35 }
    expect(computePay(plan, base).totalCents).toBe(2914)
    expect(computePay(plan, { ...base, sessions: [{ cents: 4000, own: false }, { cents: 4325, own: true }] }).totalCents).toBe(2914)
  })
})

describe('plansInMonth', () => {
  it('uses the plan each month had', () => {
    const now = [{ ...EMPTY_PAY_PLAN, team_member_id: 'n', sessions_pct: 60 }]
    const history = [
      { team_member_id: 'n', until_month: '2027-03-01', plan: { sessions_pct: 50 } },
      { team_member_id: 'n', until_month: '2027-01-01', plan: { sessions_pct: 40 } },
    ]
    const pctIn = (m: string) => plansInMonth(now, history, m).get('n')!.sessions_pct
    expect(['2026-12', '2027-01', '2027-02', '2027-03'].map(pctIn)).toEqual([40, 50, 50, 60])
  })
})
