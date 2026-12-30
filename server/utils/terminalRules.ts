import type Stripe from 'stripe'

// What a Tap to Pay charge has to be before it is confirmed or cancelled
// (server/api/terminal, server/utils/stripeTerminal.ts).

/** Stripe's minimum charge, in euros and in dollars alike. */
export const TERMINAL_MIN_CENTS = 50

/**
 * Why a charge opened ahead of its receipt may not be confirmed for it; null
 * when it may. It has to be this clinic's own, with nothing taken yet, not
 * already another receipt's, and for exactly what this one owes.
 */
export function terminalAttachRefusal(
  intent: Pick<Stripe.PaymentIntent, 'amount' | 'status' | 'metadata'>,
  accountId: string,
  receipt: { id: string; remainingCents: number },
): 'not_found' | 'taken' | 'other_receipt' | 'amount' | null {
  if (intent.metadata?.account_id !== accountId || intent.metadata?.source !== 'terminal') return 'not_found'
  if (!terminalIntentCancellable(intent.status)) return 'taken'
  if (intent.metadata.invoice_id && intent.metadata.invoice_id !== receipt.id) return 'other_receipt'
  if (intent.amount !== receipt.remainingCents) return 'amount'
  return null
}

/** A PaymentIntent that can still be cancelled (nothing was taken). */
export function terminalIntentCancellable(status: Stripe.PaymentIntent.Status): boolean {
  return status === 'requires_payment_method' || status === 'requires_confirmation' || status === 'requires_action'
}
