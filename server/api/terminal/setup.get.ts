import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { terminalStripeAccountKey } from '~/server/utils/stripeTerminal'

// What the app needs before it can offer Tap to Pay at checkout
// (mobile/composables/useTapToPay.ts): the clinic's Terminal locations, each
// with whether it is live or test and whether Apple's Tap to Pay on iPhone
// terms are accepted for it, and the name the phone shows the patient.
// No Stripe call: a location created for a Stripe account the clinic has
// since left is simply not returned, so the app does not offer what would
// fail.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requirePermission(event, 'billing_access')
  const service = serverSupabaseServiceRole<Database>(event)
  const [{ data: account }, { data: locations }] = await Promise.all([
    service.from('accounts').select('name, stripe_connect_account_id').eq('id', teamMember.account_id).maybeSingle(),
    service.from('stripe_terminal_locations').select('clinic_id, location_id, livemode, stripe_account, apple_terms_accepted_at').eq('account_id', teamMember.account_id),
  ])
  if (!account) return { locations: [], merchantDisplayName: '' }
  const current = terminalStripeAccountKey(account)
  return {
    merchantDisplayName: account.name,
    locations: (locations ?? [])
      .filter((l) => l.stripe_account === current)
      .map((l) => ({ clinicId: l.clinic_id, locationId: l.location_id, livemode: l.livemode, appleTermsAccepted: !!l.apple_terms_accepted_at })),
  }
})
