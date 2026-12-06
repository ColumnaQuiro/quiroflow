// Reports › Leads (pages/reports/leads.vue): how many leads came in, from
// where, what they cost and how many became patients.
//
// Counted the way the Growth dashboard counts, so the two screens agree:
// the funnel from leadReach (utils/leadReach.ts), the channel as the text
// before "·" in the lead's source (leadChannel), the show rate as those who
// came of the booked leads whose visit has come round, revenue as the lead's
// estimated value or the clinic's default.
//
// Two things are counted differently, on purpose, and the screen says so:
//
//   Cost per lead and per new patient divide by the leads of channels that
//   had spend, not by every lead. A walk-in or a web form cost nothing, and
//   counting them made ads look cheaper the more people found the clinic on
//   their own.
//
// Spend is recorded by month (channel_spend), so a period counts every month
// it touches, whole -- as the Reports metrics do (spendIn, reportMetrics.ts).
// Meta's is read for the same months, per ad set, so each campaign gets its
// own share (server/api/reports/leads-ad-spend.get.ts); without the
// connection, Meta's monthly figure stands.
//
// Ad spend belongs to the whole account. With a clinic, a person or a stage
// chosen, the leads narrow and the spend cannot, so the money figures are
// withheld rather than divided by the wrong number.

import { LEAD_FUNNEL_STAGES, type LeadFunnelStage } from './leadReach'
import { leadChannel, type SpendRow } from './reportMetrics'

export const META_ADS_CHANNEL = 'Meta Ads'

export interface LeadsReportLead {
  id: string
  /** created_at, ms */
  at: number
  name: string
  stage: string
  furthestStage: string | null
  source: string | null
  clinicId: string | null
  ownerId: string | null
  /** The AI receptionist has been on it (leads.ai_state other than 'none'). */
  aiHandled: boolean
  estimatedValueCents: number | null
  campaign: string | null
  adSet: string | null
  reached: Record<LeadFunnelStage, boolean>
  /** A booked visit whose day has come round, for the show rate. */
  appointmentDue: boolean
  firstContactAt: number | null
  firstAppointmentAt: number | null
  firstAppointmentAttended: boolean | null
}

/** One Meta ad set's spend over the report's days. */
export interface AdSetSpend {
  campaign: string
  adSet: string
  amountCents: number
}

/** '' means everything. ownerId also takes 'ai' and 'none'; stage is leads.stage, where the lead sits now. */
export interface LeadsReportFilters {
  clinicId: string
  channel: string
  campaign: string
  ownerId: string
  stage: string
}

export const NO_FILTERS: LeadsReportFilters = { clinicId: '', channel: '', campaign: '', ownerId: '', stage: '' }

export interface LeadsReportInput {
  leads: LeadsReportLead[]
  /** channel_spend rows, one per channel and month. */
  monthlySpend: SpendRow[]
  /** Meta spend over the months the period touches, or null when it could not be read. */
  metaSpend: AdSetSpend[] | null
  /** The period's first and last day, yyyy-mm-dd, both included. */
  fromDay: string
  toDay: string
  defaultValueCents: number | null
  filters: LeadsReportFilters
  /** ms; for the age of the oldest lead nobody has written to. */
  now: number
}

export interface LeadsFigures {
  leads: number
  /** null: no spend recorded, or the filters make it unknowable. */
  spendCents: number | null
  /** Leads of channels that had spend in the period. */
  paidLeads: number
  costPerLeadCents: number | null
  converted: number
  paidConverted: number
  costPerNewPatientCents: number | null
  contacted: number
  revenueCents: number
  paidRevenueCents: number
  roas: number | null
  booked: number
  showed: number
  /** % of the booked leads whose visit has come round, or null. */
  showRate: number | null
}

export interface LeadsChannelRow extends LeadsFigures {
  channel: string
  /** Where its spend came from: Meta read for the days, a monthly figure, or none. */
  spendFrom: 'meta' | 'monthly' | null
}

export interface LeadsCampaignRow {
  channel: string
  campaign: string
  adSet: string
  spendCents: number | null
  leads: number
  costPerLeadCents: number | null
  booked: number
  converted: number
  costPerNewPatientCents: number | null
}

export interface LeadsBucket {
  /** yyyy-mm-dd, first and last day of the bucket (inside the period). */
  from: string
  to: string
  leads: number
  booked: number
}

