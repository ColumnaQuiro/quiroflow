import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { googleBusinessConfigured } from '~/server/utils/googleBusiness'

// Where the clinic's Google Business Profile connection stands, for
// Settings › Integrations. Growth › Reputation reads the same columns through
// /api/growth/reputation, which carries every review with it; this is only
// the connection.
//
// Under the permission Reputation's own Google routes use, and not under the
// Growth entitlement: a clinic that connected Google and later dropped Growth
// still has a connection, and should be able to see that it does.
//
// `authorised` without `location` is a clinic that came back from Google's
// consent screen and never chose its listing: Google holds the permission,
// and nothing is being read.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const service = serverSupabaseServiceRole<Database>(event)
  const [{ data: account, error }, refreshToken] = await Promise.all([
    service.from('accounts').select('google_business_location, google_business_location_title, google_reviews_synced_at').eq('id', teamMember.account_id).maybeSingle(),
    getAccountSecret(service, teamMember.account_id, 'google_business_refresh_token'),
  ])
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return {
    configured: googleBusinessConfigured(),
    authorised: Boolean(refreshToken),
    location: account?.google_business_location ?? null,
    locationTitle: account?.google_business_location_title ?? null,
    syncedAt: account?.google_reviews_synced_at ?? null,
  }
})
