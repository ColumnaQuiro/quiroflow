import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { terminalStripeAccountKey, terminalStripeFor } from '~/server/utils/stripeTerminal'
import { terminalAddressNeedsState } from '~/utils/terminalAddress'

// Settings > Payments: switch Tap to Pay on or off for one clinic.
//
// On: creates the Stripe Terminal Location in-person payments are tied to,
// on the clinic's own Stripe account, from the address typed here -- Stripe
// wants it structured (street, city, postal code, and in some countries the
// state or province: utils/terminalAddress.ts), which clinics.address, one
// free-text line, is not. Off: forgets it; the
// location stays in Stripe, harmless, and is reused if switched on again
// with the same address.
//
// Owners and anyone allowed to change the payment settings, as the rest of
// that page.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'billing_config')
  const body = await readBody<{
    clinicId?: string
    enabled?: boolean
    address?: { line1?: string; city?: string; postalCode?: string; state?: string }
  }>(event)
  if (!body?.clinicId) throw createError({ statusCode: 400, statusMessage: 'clinicId is required' })

  const service = serverSupabaseServiceRole<Database>(event)
  const { data: clinic } = await service
    .from('clinics')
    .select('id, name, country')
    .eq('id', body.clinicId)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  if (!clinic) throw createError({ statusCode: 404, statusMessage: 'Clinic not found' })

  if (!body.enabled) {
    const { error } = await service.from('stripe_terminal_locations').delete().eq('clinic_id', clinic.id).eq('account_id', teamMember.account_id)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    return { enabled: false }
  }

  const line1 = body.address?.line1?.trim()
  const city = body.address?.city?.trim()
  const postalCode = body.address?.postalCode?.trim()
  const state = body.address?.state?.trim()
  if (!line1 || !city || !postalCode) throw createError({ statusCode: 400, statusMessage: 'Street, city and postal code are required' })
  if (terminalAddressNeedsState(clinic.country) && !state) {
    throw createError({ statusCode: 400, statusMessage: clinic.country === 'US' ? 'The state is required' : 'The province is required' })
  }

  const { account, stripe, options } = await terminalStripeFor(event, teamMember.account_id)
  let location
  try {
    location = await stripe.terminal.locations.create(
      {
        display_name: clinic.name || account.name,
        address: { line1, city, postal_code: postalCode, country: clinic.country, ...(state ? { state } : {}) },
        metadata: { account_id: account.id, clinic_id: clinic.id },
      },
      options,
    )
  } catch (err: any) {
    // Stripe's own words: an address it cannot place, or an account that
    // cannot take card payments in person yet.
    throw createError({ statusCode: 400, statusMessage: err?.message ?? 'Stripe refused the location' })
  }

  // Apple's terms are accepted per Stripe account: a second clinic on the
  // same account has them already.
  const stripeAccount = terminalStripeAccountKey(account)
  const { data: accepted } = await service
    .from('stripe_terminal_locations')
    .select('apple_terms_accepted_at')
    .eq('account_id', account.id)
    .eq('stripe_account', stripeAccount)
    .not('apple_terms_accepted_at', 'is', null)
    .limit(1)
    .maybeSingle()
  const { error } = await service.from('stripe_terminal_locations').upsert(
    {
      account_id: account.id,
      clinic_id: clinic.id,
      stripe_account: stripeAccount,
      location_id: location.id,
      livemode: location.livemode,
      apple_terms_accepted_at: accepted?.apple_terms_accepted_at ?? null,
      created_by: teamMember.id,
    },
    { onConflict: 'clinic_id' },
  )
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return { enabled: true, locationId: location.id, livemode: location.livemode }
})
