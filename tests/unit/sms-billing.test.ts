import { describe, expect, it } from 'vitest'
import { SMS_MONTHLY_FEE_CENTS, SMS_PRICE_CENTS, smsBilledOn, smsOnNextInvoice, smsSentCents } from '../../utils/smsBilling'

// What a US clinic pays for its SMS number: $12 a month and 3 cents a text.
// The Subscription page and the monthly charge both read these.

describe('What texts cost', () => {
  it('charges 3 cents each, on top of $12 a month', () => {
    expect(SMS_MONTHLY_FEE_CENTS).toBe(1200)
    expect(SMS_PRICE_CENTS).toBe(3)
    expect(smsSentCents(0)).toBe(0)
    expect(smsSentCents(320)).toBe(960)
  })
})

describe('When the texts of a month are charged', () => {
  it('goes on the first renewal after the month is over', () => {
    expect(smsBilledOn('2027-01-01', '2027-02-02T00:00:00.000Z', true)).toBe('2027-02-02T00:00:00.000Z')
    expect(smsOnNextInvoice('2027-01-01', '2027-02-02T00:00:00.000Z', true)).toBe(true)
  })

  it('skips a renewal inside the month, whose texts are still being sent', () => {
    expect(smsBilledOn('2027-01-01', '2027-01-20T10:00:00.000Z', true)).toBe('2027-02-20T10:00:00.000Z')
    expect(smsOnNextInvoice('2027-01-01', '2027-01-20T10:00:00.000Z', true)).toBe(false)
  })

  it('does not count on a renewal on the 1st, which can come before the charge is put on it', () => {
    expect(smsBilledOn('2027-01-01', '2027-02-01T03:00:00.000Z', true)).toBe('2027-03-01T03:00:00.000Z')
  })

  it('crosses the year', () => {
    expect(smsBilledOn('2026-12-01', '2027-01-15T00:00:00.000Z', true)).toBe('2027-01-15T00:00:00.000Z')
  })

  it('bills an annual plan, or one that ends, on the 1st', () => {
    expect(smsBilledOn('2027-01-01', '2027-09-10T00:00:00.000Z', false)).toBe('2027-02-01')
    expect(smsOnNextInvoice('2027-01-01', '2027-09-10T00:00:00.000Z', false)).toBe(false)
  })
})
