import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { accountCurrency } from '~/server/utils/accountMoney'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { checkGoogleAdsAccount, googleAdsAccessToken, googleAdsConfigured } from '~/server/utils/googleAds'
import { googleAdsProblem, type GoogleAdsProblem } from '~/utils/googleAds'

// Where the clinic's Google Ads connection stands, for Settings ›
// Integrations. Never the token. With ?live=1 it also asks Google whether the
// account can still be read, which is what finds a permission somebody has
// withdrawn before the Growth dashboard goes quiet.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const service = serverSupabaseServiceRole<Database>(event)
  const accountId = teamMember.account_id
  const [{ data: account, error }, refreshToken, clinicCurrency] = await Promise.all([
    service.from('accounts').select('google_ads_customer_id, google_ads_login_customer_id, google_ads_account_name, google_ads_currency').eq('id', accountId).maybeSingle(),
    getAccountSecret(service, accountId, 'google_ads_refresh_token'),
    accountCurrency(service, accountId),
  ])
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  const customerId = account?.google_ads_customer_id ?? null
  let problem: GoogleAdsProblem | null = null
  if (getQuery(event).live === '1' && refreshToken && customerId) {
    try {
      const token = await googleAdsAccessToken(service, accountId)
      if (token) await checkGoogleAdsAccount(token, { customerId, loginCustomerId: account?.google_ads_login_customer_id ?? null })
    } catch (err) {
      const refused = googleAdsProblem(err)
      problem = refused.problem
      console.error('[google-ads] the connection could not be checked:', refused.detail)
    }
  }
  return {
    configured: googleAdsConfigured(),
    authorised: Boolean(refreshToken),
    customerId,
    name: account?.google_ads_account_name ?? null,
    currency: account?.google_ads_currency ?? null,
    clinicCurrency,
    problem,
  }
})
