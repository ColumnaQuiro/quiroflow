import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { addMonthsToDate, clinicDateOf } from '~/utils/clinicClock'
import { currencyForRegion } from '~/utils/money'
import { SMS_MONTHLY_FEE_CENTS, SMS_PRICE_CENTS, smsSentCents } from '~/utils/smsBilling'
import { receptionistOverageGoesOnPlanInvoice } from '~/utils/receptionistAllowance'
import { stripeForPlatformBilling } from '~/server/utils/platformBillingStripe'

const US_CLINIC_TIMEZONE = 'America/Chicago'
/** Stripe honours an idempotency key for 24 hours; past this a retry could bill twice. */
const RETRY_WINDOW_MS = 23 * 3600 * 1000

const monthNameEn = (month: string) =>
  new Date(`${month}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const seconds = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000)

/**
 * Charges every clinic with an SMS number for `month` (YYYY-MM-01): the texts
 * it sent in it, and the number's fee for the month after.
 *
 * Runs with the receptionist's extra replies, hourly on the 1st, and goes the
 * same two ways: lines left pending on a monthly plan that will renew, so the
 * clinic gets one invoice, or an invoice of its own for any other plan
 * (receptionistOverageGoesOnPlanInvoice says why).
 *
 * A clinic whose own calendar is still in `month` is left for a later run of
 * the day: midnight UTC is 6 pm of the last day in Texas, and texts are still
 * going out.
 *
 * Not charged: a comped account, one in its trial, one with no Stripe
 * customer. Always in English and dollars, with no IVA: a service sold from
 * Spain to a business in the United States.
 */
export async function chargeSmsMonth(supabase: SupabaseClient<Database>, month: string, now: Date = new Date()) {
  const charged: string[] = []
  const skipped: string[] = []

  const { data: numbers, error } = await supabase.from('sms_connections').select('account_id, status').neq('status', 'pending')
  if (error) throw new Error(`could not read the SMS numbers: ${error.message}`)
  if (!numbers?.length) return { charged, skipped }

  const ids = numbers.map((n) => n.account_id)
  const [subscriptions, accounts, clinics] = await Promise.all([
    supabase.from('subscriptions').select('account_id, status, comped, stripe_customer_id, stripe_subscription_id').in('account_id', ids),
    supabase.from('accounts').select('id, region').in('id', ids),
    supabase.from('clinics').select('account_id, timezone').in('account_id', ids).not('timezone', 'is', null).order('created_at'),
  ])
  const failed = subscriptions.error ?? accounts.error ?? clinics.error
  if (failed) throw new Error(`could not read the accounts with an SMS number: ${failed.message}`)

  const monthAfter = addMonthsToDate(month, 1)
  let stripe: Awaited<ReturnType<typeof stripeForPlatformBilling>> | null = null

  for (const { account_id: accountId, status } of numbers) {
    const subscription = subscriptions.data?.find((s) => s.account_id === accountId)
    const timeZone = clinics.data?.find((c) => c.account_id === accountId)?.timezone ?? US_CLINIC_TIMEZONE
    if (
      !subscription || subscription.comped || subscription.status === 'trialing' || !subscription.stripe_customer_id
      || clinicDateOf(now, timeZone) < monthAfter
    ) {
      skipped.push(accountId)
      continue
    }
    if (currencyForRegion(accounts.data?.find((a) => a.id === accountId)?.region) !== 'USD') {
      console.error(`[sms-charges] ${accountId} has an SMS number and is not billed in dollars: not charged`)
      skipped.push(accountId)
      continue
    }

    try {
      const { data: existing, error: existingError } = await supabase
        .from('sms_charges')
        .select('sent, sent_cents, fee_cents, charged_at, created_at')
        .eq('account_id', accountId)
        .eq('month', month)
        .maybeSingle()
      if (existingError) throw new Error(existingError.message)
      if (existing?.charged_at) {
        skipped.push(accountId)
        continue
      }
      if (existing && now.getTime() - new Date(existing.created_at).getTime() > RETRY_WINDOW_MS) {
        console.error(`[sms-charges] ${accountId} ${month} was claimed over a day ago and never finished: check Stripe before charging it by hand`)
        skipped.push(accountId)
        continue
      }

      // A retry charges what was claimed, not a new count: Stripe refuses the
      // same idempotency key with other figures.
      let claim = existing
      if (!claim) {
        const { data: usage, error: usageError } = await supabase.rpc('sms_monthly_usage', { p_account_id: accountId, p_month: month })
        if (usageError || !usage?.[0]) throw new Error(usageError?.message ?? 'no count of its texts')
        const sent = usage[0].sent_segments
        // The fee is for the month ahead: not for a number switched off, nor
        // on a plan that is over.
        const live = status === 'active' && (subscription.status === 'active' || subscription.status === 'past_due')
        const row = { account_id: accountId, month, sent, sent_cents: smsSentCents(sent), fee_cents: live ? SMS_MONTHLY_FEE_CENTS : 0 }
        if (row.sent_cents + row.fee_cents === 0) {
          skipped.push(accountId)
          continue
        }
        const { data: inserted, error: claimError } = await supabase.from('sms_charges').insert(row).select('sent, sent_cents, fee_cents, charged_at, created_at').single()
        // A duplicate is another run claiming it at the same moment: it
        // charges, this one does not.
        if (claimError?.code === '23505') {
          skipped.push(accountId)
          continue
        }
        if (claimError) throw new Error(claimError.message)
        claim = inserted
      }

      stripe ??= await stripeForPlatformBilling()
      const customer = subscription.stripe_customer_id
      const metadata = { account_id: accountId, sms_month: month }
      const plan = subscription.stripe_subscription_id
        ? await stripe.subscriptions.retrieve(subscription.stripe_subscription_id)
        : null
      const onPlan = !!plan && receptionistOverageGoesOnPlanInvoice(plan)
      const invoice = onPlan
        ? null
        : await stripe.invoices.create(
            {
              customer,
              collection_method: 'charge_automatically',
              auto_advance: true,
              pending_invoice_items_behavior: 'exclude',
              currency: 'usd',
              description: 'Text messages',
              metadata,
            },
            { idempotencyKey: `sms-invoice-${accountId}-${month}` },
          )
      const home = { customer, currency: 'usd', metadata, ...(invoice ? { invoice: invoice.id } : { subscription: plan!.id }) }

      let feeItem: string | null = null
      let sentItem: string | null = null
      if (claim.fee_cents > 0) {
        const item = await stripe.invoiceItems.create(
          {
            ...home,
            amount: claim.fee_cents,
            description: 'Text messages, monthly fee',
            period: { start: seconds(monthAfter), end: seconds(addMonthsToDate(monthAfter, 1)) - 1 },
          },
          { idempotencyKey: `sms-fee-${accountId}-${month}` },
        )
        feeItem = item.id
      }
      if (claim.sent_cents > 0) {
        const item = await stripe.invoiceItems.create(
          {
            ...home,
            quantity: claim.sent,
            unit_amount_decimal: stripe.Decimal.from(SMS_PRICE_CENTS),
            description: `Text messages sent, ${monthNameEn(month)}`,
            period: { start: seconds(month), end: seconds(monthAfter) - 1 },
          },
          { idempotencyKey: `sms-sent-${accountId}-${month}` },
        )
        sentItem = item.id
      }
      // A retry can find the invoice already finalised; doing it twice is an error.
      if (invoice) {
        const current = await stripe.invoices.retrieve(invoice.id!)
        if (current.status === 'draft') await stripe.invoices.finalizeInvoice(invoice.id!, { auto_advance: true })
      }

      const { error: doneError } = await supabase
        .from('sms_charges')
        .update({ stripe_fee_item_id: feeItem, stripe_sent_item_id: sentItem, stripe_invoice_id: invoice?.id ?? null, charged_at: new Date().toISOString() })
        .eq('account_id', accountId)
        .eq('month', month)
      if (doneError) throw new Error(doneError.message)
      charged.push(accountId)
    } catch (err) {
      // The claim stays open; the next hourly run finishes it with the same
      // idempotency keys.
      console.error(`[sms-charges] could not charge ${accountId} for ${month}:`, (err as Error)?.message ?? err)
      skipped.push(accountId)
    }
  }

  return { charged, skipped }
}
