import { describe, it, expect } from 'vitest'
import { superbillLines, parseDiagnosisCodes, isIcd10Code, isCptCode, isNpi, defaultDiagnosisCodes, type SuperbillVisitInput } from '../../utils/superbill'
import { issuesFacturas } from '../../utils/facturaRegion'

// Invented visits at an invented clinic: a $75 adjustment, a $175 exam.
function visit(over: Partial<SuperbillVisitInput> = {}): SuperbillVisitInput {
  return {
    appointmentId: over.appointmentId ?? 'a1',
    startsAt: '2027-01-05T16:30:00Z',
    serviceName: 'Adjustment',
    cptCode: '98941',
    cptUnits: 1,
    typePriceCents: 7500,
    practitionerId: 'p1',
    practitionerName: 'Dr. Ana Example',
    receipts: [{ totalCents: 7500, paidCents: 7500, listPriceCents: null, planName: null }],
    session: null,
    ...over,
  }
}

describe('superbillLines', () => {
  it('a visit paid at the list price: charge, no discount, paid in full', () => {
    const { lines, totals } = superbillLines([visit()])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ cptCode: '98941', units: 1, chargeCents: 7500, discountCents: 0, paidCents: 7500 })
    expect(totals).toEqual({ chargeCents: 7500, discountCents: 0, paidCents: 7500, balanceCents: 0 })
  })

  it('a visit drawn on a care plan: list price charged, the plan rate paid, the rest a discount named after the plan', () => {
    const { lines, totals, planNames } = superbillLines([visit({ receipts: [{ totalCents: 4200, paidCents: 4200, listPriceCents: null, planName: '10 Foundation' }] })])
    expect(lines[0]).toMatchObject({ chargeCents: 7500, discountCents: 3300, paidCents: 4200, planName: '10 Foundation' })
    expect(totals.balanceCents).toBe(0)
    expect(planNames).toEqual(['10 Foundation'])
  })

  it('a price the desk changed is charged at the receipt’s own list price, not today’s type price', () => {
    const { lines } = superbillLines([visit({ typePriceCents: 8000, receipts: [{ totalCents: 6000, paidCents: 6000, listPriceCents: 7500, planName: null }] })])
    expect(lines[0]).toMatchObject({ chargeCents: 7500, discountCents: 1500 })
  })

  it('never charges less than was billed', () => {
    const { lines } = superbillLines([visit({ typePriceCents: 5000, receipts: [{ totalCents: 7500, paidCents: 7500, listPriceCents: null, planName: null }] })])
    expect(lines[0]).toMatchObject({ chargeCents: 7500, discountCents: 0 })
  })

  it('an unpaid visit leaves a balance', () => {
    const { totals } = superbillLines([visit({ receipts: [{ totalCents: 7500, paidCents: 2500, listPriceCents: null, planName: null }] })])
    expect(totals).toMatchObject({ paidCents: 2500, balanceCents: 5000 })
  })

  it('an imported plan session with no receipt counts as paid by the plan', () => {
    const { lines } = superbillLines([visit({ receipts: [], session: { amountCents: 5000, planName: '20 Package' } })])
    expect(lines[0]).toMatchObject({ chargeCents: 7500, discountCents: 2500, paidCents: 5000, planName: '20 Package' })
  })

  it('leaves off, and counts, a visit with no CPT code and one nothing was charged for', () => {
    const result = superbillLines([
      visit({ appointmentId: 'free', cptCode: null, serviceName: 'Consultation' }),
      visit({ appointmentId: 'imported', receipts: [], session: null }),
      visit({ appointmentId: 'billable' }),
    ])
    expect(result.lines.map((l) => l.appointmentId)).toEqual(['billable'])
    expect(result.withoutCode).toBe(1)
    expect(result.withoutCharge).toBe(1)
  })

  it('lists visits in date order whatever order they come in', () => {
    const { lines } = superbillLines([visit({ appointmentId: 'late', startsAt: '2027-01-20T16:00:00Z' }), visit({ appointmentId: 'early', startsAt: '2027-01-03T16:00:00Z' })])
    expect(lines.map((l) => l.appointmentId)).toEqual(['early', 'late'])
  })
})

describe('diagnosis codes', () => {
  it('reads codes typed loosely', () => {
    expect(parseDiagnosisCodes('m99.01, M99.02 m9904;M99.01')).toEqual(['M99.01', 'M99.02', 'M99.04'])
  })
  it('knows an ICD-10 code from something else', () => {
    expect(isIcd10Code('M99.01')).toBe(true)
    expect(isIcd10Code('S13.4XXA')).toBe(true)
    expect(isIcd10Code('M54')).toBe(true)
    expect(isIcd10Code('98941')).toBe(false)
    expect(isIcd10Code('U07.1')).toBe(false)
  })
  it('starts from the patient’s own, else the account’s for a child or an adult', () => {
    const account = { adult: ['M99.01', 'M99.02', 'M99.04'], child: ['M99.01'] }
    expect(defaultDiagnosisCodes(['M54.2'], '1990-01-01', '2027-01-31', account)).toEqual(['M54.2'])
    expect(defaultDiagnosisCodes([], '2015-06-01', '2027-01-31', account)).toEqual(['M99.01'])
    expect(defaultDiagnosisCodes([], '2009-01-31', '2027-01-31', account)).toEqual(['M99.01', 'M99.02', 'M99.04'])
    expect(defaultDiagnosisCodes([], '2009-02-01', '2027-01-31', account)).toEqual(['M99.01'])
    expect(defaultDiagnosisCodes(null, null, '2027-01-31', account)).toEqual(['M99.01', 'M99.02', 'M99.04'])
  })
})

describe('codes and identifiers', () => {
  it('a CPT code is five characters', () => {
    expect(isCptCode('98941')).toBe(true)
    expect(isCptCode('G0283')).toBe(true)
    expect(isCptCode('9894')).toBe(false)
  })
  it('an NPI is ten digits', () => {
    expect(isNpi('1234567893')).toBe(true)
    expect(isNpi('123456789')).toBe(false)
  })
})

describe('issuesFacturas', () => {
  it('only outside the United States', () => {
    expect(issuesFacturas('eu')).toBe(true)
    expect(issuesFacturas(null)).toBe(true)
    expect(issuesFacturas('us')).toBe(false)
  })
})
