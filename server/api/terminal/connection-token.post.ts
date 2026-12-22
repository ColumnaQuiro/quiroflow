import { terminalStripeFor } from '~/server/utils/stripeTerminal'

// The short-lived token the Stripe Terminal SDK on the phone needs to talk to
// the clinic's Stripe account. Asked for by the app with the staff member's
// own session (never through the plugin's tokenProviderEndpoint, which can
// send no credentials), and only by someone who may take payments.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requirePermission(event, 'billing_access')
  const { stripe, options } = await terminalStripeFor(event, teamMember.account_id)
  try {
    const token = await stripe.terminal.connectionTokens.create({}, options)
    return { secret: token.secret }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err?.message ?? 'Could not reach Stripe' })
  }
})
