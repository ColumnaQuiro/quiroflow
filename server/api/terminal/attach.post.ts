import { chargeableReceipt, terminalStripeFor } from '~/server/utils/stripeTerminal'
import { terminalAttachRefusal } from '~/server/utils/terminalRules'

// Ties a Tap to Pay charge opened ahead of its receipt
// (/api/terminal/payment-intent with an amount) to the receipt it pays. The
// app calls it with the card already read and nothing charged yet, and only
// confirms the card if this says yes: the amount has to be exactly what the
// receipt owes now, read here. From then on the charge is the same as one
// opened for the receipt: metadata.invoice_id is what records it, tells of a
// card not approved, and writes its receipt.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requirePermission(event, 'billing_access')
  const body = await readBody<{ paymentIntentId?: string; invoiceId?: string }>(event)
  const id = body?.paymentIntentId
  if (!id || !id.startsWith('pi_')) throw createError({ statusCode: 400, statusMessage: 'paymentIntentId is required' })
  if (!body.invoiceId) throw createError({ statusCode: 400, statusMessage: 'invoiceId is required' })

  const [receipt, { account, stripe, options }] = await Promise.all([
    chargeableReceipt(event, supabase, teamMember.account_id, body.invoiceId),
    terminalStripeFor(event, teamMember.account_id),
  ])
  const intent = await stripe.paymentIntents.retrieve(id, {}, options).catch(() => null)
  const refusal = intent ? terminalAttachRefusal(intent, teamMember.account_id, receipt) : 'not_found'
  if (refusal === 'not_found') throw createError({ statusCode: 404, statusMessage: 'Payment not found' })
  if (refusal) throw createError({ statusCode: 409, statusMessage: 'The amount to charge has changed.', data: { reason: refusal } })

  try {
    await stripe.paymentIntents.update(
      id,
      { description: `${account.name} · ${receipt.invoice_number}`, metadata: { invoice_id: receipt.id } },
      options,
    )
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err?.message ?? 'Could not start the payment' })
  }
  return { attached: true }
})
