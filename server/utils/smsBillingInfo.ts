import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import type { Database } from '~/types/database.types'
import type { BillingInfoSms } from '~/types/billingInfo'
import { clinicDateOf } from '~/utils/clinicClock'
import { receptionistOverageGoesOnPlanInvoice } from '~/utils/receptionistAllowance'
import { SMS_MONTHLY_FEE_CENTS, smsBilledOn, smsOnNextInvoice, smsSentCents } from '~/utils/smsBilling'

/**
 * What the clinic's texts add to its bill, for the Subscription page: this
 * month's count, when it is charged, and what the next invoice carries. Null
 * for a clinic with no number. Never throws: the page has a plan to show
 * whether or not the texts could be counted.
 *
 * `upcomingItemIds` are the invoice items on Stripe's preview of the next
 * invoice. From the 1st until that invoice, last month's texts are already
 * among them.
 */
export async function smsForBilling(
  supabase: SupabaseClient<Database>,
  accountId: string,
  subscription: Stripe.Subscription | null,
  nextPaymentDate: string | null,
  upcomingItemIds: string[],
): Promise<BillingInfoSms | null> {
  const { data: number } = await supabase.from('sms_connections').select('phone_number, status').eq('account_id', accountId).maybeSingle()
  if (!number || number.status === 'pending') return null

  const [{ data: usage }, { data: clinic }, { data: last }] = await Promise.all([
    supabase.rpc('sms_monthly_usage', { p_account_id: accountId }),
    supabase.from('clinics').select('timezone').eq('account_id', accountId).not('timezone', 'is', null).order('created_at').limit(1).maybeSingle(),
    supabase.from('sms_charges').select('month, sent, sent_cents, fee_cents, stripe_fee_item_id, stripe_sent_item_id').eq('account_id', accountId).order('month', { ascending: false }).limit(1).maybeSingle(),
  ])
  const sent = usage?.[0]?.sent_segments ?? 0
  const month = `${clinicDateOf(new Date(), clinic?.timezone ?? 'America/Chicago').slice(0, 7)}-01`

  // A trial that has its card and will become a monthly plan is one too.
  const onPlan = !!subscription && receptionistOverageGoesOnPlanInvoice(subscription.status === 'trialing' ? { ...subscription, status: 'active' } : subscription)
  const pending = !!last && [last.stripe_fee_item_id, last.stripe_sent_item_id].some((id) => !!id && upcomingItemIds.includes(id))

  let nextInvoice: BillingInfoSms['nextInvoice'] = null
  if (pending) {
    nextInvoice = { month: last.month, sent: last.sent, sentCents: last.sent_cents, feeCents: last.fee_cents, inStripe: true }
  } else if (smsOnNextInvoice(month, nextPaymentDate, onPlan)) {
    nextInvoice = { month, sent, sentCents: smsSentCents(sent), feeCents: number.status === 'active' ? SMS_MONTHLY_FEE_CENTS : 0, inStripe: false }
  }

  return {
    phoneNumber: number.phone_number,
    sent,
    month,
    billedOn: subscription ? smsBilledOn(month, nextPaymentDate, onPlan) : null,
    nextInvoice,
  }
}
