import { describe, expect, it } from 'vitest'
import { numberVisits, tallyVisits, visitTypeRows, wasFree, type TypedVisit } from '../../utils/visitTypeCounts'

const visit = (stage: string | null, over: Partial<TypedVisit> = {}): TypedVisit => ({ status: 'completed', appointment_types: { stage }, invoices: [{ status: 'paid', total_cents: 5000 }], package_sessions: [], ...over })
const zero = { invoices: [{ status: 'paid', total_cents: 0 }] }

describe('wasFree', () => {
  it('is a visit charged at nothing', () => {
    expect(wasFree(visit('adjustment', zero))).toBe(true)
    expect(wasFree(visit('adjustment', { invoices: [{ status: 'void', total_cents: 5000 }, { status: 'paid', total_cents: 0 }] }))).toBe(true)
  })
  it('is not one still to be charged, one on a bono, or one whose charge was voided', () => {
    expect(wasFree(visit('adjustment', { invoices: [] }))).toBe(false)
    expect(wasFree(visit('adjustment', { ...zero, package_sessions: [{ id: 's' }] }))).toBe(false)
    expect(wasFree(visit('adjustment', { invoices: [{ status: 'void', total_cents: 0 }] }))).toBe(false)
  })
})

describe('tallyVisits', () => {
  it('counts each visit done once, and the rows add up to the total', () => {
    const tally = tallyVisits([
      visit('first_visit'),
      visit('first_visit_offer'),
      visit('first_visit', { status: 'no_show' }),
      visit('adjustment', { status: 'no_show' }),
      visit('report'),
      visit('adjustment'),
      visit('adjustment', zero),
      visit('report', zero),
      visit(null),
    ])
    expect(tally).toMatchObject({ total: 7, firstMissed: 1, done: { first: 2, report: 2, revision: 0, adjustment: 1, free: 1, other: 1 } })
    const rows = visitTypeRows(tally, (en) => en)
    expect(rows.map((r) => r.key)).toEqual(['first', 'report', 'revision', 'adjustment', 'free', 'other'])
    expect(rows.reduce((sum, r) => sum + r.n, 0)).toBe(tally.total)
  })
})

describe('numberVisits', () => {
  const at = (id: string, day: string, status: string, name: string, stage: string | null) => ({ id, starts_at: `2026-0${day}T10:00:00Z`, status, appointment_types: { name, stage } })
  it('numbers the visits done of each kind, oldest first, and skips the ones that did not happen', () => {
    const { numbers, groups } = numberVisits([
      at('d', '4-01', 'completed', 'Ajuste familiar', 'adjustment'),
      at('c', '3-01', 'no_show', 'Ajuste', 'adjustment'),
      at('b', '2-01', 'completed', 'Ajuste', 'adjustment'),
      at('a', '1-01', 'completed', 'Informe', 'report'),
      at('m', '1-02', 'completed', 'Masaje', null),
      at('y', '1-03', 'completed', 'Yoga', null),
      at('z', '9-01', 'booked', 'Ajuste', 'adjustment'),
    ])
    expect(numbers).toEqual({ a: 1, b: 1, d: 2, m: 1, y: 1 })
    expect(groups.map((g) => [g.key, g.name, g.n])).toEqual([['adjustment', 'Ajuste', 2], ['report', 'Informe', 1], ['other', 'Masaje', 1], ['other', 'Yoga', 1]])
  })
})
