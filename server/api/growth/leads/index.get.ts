import { requireLeads } from '~/server/utils/requireGrowth'
import {
  CARDS_PER_STAGE,
  LEAD_STAGES,
  STAGE_TITLES,
  channelTag,
  formatLeadMoney,
  leadDefaultValueCents,
  timeInStage,
} from '~/server/utils/leads'
import { growthChannelOf } from '~/utils/growthDashboard'
import { accountCurrency } from '~/server/utils/accountMoney'

// The board, returned already grouped into its columns.
//
// Grouping happens here rather than in the page because the two numbers on a
// column header -- the stage total and its estimated value -- are aggregates
// over ALL leads in the stage, not over the cards returned. A stage holding
// 23 leads shows 23 and the sum of all 23, while rendering the first 25 cards
// and a "+N more". Computing that client-side would need every row.
//
// ?q= searches name, email and phone across EVERY lead, not just the cards a
// column draws. The search used to run in the browser over those cards alone,
// so a lead 51st in a stage of 185 could not be found from the board at all.
// The column totals stay the stage's, not the search's: they describe the
// pipeline, and a search should not make it look as if it had shrunk.
//
// ?expand=<stage>[,<stage>] draws every card in those stages ("+N more" is a
// button now), and ?expand=all every card everywhere, which the table view
// asks for -- a table is a list, and a list that stops at 25 per stage
// without saying so is the board's problem again.
//
// ?since= / ?until= (ISO instants) keep the leads that ARRIVED in that window
// -- the board's period dropdown, 30 days unless changed -- and ?channel=
// the ones from one channel (growthChannelOf, as Crecimiento names them).
// Unlike a search these do change the column totals and the estimated
// value: they say which pipeline is on screen. `channels` lists every
// channel there is, before either narrows anything, for the dropdown.
const PAGE = 1000

export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireLeads(event)
  const query = getQuery(event)
  const term = typeof query.q === 'string' ? query.q.trim().toLowerCase() : ''
  const termDigits = term.replace(/\D/g, '')
  const expand = typeof query.expand === 'string' ? query.expand : ''
  const expandAll = expand === 'all'
  const expanded = new Set(expand.split(',').filter(Boolean))
  const instant = (value: unknown) => {
    if (typeof value !== 'string' || !value) return null
    const ms = Date.parse(value)
    return Number.isNaN(ms) ? null : ms
  }
  const since = instant(query.since)
  const until = instant(query.until)
  const onlyChannel = typeof query.channel === 'string' && query.channel.trim() ? query.channel.trim() : null

  // One pass over the leads for this account. At clinic scale (hundreds of
  // leads) this is cheaper than seven per-stage round trips, and the totals
  // have to be exact rather than paged anyway. Read a page at a time: one
  // select stops at PostgREST's row limit (1,000) without an error, and every
  // total and search past it would have been quietly wrong.
  async function allLeads() {
    const out = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('leads')
        .select('id, full_name, email, phone, stage, channel, source, estimated_value_cents, ai_handling, stage_changed_at, created_at, patient_id')
        .eq('account_id', teamMember.account_id)
        .is('deleted_at', null)
        .order('stage_changed_at', { ascending: false })
        .order('id')
        .range(from, from + PAGE - 1)
      if (error) throw createError({ statusCode: 500, statusMessage: error.message })
      out.push(...(data ?? []))
      if (!data || data.length < PAGE) return out
    }
  }

  const [everyRow, defaultCents, currency] = await Promise.all([allLeads(), leadDefaultValueCents(supabase, teamMember.account_id), accountCurrency(supabase, teamMember.account_id)])
  // Values in the account's currency (accounts.region).
  const money = (cents: number | null) => formatLeadMoney(cents, currency)
  const channels = [...new Set(everyRow.map((lead) => growthChannelOf(lead.source)))].sort((a, b) => a.localeCompare(b))
  const rows = everyRow.filter((lead) => {
    const created = Date.parse(lead.created_at)
    if (since !== null && created < since) return false
    if (until !== null && created >= until) return false
    return onlyChannel === null || growthChannelOf(lead.source) === onlyChannel
  })

  // Phone by digits, so "617 94 83" finds 34617948363 however it was typed.
  // Three digits at least, or every number containing a "6" would match.
  const matches = (lead: { full_name: string; email: string | null; phone: string | null }) =>
    !term ||
    lead.full_name.toLowerCase().includes(term) ||
    (lead.email ?? '').toLowerCase().includes(term) ||
    (termDigits.length >= 3 && (lead.phone ?? '').replace(/\D/g, '').includes(termDigits))

  // A lead's own figure, else the account's default.
  const valueOf = (lead: { estimated_value_cents: number | null }) => lead.estimated_value_cents ?? defaultCents

  const now = Date.now()
  type LeadRow = NonNullable<typeof rows>[number]

  const byStage = new Map<string, LeadRow[]>(LEAD_STAGES.map((stage) => [stage, []]))
  // A stage outside the known list would be a check-constraint violation, so
  // this cannot silently drop rows -- but it also will not crash if one ever
  // slips in through a future migration.
  for (const row of rows ?? []) byStage.get(row.stage)?.push(row)

  const columns = LEAD_STAGES.map((stage) => {
    const all = byStage.get(stage) ?? []
    const valueCents = all.reduce((sum, lead) => sum + (valueOf(lead) ?? 0), 0)
    const found = all.filter(matches)
    const shown = expandAll || expanded.has(stage) ? found : found.slice(0, CARDS_PER_STAGE)

    return {
      key: stage,
      title: STAGE_TITLES[stage],
      count: all.length,
      // "est." on every stage, Converted included. It said "care plans" there,
      // but the figure is the same estimated value as everywhere else -- a
      // converted lead is a patient record, not a care plan sold.
      value: `${money(valueCents)} est.`,
      // The figure alone, so the browser words it in the reader's language.
      // `value` is kept for anything still reading the older shape.
      amount: money(valueCents)!,
      more: found.length > shown.length ? `+${found.length - shown.length} more` : undefined,
      hidden: found.length - shown.length,
      found: found.length,
      cards: shown.map((lead) => ({
        id: lead.id,
        name: lead.full_name,
        channel: channelTag(lead.channel),
        source: lead.source ?? 'Direct',
        aiHandling: lead.ai_handling,
        timeInStage: timeInStage(lead.stage_changed_at, now),
        // When it entered the stage, for the browser to word as "2 d in stage"
        // in the reader's language.
        stageChangedAt: lead.stage_changed_at,
        value: money(valueOf(lead)) ?? '—',
      })),
    }
  })

  const open = (rows ?? []).filter((lead) => lead.stage !== 'converted' && lead.stage !== 'lost')
  const openValue = open.reduce((sum, lead) => sum + (valueOf(lead) ?? 0), 0)

  return {
    columns,
    channels,
    summary: {
      openLeads: open.length,
      estimatedValue: money(openValue)!,
      handledByAi: (rows ?? []).filter((lead) => lead.ai_handling).length,
    },
  }
})
