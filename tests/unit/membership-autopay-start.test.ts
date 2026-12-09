import { describe, it, expect } from 'vitest'
import { addMembershipInterval, membershipAutopayStartDate } from '../../utils/membershipAutopayStart'

// A membership's first period is usually paid at the desk when it is
// activated. Card autopay used to charge the moment it was set up, so that
// period was paid twice. It now starts at the first period nothing paid for.
const monthly = { startedOn: '2026-12-09', interval: 'month' as const, intervalCount: 1, priceCents: 6000, today: '2026-12-09' }

describe('membershipAutopayStartDate', () => {
  it('starts a month after the start when the first month was paid at the desk', () => {
    expect(membershipAutopayStartDate({ ...monthly, paidCents: 6000 })).toBe('2027-01-09')
  })

  it('charges now when nothing was paid', () => {
    expect(membershipAutopayStartDate({ ...monthly, paidCents: 0 })).toBeNull()
  })

  it('does not count a partial payment as a paid period', () => {
    expect(membershipAutopayStartDate({ ...monthly, paidCents: 5999 })).toBeNull()
  })

  it('skips every whole period already paid', () => {
    expect(membershipAutopayStartDate({ ...monthly, paidCents: 18000 })).toBe('2027-03-09')
  })

  it('charges now when the paid periods have already run out', () => {
    expect(membershipAutopayStartDate({ ...monthly, startedOn: '2026-10-01', paidCents: 6000 })).toBeNull()
  })

  it('follows the plan period: every 3 months', () => {
    expect(membershipAutopayStartDate({ ...monthly, intervalCount: 3, paidCents: 6000 })).toBe('2027-03-09')
  })
})

describe('addMembershipInterval', () => {
  it('ends on the last day of a shorter month instead of spilling over', () => {
    expect(addMembershipInterval('2027-01-31', 'month', 1)).toBe('2027-02-28')
    expect(addMembershipInterval('2028-01-31', 'month', 1)).toBe('2028-02-29')
  })

  it('crosses the year', () => {
    expect(addMembershipInterval('2026-12-15', 'month', 1)).toBe('2027-01-15')
    expect(addMembershipInterval('2026-12-15', 'year', 1)).toBe('2027-12-15')
  })

  it('adds weeks and days', () => {
    expect(addMembershipInterval('2026-12-28', 'week', 1)).toBe('2027-01-04')
    expect(addMembershipInterval('2026-12-31', 'day', 1)).toBe('2027-01-01')
  })
})
