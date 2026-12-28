// What the Google Ads API answers, read into what QuiroFlow keeps. No network
// here (server/utils/googleAds.ts makes the calls), so it can be tested as is.
//
// The REST API writes every 64-bit number as a string ("costMicros":
// "158570000") and leaves a field out when it has no value.

/** Spelled exactly as growthChannelOf derives it from a lead's source ("Google Ads · brand"), or spend would match no leads. */
export const GOOGLE_ADS_CHANNEL = 'Google Ads'

export interface GoogleAdsAccount {
  /** Ten digits, no dashes. */
  customerId: string
  /** The manager account it was reached through, or null when this Google user has it directly. */
  loginCustomerId: string | null
  name: string | null
  currency: string | null
}

export interface GoogleAdsMonth {
  amountCents: number
  /** What Google counts as conversions. Not always whole: credit can be split between clicks. */
  conversions: number
  currency: string
}

/** Why Google refused, in the terms the settings panel has words for. */
export type GoogleAdsProblem = 'reconnect' | 'not_approved' | 'no_access' | 'quota' | 'other'

interface CustomerClientRow {
  customerClient?: { id?: string | number; descriptiveName?: string; currencyCode?: string; manager?: boolean; status?: string }
}

/** "123-456-7890" or "customers/1234567890" -> "1234567890"; anything else is null. */
export function googleAdsCustomerId(value: unknown): string | null {
  const digits = String(value ?? '').replace(/^customers\//, '').replace(/-/g, '')
  return /^\d{10}$/.test(digits) ? digits : null
}

/** As Google shows it: "1234567890" -> "123-456-7890". */
export function formatGoogleAdsCustomerId(id: string): string {
  return id.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3')
}

/**
 * The accounts that can hold ads, out of every hierarchy this Google user
 * reaches. Managers are left out: they have no spend of their own. An account
 * reached both directly and through a manager is kept as direct, which goes on
 * working if the agency is ever removed.
 */
export function googleAdsAccounts(hierarchies: { rootId: string; rows: CustomerClientRow[] }[]): GoogleAdsAccount[] {
  const found = new Map<string, GoogleAdsAccount>()
  for (const { rootId, rows } of hierarchies) {
    for (const { customerClient: c } of rows) {
      const customerId = googleAdsCustomerId(c?.id)
      if (!c || !customerId || c.manager || (c.status && c.status !== 'ENABLED')) continue
      const direct = customerId === rootId
      if (found.has(customerId) && !direct) continue
      found.set(customerId, { customerId, loginCustomerId: direct ? null : rootId, name: c.descriptiveName || null, currency: c.currencyCode || null })
    }
  }
  return [...found.values()].sort((a, b) => (a.name ?? a.customerId).localeCompare(b.name ?? b.customerId))
}

/** First and last day of "2026-12", for a query's BETWEEN. */
export function monthDays(month: string): { since: string; until: string } {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return { since: `${month}-01`, until: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
}

interface MonthRow {
  customer?: { currencyCode?: string }
  metrics?: { costMicros?: string | number; conversions?: number }
}

/** One month's figures, or null when Google sent no row at all: not the same as nothing spent. */
export function googleAdsMonth(rows: MonthRow[]): GoogleAdsMonth | null {
  if (rows.length === 0) return null
  let micros = 0
  let conversions = 0
  for (const row of rows) {
    micros += Number(row.metrics?.costMicros ?? 0)
    conversions += Number(row.metrics?.conversions ?? 0)
  }
  if (!Number.isFinite(micros) || !Number.isFinite(conversions)) return null
  // Micros are millionths of the currency, so ten thousand of them to a cent.
  return { amountCents: Math.round(micros / 10_000), conversions: Math.round(conversions * 100) / 100, currency: rows[0]!.customer?.currencyCode ?? '' }
}

/** Google's refusal: which kind it is, and its own sentence for the log. */
export function googleAdsProblem(err: any): { problem: GoogleAdsProblem; detail: string } {
  const body = err?.data
  // The token endpoint: { error: 'invalid_grant', error_description }.
  if (body?.error === 'invalid_grant') return { problem: 'reconnect', detail: body.error_description ?? 'invalid_grant' }

  const status = err?.status ?? err?.statusCode ?? err?.response?.status
  const failures = (body?.error?.details ?? []).flatMap((d: any) => d?.errors ?? []) as { errorCode?: Record<string, string>; message?: string }[]
  const codes = failures.flatMap((f) => Object.values(f.errorCode ?? {}))
  const detail = failures[0]?.message ?? body?.error?.message ?? body?.error_description ?? err?.message ?? 'Unknown error'

  // The Google Cloud project has not been given access to live ad accounts:
  // nothing the clinic can do, and it must not read as their mistake.
  if (codes.some((c) => c === 'CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION' || c === 'DEVELOPER_TOKEN_NOT_APPROVED')) return { problem: 'not_approved', detail }
  if (codes.some((c) => c === 'NOT_ADS_USER' || c === 'USER_PERMISSION_DENIED' || c === 'CUSTOMER_NOT_ENABLED')) return { problem: 'no_access', detail }
  if (status === 401) return { problem: 'reconnect', detail }
  if (status === 429) return { problem: 'quota', detail }
  if (status === 403) return { problem: 'no_access', detail }
  return { problem: 'other', detail }
}
