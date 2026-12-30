import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { currencyForRegion, stripeCurrency } from '~/utils/money'
import { inPersonPlatformFeeCents } from '~/utils/inPersonFee'
import { chargeableReceipt, terminalStripeFor } from '~/server/utils/stripeTerminal'
import { TERMINAL_MIN_CENTS } from '~/server/utils/terminalRules'

// The charge to be taken by Tap to Pay on the phone. Opened one of two ways:
//
//   - { invoiceId }: for what one receipt still owes, worked out here from
//     the receipt and its payments, never taken from the app.
//   - { amountCents }: ahead of the receipt, the moment Tap to Pay is picked,
//     so the phone can show the card screen as soon as the charge is pressed
//     (Tap to Pay on iPhone App Requirements 5.6: within a second). Nothing
//     is charged on that amount's word: the app has to tie it to a receipt
//     (/api/terminal/attach) before it confirms the card, and that refuses
//     any amount but what the receipt owes.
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
  const body = await readBody<{ invoiceId?: string; amountCents?: number }>(event)
  const ahead = !body?.invoiceId && body?.amountCents != null
  if (!body?.invoiceId && !ahead) throw createError({ statusCode: 400, statusMessage: 'invoiceId is required' })
  if (ahead && (!Number.isSafeInteger(body.amountCents) || body.amountCents! < TERMINAL_MIN_CENTS)) {
    throw createError({ statusCode: 400, statusMessage: 'amountCents is not an amount that can be charged' })
  }

  const service = serverSupabaseServiceRole<Database>(event)
  const [receipt, { data: fees }, { account, stripe, options }] = await Promise.all([
    body.invoiceId ? chargeableReceipt(event, supabase, teamMember.account_id, body.invoiceId) : null,
    service.from('platform_payment_fees').select('in_person_bps, in_person_fixed_cents').eq('account_id', teamMember.account_id).maybeSingle(),
    terminalStripeFor(event, teamMember.account_id),
  ])
  const amountCents = receipt ? receipt.remainingCents : body.amountCents!
  const feeCents = account.stripe_connect_account_id ? inPersonPlatformFeeCents(amountCents, fees) : 0
  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: amountCents,
        currency: stripeCurrency(currencyForRegion(account.region)),
        payment_method_types: ['card_present'],
        capture_method: 'automatic',
        description: receipt ? `${account.name} · ${receipt.invoice_number}` : account.name,
        ...(feeCents > 0 ? { application_fee_amount: feeCents } : {}),
        metadata: { ...(receipt ? { invoice_id: receipt.id } : {}), account_id: account.id, source: 'terminal', taken_by: teamMember.id },
      },
      options,
    )
    return { id: intent.id, clientSecret: intent.client_secret, amountCents }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err?.message ?? 'Could not start the payment' })
  }
})
