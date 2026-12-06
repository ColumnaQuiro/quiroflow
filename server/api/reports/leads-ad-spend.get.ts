import { requireGrowthReport } from '~/server/utils/requireGrowth'
import { fetchMetaAdSetSpend, type MetaAdSetSpend } from '~/server/utils/metaAdsSpend'

// Meta ad spend for Reports › Leads (pages/reports/leads.vue): per ad set,
// so each campaign gets its own cost per lead. The page asks for the whole
// months its period touches, as it counts every other channel's spend.
//
// Read, never stored: channel_spend keeps its one figure per month, which
// the Growth dashboard and the Google side of this report still use.
//
// Answers rather than throws when Meta cannot be read -- the report is still
// right without it, falling back to the monthly figure, and says so. Not
// connected is the usual case and not an error at all.

type Answer =
  | { connected: false }
  | { connected: true; rows: MetaAdSetSpend[] }
  | { connected: true; rows: null; problem: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/

export default defineEventHandler(async (event): Promise<Answer> => {
  const { supabase, teamMember } = await requireGrowthReport(event)
  const { from, to } = getQuery(event) as { from?: string; to?: string }
  if (!from || !to || !DAY.test(from) || !DAY.test(to) || from > to) {
    throw createError({ statusCode: 400, statusMessage: 'from and to are days, yyyy-mm-dd, from first.' })
  }

  const { data: account } = await supabase
    .from('accounts')
    .select('meta_ads_account_id, meta_ads_access_token')
    .eq('id', teamMember.account_id)
    .maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)

  const adAccountId = account?.meta_ads_account_id?.trim()
  const token = account?.meta_ads_access_token?.trim()
  if (!adAccountId || !token) return { connected: false }

  try {
    const spend = await fetchMetaAdSetSpend(adAccountId, token, from, to)
    // Euros only, as channel_spend: a figure in another currency beside euro
    // leads would be wrong by the exchange rate and look ordinary.
    if (spend.currency && spend.currency !== 'EUR') {
      return { connected: true, rows: null, problem: `currency:${spend.currency}` }
    }
    return { connected: true, rows: spend.rows }
  } catch (err: any) {
    const detail = err?.data?.error?.message ?? err?.message ?? 'Unknown error'
    console.error('[reports/leads-ad-spend] Meta Ads read failed:', detail)
    return { connected: true, rows: null, problem: detail }
  }
})
