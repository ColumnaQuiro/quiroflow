import { GOOGLE_ADS_STATE_COOKIE, googleAdsConfigured, googleAdsConsentUrl, googleAdsState } from '~/server/utils/googleAds'

// Starts connecting the clinic's Google Ads: the URL of Google's consent
// screen, which the page then sends the browser to. Returned rather than
// redirected to, because this call carries the staff session as a header.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  if (!googleAdsConfigured()) throw createError({ statusCode: 501, statusMessage: 'Google Ads is not configured on this deployment.' })
  setHeader(event, 'Cache-Control', 'no-store')
  const state = googleAdsState(teamMember.account_id)
  setCookie(event, GOOGLE_ADS_STATE_COOKIE, state, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 900, path: '/' })
  return { url: googleAdsConsentUrl(getRequestURL(event).origin, state) }
})
