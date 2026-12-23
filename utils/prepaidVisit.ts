/**
 * Money paid for one visit before it happened, less anything already
 * refunded: card money taken through Stripe -- paid ahead from the patient
 * app, or an online-booking deposit -- and what the desk took ahead
 * (VisitCheckout's "Cobrar por adelantado": cash, a card terminal, Bizum...).
 * What the cancel step asks about: give it back, or keep it as credit
 * (server/api/appointments/prepaid-visit.post.ts).
 *
 * `stripeCents` is the part that goes back to the card by itself; the rest is
 * handed back at the desk, so the step words the refund accordingly.
 *
 * The same selection as the server's visitCardPayments with deskMoney: never
 * credit spent or a write-off (not money that came in), nor a GoCardless
 * collection (refunded through GoCardless from the Money tab), and desk money
 * only when paid before the visit's start -- paid at the desk after it
 * happened is not "ahead", and offering its refund would write one for money
 * nobody handed back. Keep the two in step.
 *
 * Shared with the app's cancel sheet, so value imports stay relative (inside
 * the app `~` is mobile/).
 */
export const NOT_REFUNDABLE_METHODS = ['credit', 'write_off']

export interface PrepaidVisitMoney {
  cents: number
  stripeCents: number
  /** A read failed: the zeros mean "not known", not "nothing paid". */
  failed?: boolean
}

export async function prepaidVisitMoney(supabase: any, appointmentId: string): Promise<PrepaidVisitMoney> {
  const none = { cents: 0, stripeCents: 0 }
  const [{ data: invoices, error: invoicesError }, { data: visit, error: visitError }] = await Promise.all([
    supabase.from('invoices').select('id, status, is_refund').eq('appointment_id', appointmentId),
    supabase.from('appointments').select('starts_at').eq('id', appointmentId).maybeSingle(),
  ])
  if (invoicesError || visitError) return { ...none, failed: true }
  const startsAt = (visit as { starts_at: string } | null)?.starts_at ? new Date((visit as { starts_at: string }).starts_at).getTime() : null
  const ids = ((invoices ?? []) as { id: string; status: string; is_refund: boolean | null }[]).filter((i) => i.status !== 'void' && !i.is_refund).map((i) => i.id)
  if (ids.length === 0) return none
  const [{ data: payments, error: paymentsError }, { data: refunds, error: refundsError }] = await Promise.all([
    supabase.from('payments').select('amount_cents, method, paid_at, stripe_payment_intent_id, gocardless_payment_id').in('invoice_id', ids),
    supabase.from('invoices').select('total_cents').eq('is_refund', true).in('refunds_invoice_id', ids),
  ])
  if (paymentsError || refundsError) return { ...none, failed: true }
  const rows = ((payments ?? []) as { amount_cents: number; method: string; paid_at: string; stripe_payment_intent_id: string | null; gocardless_payment_id: string | null }[]).filter(
    (p) =>
      p.amount_cents > 0 &&
      (!!p.stripe_payment_intent_id ||
        (startsAt !== null && new Date(p.paid_at).getTime() < startsAt && !p.gocardless_payment_id && !NOT_REFUNDABLE_METHODS.includes(p.method))),
  )
  const paid = rows.reduce((sum, p) => sum + p.amount_cents, 0)
  const stripePaid = rows.filter((p) => p.stripe_payment_intent_id).reduce((sum, p) => sum + p.amount_cents, 0)
  const refunded = ((refunds ?? []) as { total_cents: number }[]).reduce((sum, r) => sum + Math.abs(r.total_cents), 0)
  const cents = Math.max(0, paid - refunded)
  return { cents, stripeCents: Math.min(stripePaid, cents) }
}
