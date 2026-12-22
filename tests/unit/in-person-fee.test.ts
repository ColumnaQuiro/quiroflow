import { describe, expect, it } from 'vitest'
import { inPersonFeeParts, inPersonPlatformFeeCents } from '../../utils/inPersonFee'

describe('inPersonPlatformFeeCents', () => {
  it('is nothing without a fee row, or with one at zero (the default)', () => {
    expect(inPersonPlatformFeeCents(7500, null)).toBe(0)
    expect(inPersonPlatformFeeCents(7500, { in_person_bps: 0, in_person_fixed_cents: 0 })).toBe(0)
  })

  it('takes basis points of the charge, rounded to the cent', () => {
    // 0.5 % of 75.00 = 0.375 -> 0.38
    expect(inPersonPlatformFeeCents(7500, { in_person_bps: 50, in_person_fixed_cents: 0 })).toBe(38)
  })

  it('adds the fixed amount', () => {
    expect(inPersonPlatformFeeCents(7500, { in_person_bps: 50, in_person_fixed_cents: 10 })).toBe(48)
    expect(inPersonPlatformFeeCents(7500, { in_person_bps: 0, in_person_fixed_cents: 25 })).toBe(25)
  })

  it('never takes more than half the charge, whatever the row says', () => {
    expect(inPersonPlatformFeeCents(60, { in_person_bps: 0, in_person_fixed_cents: 500 })).toBe(30)
  })

  it('is nothing on a charge of nothing', () => {
    expect(inPersonPlatformFeeCents(0, { in_person_bps: 50, in_person_fixed_cents: 10 })).toBe(0)
  })
})

describe('inPersonFeeParts', () => {
  it('is null when there is no fee', () => {
    expect(inPersonFeeParts(null)).toBeNull()
    expect(inPersonFeeParts({ in_person_bps: 0, in_person_fixed_cents: 0 })).toBeNull()
  })

  it('gives the percent without trailing zeros, and the fixed part', () => {
    expect(inPersonFeeParts({ in_person_bps: 50, in_person_fixed_cents: 10 })).toEqual({ percent: '0.5', fixedCents: 10 })
    expect(inPersonFeeParts({ in_person_bps: 100, in_person_fixed_cents: 0 })).toEqual({ percent: '1', fixedCents: 0 })
  })
})