export type LeadListFilter = 'uncontacted' | 'no_appointment' | 'booked' | 'patient' | 'lost'

export interface LeadsReport {
  totals: LeadsFigures
  /** Why the money figures are blank under the filters chosen, if they are. */
  spendWithheld: 'clinic' | 'owner' | 'stage' | null
  funnel: { stage: LeadFunnelStage; count: number }[]
  lost: number
  uncontacted: number
  /** created_at of the oldest lead still not written to, ms. */
  oldestUncontactedAt: number | null
  channels: LeadsChannelRow[]
  campaigns: LeadsCampaignRow[]
  /** Leads with no campaign recorded, which the campaign table leaves out. */
  withoutCampaign: number
  buckets: LeadsBucket[]
  bucketBy: 'week' | 'month'
  /** The leads under the filters, newest first. */
  rows: LeadsReportLead[]
  /** Channels, campaigns and people present in the period, for the filters. */
  options: { channels: string[]; campaigns: string[] }
}

const DAY_MS = 86_400_000

/** yyyy-mm-dd → whole days since the epoch, ignoring time zones. */
function dayNumber(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY_MS
}
function dayString(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10)
}
/** The local calendar day of an instant, yyyy-mm-dd. */
export function localDayOf(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The first day of the period's first month and the last day of its last. */
export function monthsCovered(fromDay: string, toDay: string): { fromDay: string; toDay: string } {
  const y = Number(toDay.slice(0, 4))
  const m = Number(toDay.slice(5, 7))
  return { fromDay: `${fromDay.slice(0, 8)}01`, toDay: dayString(Date.UTC(y, m, 0) / DAY_MS) }
}

/**
 * Spend per channel over every month the period touches, whole: spend is
 * recorded by month, and a share by days would be a figure nobody entered.
 */
export function spendInPeriod(rows: SpendRow[], fromDay: string, toDay: string): Map<string, number> {
  const first = fromDay.slice(0, 7)
  const last = toDay.slice(0, 7)
  const out = new Map<string, number>()
  for (const r of rows) {
    const month = r.period_month.slice(0, 7)
    if (month < first || month > last) continue
    out.set(r.channel, (out.get(r.channel) ?? 0) + r.amount_cents)
  }
  return out
}

/** The period of the same length just before this one, for the comparison. */
export function previousPeriod(fromDay: string, toDay: string): { fromDay: string; toDay: string } {
  const from = dayNumber(fromDay)
  const to = dayNumber(toDay)
  // A whole calendar month compares with the whole month before it.
  const isWholeMonth = fromDay.endsWith('-01') && dayString(to + 1).endsWith('-01')
  if (isWholeMonth) {
    const prevEnd = from - 1
    const prevStart = dayNumber(dayString(prevEnd).slice(0, 8) + '01')
    return { fromDay: dayString(prevStart), toDay: dayString(prevEnd) }
  }
  const length = to - from + 1
  return { fromDay: dayString(from - length), toDay: dayString(from - 1) }
}

export function leadMatches(l: LeadsReportLead, f: LeadsReportFilters): boolean {
  if (f.clinicId && l.clinicId !== f.clinicId) return false
  if (f.channel && leadChannel(l.source) !== f.channel) return false
  if (f.campaign && l.campaign !== f.campaign) return false
  if (f.stage && l.stage !== f.stage) return false
  if (f.ownerId === 'ai') return !l.ownerId && l.aiHandled
  if (f.ownerId === 'none') return !l.ownerId && !l.aiHandled
  if (f.ownerId && l.ownerId !== f.ownerId) return false
  return true
}

export function leadInList(l: LeadsReportLead, filter: LeadListFilter): boolean {
  const closed = l.stage === 'lost' || l.furthestStage === 'converted'
  switch (filter) {
    case 'uncontacted':
      return !l.reached.contacted && !closed
    case 'no_appointment':
      return l.reached.contacted && !l.reached.booked && !closed
    case 'booked':
      return l.reached.booked
    case 'patient':
      return l.furthestStage === 'converted'
    case 'lost':
      return l.stage === 'lost'
  }
}

function figures(leads: LeadsReportLead[], spendCents: number | null, paid: (l: LeadsReportLead) => boolean, defaultValueCents: number | null): LeadsFigures {
  const value = (l: LeadsReportLead) => l.estimatedValueCents ?? defaultValueCents ?? 0
  const converted = leads.filter((l) => l.furthestStage === 'converted')
  const paidLeads = leads.filter(paid)
  const paidConverted = converted.filter(paid)
  const booked = leads.filter((l) => l.reached.booked)
  const due = booked.filter((l) => l.appointmentDue)
  const showedDue = due.filter((l) => l.reached.showed).length
  const spend = spendCents !== null && spendCents > 0 ? spendCents : null
  const paidRevenueCents = paidConverted.reduce((s, l) => s + value(l), 0)
  return {
    leads: leads.length,
    spendCents: spend,
    paidLeads: paidLeads.length,
    costPerLeadCents: spend !== null && paidLeads.length > 0 ? Math.round(spend / paidLeads.length) : null,
    converted: converted.length,
    paidConverted: paidConverted.length,
    costPerNewPatientCents: spend !== null && paidConverted.length > 0 ? Math.round(spend / paidConverted.length) : null,
    contacted: leads.filter((l) => l.reached.contacted).length,
    revenueCents: converted.reduce((s, l) => s + value(l), 0),
    paidRevenueCents,
    roas: spend !== null ? paidRevenueCents / spend : null,
    booked: booked.length,
    showed: leads.filter((l) => l.reached.showed).length,
    showRate: due.length === 0 ? null : Math.round((showedDue / due.length) * 100),
  }
}

export function leadsReport(input: LeadsReportInput): LeadsReport {
  const { filters: f } = input
  const leads = input.leads.filter((l) => leadMatches(l, f)).sort((a, b) => b.at - a.at)
  const spendWithheld = f.clinicId ? 'clinic' : f.ownerId ? 'owner' : f.stage ? 'stage' : null

  // Spend per channel over the period. Meta's own reading replaces the
  // monthly Meta figure when there is one.
  const byChannel = spendInPeriod(input.monthlySpend, input.fromDay, input.toDay)
  const spendFrom = new Map<string, 'meta' | 'monthly'>([...byChannel.keys()].map((c) => [c, 'monthly' as const]))
  if (input.metaSpend) {
    byChannel.set(META_ADS_CHANNEL, input.metaSpend.reduce((s, r) => s + r.amountCents, 0))
    spendFrom.set(META_ADS_CHANNEL, 'meta')
  }
  const campaignSpend = (campaign: string, adSet?: string) =>
    input.metaSpend ? input.metaSpend.filter((r) => r.campaign === campaign && (adSet === undefined || r.adSet === adSet)).reduce((s, r) => s + r.amountCents, 0) : null

  const paidChannels = new Set([...byChannel].filter(([, cents]) => cents > 0).map(([c]) => c))
  const paid = (l: LeadsReportLead) => paidChannels.has(leadChannel(l.source))

  let totalSpend: number | null
  if (spendWithheld) totalSpend = null
  else if (f.campaign) totalSpend = campaignSpend(f.campaign)
  else if (f.channel) totalSpend = byChannel.get(f.channel) ?? null
  else totalSpend = [...byChannel.values()].reduce((s, c) => s + c, 0)

  const totals = figures(leads, totalSpend, paid, input.defaultValueCents)

  // Channels: every one with leads, and any with spend and no leads -- money
  // spent for nothing is the row most worth seeing.
  const channelNames = new Set(leads.map((l) => leadChannel(l.source)))
  if (!spendWithheld && !f.campaign) for (const [c, cents] of byChannel) if (cents > 0 && (!f.channel || c === f.channel)) channelNames.add(c)
  const channels: LeadsChannelRow[] = [...channelNames]
    .map((channel) => {
      const mine = leads.filter((l) => leadChannel(l.source) === channel)
      const spend = spendWithheld || f.campaign ? null : (byChannel.get(channel) ?? null)
      return { channel, spendFrom: spend ? (spendFrom.get(channel) ?? null) : null, ...figures(mine, spend, () => true, input.defaultValueCents) }
    })
    .sort((a, b) => (b.spendCents ?? -1) - (a.spendCents ?? -1) || b.leads - a.leads)

  // Campaign · ad set, from what each lead came in with; Meta's spend matched
  // by name. Ad sets Meta charged for that brought nobody are listed too.
  const groups = new Map<string, LeadsCampaignRow & { mine: LeadsReportLead[] }>()
  let withoutCampaign = 0
  for (const l of leads) {
    if (!l.campaign) {
      withoutCampaign++
      continue
    }
    const channel = leadChannel(l.source)
    const key = `${channel}\u0000${l.campaign}\u0000${l.adSet ?? ''}`
    let g = groups.get(key)
    if (!g) {
      g = { channel, campaign: l.campaign, adSet: l.adSet ?? '', spendCents: null, leads: 0, costPerLeadCents: null, booked: 0, converted: 0, costPerNewPatientCents: null, mine: [] }
      groups.set(key, g)
    }
    g.mine.push(l)
  }
  if (input.metaSpend && !spendWithheld && (!f.channel || f.channel === META_ADS_CHANNEL)) {
    for (const r of input.metaSpend) {
      if (r.amountCents <= 0 || (f.campaign && r.campaign !== f.campaign)) continue
      const key = `${META_ADS_CHANNEL}\u0000${r.campaign}\u0000${r.adSet}`
      if (!groups.has(key)) groups.set(key, { channel: META_ADS_CHANNEL, campaign: r.campaign, adSet: r.adSet, spendCents: null, leads: 0, costPerLeadCents: null, booked: 0, converted: 0, costPerNewPatientCents: null, mine: [] })
    }
  }
  const campaigns: LeadsCampaignRow[] = [...groups.values()]
    .map(({ mine, ...g }) => {
      const spend = !spendWithheld && g.channel === META_ADS_CHANNEL ? campaignSpend(g.campaign, g.adSet) : null
      const s = spend && spend > 0 ? spend : null
      const converted = mine.filter((l) => l.furthestStage === 'converted').length
      return {
        ...g,
        spendCents: s,
        leads: mine.length,
        costPerLeadCents: s !== null && mine.length > 0 ? Math.round(s / mine.length) : null,
        booked: mine.filter((l) => l.reached.booked).length,
        converted,
        costPerNewPatientCents: s !== null && converted > 0 ? Math.round(s / converted) : null,
      }
    })
    .sort((a, b) => b.leads - a.leads || (b.spendCents ?? 0) - (a.spendCents ?? 0))

  // By week from the period's first day, or by calendar month past ~3 months.
  const from = dayNumber(input.fromDay)
  const to = dayNumber(input.toDay)
  const bucketBy = to - from + 1 > 92 ? 'month' : 'week'
  const buckets: LeadsBucket[] = []
  if (bucketBy === 'week') {
    for (let d = from; d <= to; d += 7) buckets.push({ from: dayString(d), to: dayString(Math.min(d + 6, to)), leads: 0, booked: 0 })
  } else {
    let d = from
    while (d <= to) {
      const s = dayString(d)
      const end = Math.min(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 0) / DAY_MS, to)
      buckets.push({ from: s, to: dayString(end), leads: 0, booked: 0 })
      d = end + 1
    }
  }
  for (const l of leads) {
    const day = localDayOf(l.at)
    const b = buckets.find((x) => day >= x.from && day <= x.to)
    if (!b) continue
    b.leads++
    if (l.reached.booked) b.booked++
  }

  const uncontactedLeads = leads.filter((l) => leadInList(l, 'uncontacted'))

  // Filter options come from the whole period, not the filtered leads, so
  // choosing one channel does not empty the channel list.
  const all = input.leads
  return {
    totals,
    spendWithheld,
    funnel: LEAD_FUNNEL_STAGES.map((stage) => ({ stage, count: leads.filter((l) => l.reached[stage]).length })),
    lost: leads.filter((l) => l.stage === 'lost').length,
    uncontacted: uncontactedLeads.length,
    oldestUncontactedAt: uncontactedLeads.length ? Math.min(...uncontactedLeads.map((l) => l.at)) : null,
    channels,
    campaigns,
    withoutCampaign,
    buckets,
    bucketBy,
    rows: leads,
    options: {
      channels: [...new Set([...all.map((l) => leadChannel(l.source)), ...paidChannels])].sort((a, b) => a.localeCompare(b, 'es')),
      campaigns: [...new Set(all.map((l) => l.campaign).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'es')),
    },
  }
}

/** Percentage change from `before` to `now`, rounded, or null when it means nothing. */
export function changePct(now: number | null, before: number | null): number | null {
  if (now === null || before === null || before === 0) return null
  return Math.round(((now - before) / before) * 100)
}
