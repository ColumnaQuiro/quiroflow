import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { setAccountSecret } from '~/server/utils/accountSecrets'
import { GOOGLE_ADS_STATE_COOKIE, exchangeGoogleAdsCode, readGoogleAdsState } from '~/server/utils/googleAds'
import { googleAdsProblem } from '~/utils/googleAds'

// Where Google sends the browser back after consent. No staff session comes
// with it: which clinic this is for is read from the signed state, and only
// when this same browser started it (googleAds.ts).
//
// Only the token is stored here. Which ad account is the clinic's is chosen
// next, in the panel this returns to: a Google user can reach several.
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const cookie = getCookie(event, GOOGLE_ADS_STATE_COOKIE)
  deleteCookie(event, GOOGLE_ADS_STATE_COOKIE, { path: '/' })
  const back = (outcome: string) => sendRedirect(event, `/settings/integrations?open=googleAds&google=${outcome}`)

  if (query.error) return back('declined')
  const accountId = typeof query.state === 'string' ? readGoogleAdsState(query.state, cookie) : null
  if (!accountId) return back('expired')
  if (typeof query.code !== 'string' || !query.code) return back('failed')

  let refreshToken: string | null
  try {
    refreshToken = await exchangeGoogleAdsCode(getRequestURL(event).origin, query.code)
  } catch (err) {
    console.error(`[google-ads] could not exchange the code for account ${accountId}:`, googleAdsProblem(err).detail)
    return back('failed')
  }
  if (!refreshToken) return back('failed')

  const service = serverSupabaseServiceRole<Database>(event)
  // The account first: this may be another Google user, and a new token beside
  // the old account would read the wrong one or nothing.
  const { error } = await service.from('accounts').update({ google_ads_customer_id: null, google_ads_login_customer_id: null, google_ads_account_name: null, google_ads_currency: null }).eq('id', accountId)
  if (error) {
    console.error(`[google-ads] could not clear the ad account of ${accountId}:`, error.message)
    return back('failed')
  }
  await setAccountSecret(service, accountId, 'google_ads_refresh_token', refreshToken)
  return back('choose')
})
