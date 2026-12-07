// A discount QuiroFlow gives a clinic by hand (billing_discounts, from the
// admin panel), as the Stripe coupon that carries it. The attaching is in
// server/utils/billingDiscounts.ts; quiroflow-admin mirrors these rules in its
// own server/utils/billingDiscounts.ts, and the two must agree, because the
// panel and the webhook can each be the one to attach a row.

/** The part of a billing_discounts row that decides its coupon. */
export interface BillingDiscountTerms {
  id: string
  percent_off: number | null
  amount_off_cents: number | null
  months: number
}

/** Shown on the clinic's invoice and factura beside the amount; Stripe allows 40 characters. */
export const BILLING_DISCOUNT_COUPON_NAME = 'Descuento'

/**
 * The coupon for a row. One redemption, because it is for one clinic's one
 * subscription. `once` for a single month, which Stripe spends on the next
 * invoice and then drops from the subscription; `repeating` for more, which
 * runs that many months from the invoice it first lands on (an annual payer's
 * next invoice is the only one inside the window, so it gets it once).
 */
export function billingDiscountCoupon(row: BillingDiscountTerms, currency: string) {
  const amount = row.percent_off != null ? { percent_off: Number(row.percent_off) } : { amount_off: row.amount_off_cents as number, currency }
  const duration = row.months > 1 ? { duration: 'repeating' as const, duration_in_months: row.months } : { duration: 'once' as const }
  return {
    ...amount,
    ...duration,
    max_redemptions: 1,
    name: BILLING_DISCOUNT_COUPON_NAME,
    metadata: { billing_discount_id: row.id },
  }
}

/** Same key on both sides, so the panel and the webhook get the same coupon back. */
export function billingDiscountIdempotencyKey(id: string): string {
  return `billing-discount-${id}`
}

/**
 * Whether a Stripe subscription in this status will still make an invoice a
 * discount can land on. Canceled, unpaid and incomplete ones will not (or not
 * one anybody means to pay), so a discount stays pending for the next one.
 */
export function subscriptionTakesDiscounts(stripeStatus: string): boolean {
  return stripeStatus === 'trialing' || stripeStatus === 'active' || stripeStatus === 'past_due'
}
