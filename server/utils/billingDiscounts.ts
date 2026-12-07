import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { billingDiscountCoupon, billingDiscountIdempotencyKey, subscriptionTakesDiscounts } from '~/utils/billingDiscount'

// Puts a clinic's pending hand-given discounts (billing_discounts, written by
// the admin panel) on its platform subscription, where Stripe takes them off
// the next invoice that subscription makes. Called by the platform billing
// webhook on every subscription event, which covers the case the panel cannot:
// a clinic given a discount while still on its trial with no card, so with no
// subscription to put it on yet. Once Checkout creates one, its
// customer.subscription.created event lands here, and the discount is on the
// subscription before the trial's end produces the first invoice with
// something to pay.
//
// A subscription, not an invoice: Stripe applies a subscription's discounts to
// the next invoice it generates, so this needs no draft-invoice window, and
// updating `discounts` neither prorates nor invoices on its own.
//
// quiroflow-admin attaches a row itself when the clinic already has a
// subscription, with the same claim and the same coupon idempotency key, so
// whichever of the two reaches a row first attaches it and the other skips it.

type Db = SupabaseClient<Database>

export async function attachPendingBillingDiscounts(stripe: Stripe, db: Db, accountId: string, subscription: Stripe.Subscription): Promise<{ applied: number }> {
  if (!subscriptionTakesDiscounts(subscription.status)) return { applied: 0 }

  const { data: rows, error } = await db.from('billing_discounts').select('*').eq('account_id', accountId).eq('status', 'pending').order('created_at')
  if (error) throw error
  if (!rows?.length) return { applied: 0 }

  // Fresh, not the event's copy: an event can be minutes old, and `discounts`
  // passed to an update REPLACES the set, so anything added since would go.
  let discounts = (await stripe.subscriptions.retrieve(subscription.id)).discounts
  let applied = 0
  for (const row of rows) {
    const couponId =
      row.stripe_coupon_id ?? (await stripe.coupons.create(billingDiscountCoupon(row, subscription.currency), { idempotencyKey: billingDiscountIdempotencyKey(row.id) })).id

    // Claimed before Stripe is touched, conditionally on still being pending,
    // so two deliveries (or the panel and this) cannot both attach it.
    const { data: claimed, error: claimError } = await db
      .from('billing_discounts')
      .update({ status: 'applied', stripe_coupon_id: couponId, stripe_subscription_id: subscription.id, applied_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
    if (claimError) throw claimError
    if (!claimed?.length) continue

    try {
      const keep = discounts.map((d) => ({ discount: typeof d === 'string' ? d : d.id }))
      const updated = await stripe.subscriptions.update(subscription.id, { discounts: [...keep, { coupon: couponId }] })
      discounts = updated.discounts
    } catch (err) {
      await db.from('billing_discounts').update({ status: 'pending', stripe_subscription_id: null, applied_at: null }).eq('id', row.id)
      throw err
    }
    applied++
  }
  return { applied }
}
