import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { googleAdsAccessToken, googleAdsFailure, listGoogleAdsAccounts } from '~/server/utils/googleAds'

// The ad accounts the connected Google user can read, to choose the clinic's from.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const service = serverSupabaseServiceRole<Database>(event)
  let accounts
  try {
    const token = await googleAdsAccessToken(service, teamMember.account_id)
    accounts = token ? await listGoogleAdsAccounts(token) : null
  } catch (err) {
    throw googleAdsFailure('could not list the ad accounts', err)
  }
  if (!accounts) throw createError({ statusCode: 400, statusMessage: 'Connect Google Ads first.' })
  return { accounts: accounts.map(({ customerId, name, currency }) => ({ customerId, name, currency })) }
})
