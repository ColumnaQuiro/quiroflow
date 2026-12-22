import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { currencyForRegion, stripeCurrency } from '~/utils/money'
import { inPersonPlatformFeeCents } from '~/utils/inPersonFee'
import { terminalStripeFor } from '~/server/utils/stripeTerminal'

// The charge for what one receipt still owes, to be taken by Tap to Pay on
// the phone. The amount is worked out here from the receipt and its payments,
// never taken from the app.
//
// metadata.invoice_id is what records it: /api/terminal/record as soon as the
// phone says it went through, and the webhook's payment_intent.succeeded if
// the app never gets that far -- both through recordInvoiceCardPayment, keyed
// by the PaymentIntent, so it is written once.
//
// QuiroFlow's fee (platform_payment_fees) is added as an application fee only
// on a Connect account; a clinic on its own keys has none to give.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requirePermission(event, 'billing_access')
  const body = await readBody<{ invoiceId?: string }>(event)
  if (!body?.invoiceId) throw createError({ statusCode: 400, statusMessage: 'invoiceId is required' })

  // Through the staff member's own client: their patient scope decides
  // whether they may charge this receipt.
  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, account_id, patient_id, invoice_number, status, total_cents, is_refund')
    .eq('id', body.invoiceId)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  if (!invoice) throw createError({ statusCode: 404, statusMessage: 'Invoice not found' })
  if (invoice.is_refund || invoice.status !== 'unpaid') throw createError({ statusCode: 400, statusMessage: 'This invoice is already settled.' })

  const service = serverSupabaseServiceRole<Database>(event)
  const [{ data: payments }, { data: fees }] = await Promise.all([
    service.from('payments').select('amount_cents').eq('invoice_id', invoice.id),
    service.from('platform_payment_fees').select('in_person_bps, in_person_fixed_cents').eq('account_id', teamMember.account_id).maybeSingle(),
  ])
  const remainingCents = invoice.total_cents - (payments ?? []).reduce((sum, p) => sum + p.amount_cents, 0)
  // Stripe's minimum charge, in euros and in dollars alike.
  if (remainingCents < 50) throw createError({ statusCode: 400, statusMessage: 'There is nothing left to charge on this invoice.' })

  const { account, stripe, options } = await terminalStripeFor(event, teamMember.account_id)
  const feeCents = account.stripe_connect_account_id ? inPersonPlatformFeeCents(remainingCents, fees) : 0
  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: remainingCents,
        currency: stripeCurrency(currencyForRegion(account.region)),
        payment_method_types: ['card_present'],
        capture_method: 'automatic',
        description: `${account.name} · ${invoice.invoice_number}`,
        ...(feeCents > 0 ? { application_fee_amount: feeCents } : {}),
        metadata: { invoice_id: invoice.id, account_id: account.id, source: 'terminal', taken_by: teamMember.id },
      },
      options,
    )
    return { id: intent.id, clientSecret: intent.client_secret, amountCents: remainingCents }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err?.message ?? 'Could not start the payment' })
  }
})
