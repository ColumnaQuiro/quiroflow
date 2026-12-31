import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { stripeForPlatformBilling } from '~/server/utils/platformBillingStripe'
import { resolveBillingPaymentMethod, type BillingPaymentMethod } from '~/server/utils/billingPaymentMethod'

export interface PlatformPaymentRow {
  saleId: string
  date: string
  product: string
  transactionAmountCents: number
  taxAmountCents: number
  status: 'success' | 'failed' | 'pending'
  method: BillingPaymentMethod | null
  /** Stripe's invoice page: the invoice on screen, with its own download buttons. */
  invoiceUrl: string | null
  /** The invoice PDF itself, for a one-click download. */
  pdfUrl: string | null
  /** What the invoice was for, line by line. Only when it charges texts. */
  lines?: PlatformPaymentLine[]
}

export interface PlatformPaymentLine {
  kind: 'plan' | 'sms_fee' | 'sms_sent'
  /** Stripe's own words, for a line of the plan. */
  label: string
  amountCents: number
  /** 'sms_sent': how many texts, and the month they were sent in. */
  sent?: number
  month?: string
}

/** "1 × QuiroFlow Practice (at $106.00 / month)" as "QuiroFlow Practice": the amount is beside it. */
function planLineLabel(description: string | null): string {
  return (description ?? '').replace(/^1 × /, '').replace(/ \([^()]*\)$/, '')
}

// Read-only payment history for the in-app "Payments" tab, sourced live from
// Stripe's Invoices API on the platform billing account (QuiroFlow's own
// subscription of the clinic, NOT the per-clinic Connect account used to bill
// patients) -- no local invoice table to keep in sync, Stripe is already the
// source of truth. The 0 € invoice Stripe issues when a free trial starts (and
// again when the trial's end moves) is left out: it charges nothing and only
// made the clinic ask what it was. A 0 € renewal -- a month a coupon covered
// -- still shows, because that period was really billed.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireTeamMember(event)
  if (!teamMember.is_owner) {
    throw createError({ statusCode: 403, statusMessage: 'Only the account owner can view billing details' })
  }

  const supabase = serverSupabaseServiceRole<Database>(event)
  const { data: subscription } = await supabase.from('subscriptions').select('stripe_customer_id, stripe_subscription_id, plans(name)').eq('account_id', teamMember.account_id).maybeSingle()
  if (!subscription?.stripe_customer_id) {
    return { payments: [] as PlatformPaymentRow[] }
  }

  const stripe = await stripeForPlatformBilling()

  // This API version moved per-invoice payment/charge details behind a
  // separate InvoicePayment sub-resource (no more Invoice.payment_intent),
  // which would mean an extra Stripe call per row to resolve. Rather than
  // pay that N+1 cost, every row shows whichever method Stripe would charge
  // today -- accurate for the common case (one card for the account's whole
  // lifetime) and a reasonable simplification when it isn't.
  const customer = await stripe.customers.retrieve(subscription.stripe_customer_id, { expand: ['invoice_settings.default_payment_method'] })
  let method: BillingPaymentMethod | null = null
  if (!customer.deleted) {
    const stripeSubscription = subscription.stripe_subscription_id
      ? await stripe.subscriptions.retrieve(subscription.stripe_subscription_id, { expand: ['default_payment_method'] }).catch(() => null)
      : null
    method = await resolveBillingPaymentMethod(stripe, subscription.stripe_customer_id, [
      stripeSubscription?.default_payment_method,
      customer.invoice_settings?.default_payment_method,
    ])
  }

  const invoices = await stripe.invoices.list({ customer: subscription.stripe_customer_id, limit: 24 })

  const isTrialPlaceholder = (invoice: (typeof invoices.data)[number]) =>
    invoice.total === 0 && (invoice.billing_reason === 'subscription_create' || invoice.billing_reason === 'subscription_update')

  // Which invoice lines are the clinic's texts, by the ids kept when they were
  // charged. Empty for every clinic without an SMS number.
  const { data: smsCharges } = await supabase
    .from('sms_charges')
    .select('month, sent, stripe_fee_item_id, stripe_sent_item_id')
    .eq('account_id', teamMember.account_id)

  const payments: PlatformPaymentRow[] = invoices.data.filter((invoice) => !isTrialPlaceholder(invoice)).map((invoice) => {
    let status: PlatformPaymentRow['status'] = 'pending'
    if (invoice.status === 'paid') status = 'success'
    else if (invoice.status === 'void' || invoice.status === 'uncollectible') status = 'failed'

    const taxCents = (invoice.total_taxes ?? []).reduce((sum, t) => sum + t.amount, 0)

    const lines = invoice.lines.data.map((line): PlatformPaymentLine => {
      const item = line.parent?.invoice_item_details?.invoice_item
      const base = { label: planLineLabel(line.description), amountCents: line.amount }
      if (item && smsCharges?.some((c) => c.stripe_fee_item_id === item)) return { ...base, kind: 'sms_fee' }
      const texts = item ? smsCharges?.find((c) => c.stripe_sent_item_id === item) : undefined
      return texts ? { ...base, kind: 'sms_sent', sent: texts.sent, month: texts.month } : { ...base, kind: 'plan' }
    })
    const hasSms = lines.some((line) => line.kind !== 'plan')
    // The plan first, whatever order Stripe gives them in.
    const order = ['plan', 'sms_fee', 'sms_sent']
    if (hasSms) lines.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))

    return {
      saleId: invoice.number ?? invoice.id ?? '',
      date: new Date(invoice.created * 1000).toISOString(),
      product: invoice.lines.data[0]?.description ?? subscription.plans?.name ?? 'Subscription',
      transactionAmountCents: invoice.status === 'paid' ? invoice.amount_paid : invoice.amount_due,
      taxAmountCents: taxCents,
      status,
      method,
      invoiceUrl: invoice.hosted_invoice_url ?? null,
      pdfUrl: invoice.invoice_pdf ?? null,
      ...(hasSms ? { lines } : {}),
    }
  })

  return { payments }
})
