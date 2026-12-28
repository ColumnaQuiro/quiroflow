import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { accountCurrency } from '~/server/utils/accountMoney'
import { requireGrowth } from '~/server/utils/requireGrowth'
import { fetchGoogleAdsMonth, googleAdsAccessToken, googleAdsFailure } from '~/server/utils/googleAds'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf } from '~/utils/clinicClock'
import { GOOGLE_ADS_CHANNEL } from '~/utils/googleAds'

// Reads a month of Google Ads in: what it cost, and the conversions Google
// counted. Google's twin of sync-ad-spend.post.ts, writing the same
// channel_spend row the manual form writes.
//
// `quiet` is the dashboard reading it in as it loads, where not being
// connected is the usual answer and not an error.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireGrowth(event)
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)
  const body = await readBody<{ month?: string; quiet?: boolean } | null>(event).catch(() => null)

  const current = clinicDateOf(new Date(), DEFAULT_CLINIC_TIMEZONE).slice(0, 7)
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(body?.month ?? '') ? body!.month! : current
  const periodMonth = `${month}-01`

  const [{ data: account }, { data: stored }] = await Promise.all([
    service.from('accounts').select('google_ads_customer_id, google_ads_login_customer_id').eq('id', accountId).maybeSingle(),
    service.from('channel_spend').select('amount_cents, conversions, source').eq('account_id', accountId).eq('channel', GOOGLE_ADS_CHANNEL).eq('period_month', periodMonth).maybeSingle(),
  ])

  const notConnected = () => {
    if (body?.quiet) return { imported: false as const, reason: 'not_connected' as const }
    throw createError({ statusCode: 400, statusMessage: 'Google Ads is not connected.' })
  }
  if (!account?.google_ads_customer_id) return notConnected()
  // A closed month somebody typed in keeps their figure: they may know what
  // Google does not, such as a campaign paid with a promotional credit, and
  // looking at the month should not change it.
  if (body?.quiet && month < current && stored?.source === 'manual') return { imported: false as const, reason: 'typed_in' as const }

  let read
  try {
    const token = await googleAdsAccessToken(service, accountId)
    if (!token) return notConnected()
    read = await fetchGoogleAdsMonth(token, { customerId: account.google_ads_customer_id, loginCustomerId: account.google_ads_login_customer_id }, month)
  } catch (err: any) {
    if (err?.statusCode === 400 && !err?.data) throw err
    throw googleAdsFailure('could not read the month', err)
  }

  // Nothing at all that month. Not written as zero, which would be a claim,
  // unless it corrects a figure read earlier.
  if (!read || (read.amountCents === 0 && read.conversions === 0 && !stored)) return { imported: false as const, reason: 'no_delivery' as const }

  // channel_spend has no currency beside the amount: it is the clinic's own.
  // Another one is refused, not converted; a conversion needs a rate and a date.
  if (read.currency && read.currency !== (await accountCurrency(service, accountId))) {
    if (body?.quiet) return { imported: false as const, reason: 'currency' as const }
    throw createError({ statusCode: 400, statusMessage: `That ad account bills in ${read.currency}.`, data: { problem: 'currency', currency: read.currency } })
  }

  const { error } = await service.from('channel_spend').upsert(
    {
      account_id: accountId,
      channel: GOOGLE_ADS_CHANNEL,
      period_month: periodMonth,
      amount_cents: read.amountCents,
      conversions: read.conversions,
      source: 'google_ads',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'account_id,channel,period_month' },
  )
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  const changed = stored?.amount_cents !== read.amountCents || Number(stored?.conversions ?? NaN) !== read.conversions
  return { imported: true as const, changed, amountCents: read.amountCents, conversions: read.conversions }
})
