import { describe, it, expect } from 'vitest'
import { BILLING_DISCOUNT_COUPON_NAME, billingDiscountCoupon, billingDiscountIdempotencyKey, subscriptionTakesDiscounts } from '../../utils/billingDiscount'

const row = { id: 'd1', percent_off: null, amount_off_cents: null, months: 1 }

describe('billingDiscountCoupon', () => {
  it('a percentage for the next invoice is a one-off percent coupon', () => {
    expect(billingDiscountCoupon({ ...row, percent_off: 10 }, 'eur')).toEqual({
      percent_off: 10,
      duration: 'once',
      max_redemptions: 1,
      name: BILLING_DISCOUNT_COUPON_NAME,
      metadata: { billing_discount_id: 'd1' },
    })
  })

  it('a fixed amount is cents in the subscription currency', () => {
    const coupon = billingDiscountCoupon({ ...row, amount_off_cents: 1490 }, 'eur')
    expect(coupon).toMatchObject({ amount_off: 1490, currency: 'eur', duration: 'once' })
    expect(coupon).not.toHaveProperty('percent_off')
  })

  it('reads a percentage that comes back from Postgres numeric as a string', () => {
    expect(billingDiscountCoupon({ ...row, percent_off: '12.50' as unknown as number }, 'eur').percent_off).toBe(12.5)
  })

  it('more than one month repeats for that many months', () => {
    expect(billingDiscountCoupon({ ...row, percent_off: 50, months: 3 }, 'eur')).toMatchObject({ duration: 'repeating', duration_in_months: 3 })
  })

  it('names the coupon within the 40 characters Stripe allows', () => {
    expect(BILLING_DISCOUNT_COUPON_NAME.length).toBeLessThanOrEqual(40)
  })
})

describe('billingDiscountIdempotencyKey', () => {
  it('is fixed by the row, so the panel and the webhook share it', () => {
    expect(billingDiscountIdempotencyKey('d1')).toBe('billing-discount-d1')
  })
})

describe('subscriptionTakesDiscounts', () => {
  it('takes them while the subscription will still invoice', () => {
    for (const s of ['trialing', 'active', 'past_due']) expect(subscriptionTakesDiscounts(s)).toBe(true)
  })
  it('leaves them pending on one that will not', () => {
    for (const s of ['canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused']) expect(subscriptionTakesDiscounts(s)).toBe(false)
  })
})
