import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { invoiceCheckoutUrl } from '~/server/utils/invoiceCheckout'
import { nextPayTokens, payLinkFor } from '~/server/utils/invoicePayLink'

// The "pay here" link in a payment reminder (invoices.pay_token, set by the
// invoice.overdue automation). No session -- the patient clicks it from
// WhatsApp or an email -- so the token is the credential, as for the waitlist
// and review links.
//
// It makes a fresh Stripe Checkout page each time it is opened, for whatever
// is still owed then (server/utils/invoiceCheckout.ts), because a Checkout
// page lasts 24 hours and a reminder sits in a chat for much longer. Paid in
// the meantime, or anything else that stops it, lands on /payment-done with
// a status that says so rather than a bare error.
//
// A reminder about several invoices carries the others in `next`: once one is
// paid Stripe sends the patient on to the next, and one already settled is
// passed over. Going forward by link, never by looking for "the first unpaid",
// because the webhook may not have marked the one just paid yet.
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')
  const origin = getRequestURL(event).origin
  const done = (status: string) => sendRedirect(event, `${origin}/payment-done?status=${status}`, 302)
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return done('invalid')

  const query = getQuery(event)
  const rest = nextPayTokens(query.next).filter((t) => t !== token)
  const paidBefore = query.paid === '1'
  const settled = () => (rest.length ? sendRedirect(event, payLinkFor(origin, rest, paidBefore), 302) : done(paidBefore ? 'success' : 'already_paid'))

  const supabase = serverSupabaseServiceRole<Database>(event)
  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, account_id, invoice_number, status, total_cents, is_refund')
    .eq('pay_token', token)
    .maybeSingle()
  if (!invoice) return done('invalid')
  if (invoice.status === 'paid') return settled()
  try {
    const { url } = await invoiceCheckoutUrl(event, invoice, {
      successUrl: rest.length ? payLinkFor(origin, rest, true) : undefined,
      cancelStatus: paidBefore ? 'cancelled_rest' : undefined,
    })
    return sendRedirect(event, url, 303)
  } catch (e) {
    const message = (e as { statusMessage?: string })?.statusMessage ?? ''
    return /settled/i.test(message) ? settled() : done('unavailable')
  }
})
