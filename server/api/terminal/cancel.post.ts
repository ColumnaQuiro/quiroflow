import { terminalStripeFor } from '~/server/utils/stripeTerminal'
import { terminalIntentCancellable } from '~/server/utils/terminalRules'

// The checkout closed or the card was not taken: cancel the charge it opened,
// so nothing is left waiting on the clinic's Stripe account. Only one of this
// clinic's Tap to Pay charges, and only while nothing was taken.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requirePermission(event, 'billing_access')
  const body = await readBody<{ paymentIntentId?: string }>(event)
  const id = body?.paymentIntentId
  if (!id || !id.startsWith('pi_')) throw createError({ statusCode: 400, statusMessage: 'paymentIntentId is required' })

  const { stripe, options } = await terminalStripeFor(event, teamMember.account_id)
  const intent = await stripe.paymentIntents.retrieve(id, {}, options).catch(() => null)
  if (!intent || intent.metadata?.account_id !== teamMember.account_id || intent.metadata?.source !== 'terminal') return { cancelled: false }
  if (!terminalIntentCancellable(intent.status)) return { cancelled: false, status: intent.status }
  await stripe.paymentIntents.cancel(id, {}, options).catch(() => null)
  return { cancelled: true }
})
