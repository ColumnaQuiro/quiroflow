import type Stripe from 'stripe'
import type { H3Event } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { stripeClientFor } from '~/server/utils/stripe'
import { TERMINAL_MIN_CENTS } from '~/server/utils/terminalRules'

// Tap to Pay: a card taken in person on the practitioner's phone, through
// Stripe Terminal, charged on the clinic's own Stripe account -- the same
// account its online payments go to (stripeClientFor: Connect, or its own
// keys). The pieces:
//
//   - Settings > Payments switches it on per clinic: /api/terminal/location
//     creates the Terminal Location Stripe ties in-person payments to, and
//     keeps its id in stripe_terminal_locations.
//   - The app (mobile/composables/useTapToPay.ts) asks /api/terminal/setup
//     where it charges, and /api/terminal/connection-token for the token the
//     Terminal SDK needs to talk to that account.
//   - /api/terminal/payment-intent creates the charge for what a receipt
//     still owes; the phone collects the card and confirms it. The app opens
//     it before the receipt exists, as soon as Tap to Pay is picked, so the
//     card screen comes up at once when the charge is pressed; then
//     /api/terminal/attach ties it to the receipt, and refuses one for any
//     other amount, before the phone confirms it.
//   - /api/terminal/record records it, through the same function the webhook
//     uses for every card paid against a receipt (recordInvoiceCardPayment),
//     so whichever arrives first writes it and the other finds it there.
//
// QuiroFlow's own fee (platform_payment_fees) rides on the charge as a Stripe
// application fee, which exists only on Connect: a clinic on its own keys
// pays none.

export interface TerminalAccount {
  id: string
  name: string
  region: string | null
  stripe_connect_account_id: string | null
}

/** Which Stripe account a location lives on, as stripe_terminal_locations keeps it. */
export function terminalStripeAccountKey(account: { stripe_connect_account_id: string | null }): string {
  return account.stripe_connect_account_id ?? 'own_keys'
}

/**
 * The clinic's account and a Stripe client for it. Read with the service
 * role: the caller has already been checked by requirePermission, and the
 * legacy key lives where `authenticated` cannot read it.
 */
export async function terminalStripeFor(
  event: H3Event,
  accountId: string,
): Promise<{ account: TerminalAccount; stripe: Stripe; options: Stripe.RequestOptions }> {
  const service = serverSupabaseServiceRole<Database>(event)
  const { data: account } = await service
    .from('accounts')
    .select('id, name, region, stripe_connect_account_id')
    .eq('id', accountId)
    .maybeSingle()
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
  const { stripe, options } = await stripeClientFor(event, account.id, account)
  return { account, stripe, options }
}

export interface ChargeableReceipt {
  id: string
  invoice_number: string
  remainingCents: number
}

/**
 * One receipt of this clinic and what it still owes, for Tap to Pay to
 * charge. Read through the staff member's own client: their patient scope
 * decides whether they may charge it. The amount is always this one, never
 * the app's word for it.
 */
export async function chargeableReceipt(
  event: H3Event,
  supabase: SupabaseClient<Database>,
  accountId: string,
  invoiceId: string,
): Promise<ChargeableReceipt> {
  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, invoice_number, status, total_cents, is_refund')
    .eq('id', invoiceId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!invoice) throw createError({ statusCode: 404, statusMessage: 'Invoice not found' })
  if (invoice.is_refund || invoice.status !== 'unpaid') throw createError({ statusCode: 400, statusMessage: 'This invoice is already settled.' })
  const service = serverSupabaseServiceRole<Database>(event)
  const { data: payments, error } = await service.from('payments').select('amount_cents').eq('invoice_id', invoice.id)
  // Unread, everything would look owed and the patient would be charged twice.
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not read what this invoice still owes.' })
  const remainingCents = invoice.total_cents - (payments ?? []).reduce((sum, p) => sum + p.amount_cents, 0)
  if (remainingCents < TERMINAL_MIN_CENTS) throw createError({ statusCode: 400, statusMessage: 'There is nothing left to charge on this invoice.' })
  return { id: invoice.id, invoice_number: invoice.invoice_number, remainingCents }
}
