import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { terminalStripeAccountKey } from '~/server/utils/stripeTerminal'

// The app's "Enable Tap to Pay on iPhone" (mobile/pages/tap-to-pay.vue, or
// the checkout's Tap to Pay option): Apple has just shown its terms on this
// phone and they were accepted, so the phone connected as a reader. Recorded
// on every location of the clinic's current Stripe account, because Apple
// asks once per Stripe account, not per phone or per clinic.
//
// Only someone who may change the payment settings: Apple requires that only
// an admin can accept its terms (App Requirements 3.8), and the app sends
// everyone else to them instead of starting the connection that shows them.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'billing_config')
  const service = serverSupabaseServiceRole<Database>(event)
  const { data: account } = await service.from('accounts').select('stripe_connect_account_id').eq('id', teamMember.account_id).maybeSingle()
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
  const { error } = await service
    .from('stripe_terminal_locations')
    .update({ apple_terms_accepted_at: new Date().toISOString() })
    .eq('account_id', teamMember.account_id)
    .eq('stripe_account', terminalStripeAccountKey(account))
    .is('apple_terms_accepted_at', null)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return { accepted: true }
})
