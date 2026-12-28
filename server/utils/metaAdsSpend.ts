// Reading what a clinic spent on Meta ads in a month.
//
// Reading only. Nothing in this app writes to Meta Ads, and the token asked
// for is ads_read for that reason -- a token that can only look is a token
// that cannot cost anybody money if it leaks.

// Read per call from runtime config (NUXT_META_GRAPH_BASE_URL), never a
// constant: tests point it at a local stub, and a hard-coded host kept every
// send made from here out of reach of the e2e suite.
const graphBase = (): string => useRuntimeConfig().metaGraphBaseUrl

export interface MetaAdSpend {
  /** In cents, to match channel_spend.amount_cents. */
  amountCents: number
  currency: string
  /** The leads Meta credits to the ads; null when it reports none, as for ads that are not after leads. */
  leads: number | null
}

/** One ad set's spend over a period, with the campaign it belongs to. */
export interface MetaAdSetSpend {
  campaign: string
  adSet: string
  amountCents: number
}

/**
 * Spend per ad set over exactly the days given (yyyy-mm-dd, both included),
 * for Reports › Leads: a lead from a Meta form carries its campaign and ad
 * set names (lead_attribution.campaign / audience, server/utils/metaLeadAds.ts),
 * so spend at this level gives each one its own cost per lead.
 *
 * The same ads_read token as the monthly figure; nothing is stored. Ad sets
 * that delivered nothing are absent, as Meta leaves them out.
 */
export async function fetchMetaAdSetSpend(adAccountId: string, accessToken: string, since: string, until: string): Promise<{ currency: string; rows: MetaAdSetSpend[] }> {
  const actId = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`

  const account = await $fetch<{ currency?: string }>(`${graphBase()}/${actId}`, {
    query: { fields: 'currency', access_token: accessToken },
    timeout: 10_000,
  })

  type Page = { data?: { campaign_name?: string; adset_name?: string; spend?: string }[]; paging?: { next?: string } }
  const rows: MetaAdSetSpend[] = []
  let page = await $fetch<Page>(`${graphBase()}/${actId}/insights`, {
    query: {
      fields: 'campaign_name,adset_name,spend',
      level: 'adset',
      time_range: JSON.stringify({ since, until }),
      limit: 500,
      access_token: accessToken,
    },
    timeout: 15_000,
  })
  // A clinic runs a handful of ad sets; the cap is only there so a paging
  // loop Meta never ends cannot hold the request open.
  for (let pages = 0; pages < 10; pages++) {
    for (const r of page.data ?? []) {
      const amount = Number(r.spend)
      if (!Number.isFinite(amount) || amount < 0) continue
      rows.push({ campaign: r.campaign_name ?? '', adSet: r.adset_name ?? '', amountCents: Math.round(amount * 100) })
    }
    if (!page.paging?.next) break
    page = await $fetch<Page>(page.paging.next, { timeout: 15_000 })
  }

  return { currency: account.currency ?? '', rows }
}

/** First and last day of the month containing `date`, as Meta wants them. */
export function monthRange(date: Date): { since: string; until: string } {
  const since = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
  const until = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
  return { since: since.toISOString().slice(0, 10), until: until.toISOString().slice(0, 10) }
}

/**
 * Account-level spend for one month.
 *
 * The currency comes back with it and is the caller's problem to check, not
 * something to convert here. channel_spend holds an integer with no currency
 * beside it, so a ZAR figure written into a euro column is not a rounding
 * error -- it is a number that is wrong by a factor of twenty and looks
 * completely ordinary.
 */
export async function fetchMetaAdSpend(adAccountId: string, accessToken: string, month: Date): Promise<MetaAdSpend | null> {
  // Tolerate the id being pasted with or without Meta's own prefix. It is
  // shown as "act_123" in their UI and stored as "123" in their API docs, so
  // whichever an owner copies, one of them would otherwise 400.
  const actId = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`
  const { since, until } = monthRange(month)

  const account = await $fetch<{ currency?: string }>(`${graphBase()}/${actId}`, {
    query: { fields: 'currency', access_token: accessToken },
    timeout: 10_000,
  })

  const insights = await $fetch<{ data?: { spend?: string; actions?: { action_type?: string; value?: string }[] }[] }>(`${graphBase()}/${actId}/insights`, {
    query: {
      fields: 'spend,actions',
      level: 'account',
      time_range: JSON.stringify({ since, until }),
      access_token: accessToken,
    },
    timeout: 15_000,
  })

  const raw = insights.data?.[0]?.spend
  // No row at all means no delivery in that month -- not an error, and not
  // zero either. Zero would be written as "we spent nothing", which is a
  // claim; null lets the caller decide.
  if (raw === undefined) return null

  const amount = Number(raw)
  if (!Number.isFinite(amount) || amount < 0) return null

  // 'lead' is Meta's own total: its forms plus the pixel's lead events.
  const leads = Number(insights.data?.[0]?.actions?.find((a) => a.action_type === 'lead')?.value ?? NaN)

  return {
    leads: Number.isFinite(leads) ? leads : null,
    // Meta returns a decimal string in the account currency. Rounded rather
    // than truncated so a month of 1,479.995 does not become 1,479.99.
    amountCents: Math.round(amount * 100),
    currency: account.currency ?? '',
  }
}
