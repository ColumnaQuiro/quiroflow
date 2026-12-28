import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { googleAdsAccessToken, googleAdsFailure, listGoogleAdsAccounts } from '~/server/utils/googleAds'
import { googleAdsCustomerId } from '~/utils/googleAds'

// Chooses which ad account is the clinic's. Checked against Google's own list
// rather than taken on trust, which is also where the manager account it is
// reached through comes from.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const wanted = googleAdsCustomerId((await readBody<{ customerId?: string }>(event))?.customerId)
  if (!wanted) throw createError({ statusCode: 400, statusMessage: 'customerId is required' })

  const service = serverSupabaseServiceRole<Database>(event)
  let accounts
  try {
    const token = await googleAdsAccessToken(service, teamMember.account_id)
    accounts = token ? await listGoogleAdsAccounts(token) : null
  } catch (err) {
    throw googleAdsFailure('could not list the ad accounts', err)
  }
  if (!accounts) throw createError({ statusCode: 400, statusMessage: 'Connect Google Ads first.' })
  const chosen = accounts.find((a) => a.customerId === wanted)
  if (!chosen) throw createError({ statusCode: 404, statusMessage: 'That ad account is not one this Google user can read.' })

  const { error } = await service
    .from('accounts')
    .update({ google_ads_customer_id: chosen.customerId, google_ads_login_customer_id: chosen.loginCustomerId, google_ads_account_name: chosen.name, google_ads_currency: chosen.currency })
    .eq('id', teamMember.account_id)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return { customerId: chosen.customerId, name: chosen.name, currency: chosen.currency }
})
