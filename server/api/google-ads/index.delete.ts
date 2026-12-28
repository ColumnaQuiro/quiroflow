import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { deleteAccountSecret } from '~/server/utils/accountSecrets'

// Disconnects Google Ads: forgets the token and the ad account. What was
// already read stays in channel_spend; it was true when it was read.
//
// The permission is not revoked at Google: revoking one token there withdraws
// everything the same person granted this Google project, which could take the
// clinic's Google reviews down with it.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const service = serverSupabaseServiceRole<Database>(event)
  await deleteAccountSecret(service, teamMember.account_id, 'google_ads_refresh_token')
  const { error } = await service
    .from('accounts')
    .update({ google_ads_customer_id: null, google_ads_login_customer_id: null, google_ads_account_name: null, google_ads_currency: null })
    .eq('id', teamMember.account_id)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return { ok: true }
})
