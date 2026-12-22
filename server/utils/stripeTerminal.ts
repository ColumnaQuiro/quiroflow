import type Stripe from 'stripe'
import type { H3Event } from 'h3'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { stripeClientFor } from '~/server/utils/stripe'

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
//     still owes; the phone collects the card and confirms it.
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

/** A PaymentIntent that can still be cancelled (nothing was taken). */
export function terminalIntentCancellable(status: Stripe.PaymentIntent.Status): boolean {
  return status === 'requires_payment_method' || status === 'requires_confirmation' || status === 'requires_action'
}
