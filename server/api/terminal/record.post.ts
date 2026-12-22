import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { recordInvoiceCardPayment } from '~/server/utils/stripeWebhookHandlers'
import { terminalStripeFor } from '~/server/utils/stripeTerminal'

// Records a Tap to Pay charge the phone has just confirmed, so the checkout
// can close at once instead of waiting for Stripe's webhook. The intent is
// read back from Stripe -- the app's word that it succeeded is not enough --
// and must be one this clinic created for Tap to Pay. Recording goes through
// the webhook's own function, keyed by the PaymentIntent: whichever of the
// two gets there first writes the payment, the other finds it.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requirePermission(event, 'billing_access')
  const body = await readBody<{ paymentIntentId?: string }>(event)
  const id = body?.paymentIntentId
  if (!id || !id.startsWith('pi_')) throw createError({ statusCode: 400, statusMessage: 'paymentIntentId is required' })

  const { stripe, options } = await terminalStripeFor(event, teamMember.account_id)
  let intent
  try {
    intent = await stripe.paymentIntents.retrieve(id, {}, options)
  } catch {
    throw createError({ statusCode: 404, statusMessage: 'Payment not found' })
  }
  if (intent.metadata?.account_id !== teamMember.account_id || intent.metadata?.source !== 'terminal') {
    throw createError({ statusCode: 404, statusMessage: 'Payment not found' })
  }
  if (intent.status !== 'succeeded') return { recorded: false, status: intent.status }

  const service = serverSupabaseServiceRole<Database>(event)
  const recorded = await recordInvoiceCardPayment(service, teamMember.account_id, intent, teamMember.id)
  if (!recorded) throw createError({ statusCode: 404, statusMessage: 'Invoice not found' })
  const { data: invoice } = await service.from('invoices').select('status').eq('id', recorded.invoiceId).maybeSingle()
  return { recorded: true, status: intent.status, ...recorded, settled: invoice?.status === 'paid' }
})
