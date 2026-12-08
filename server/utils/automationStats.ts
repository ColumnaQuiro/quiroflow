// What each automation -- and each step of one -- has done in the last 30
// days, for the Automations list and the builder's canvas.
//
// Counted from the rows the sender and the engine write, each attributed to
// its rule and step (whatsapp_messages.rule_id / automation_action_id,
// email_messages.rule_id / automation_action_id, automation_run_events.action_id):
//
//   - a test-mode WhatsApp row (status 'would_send') or email row (dry_run) is
//     NOT a send. The Campaigns page counted would_send rows as sent, so a rule
//     in test mode reported deliveries that never happened.
//   - per rule means per rule. The Campaigns page joined WhatsApp rows to rules
//     by template_name, so two automations using one template reported each
//     other's sends -- and a manual Inbox send of it as theirs.
//
// Messages sent before the attribution columns existed carry no rule and count
// towards none.
//
// WhatsApp rows are read with the caller's own client, so they stay behind
// inbox_access exactly as the Inbox does (0164): someone without it reads
// none, and their WhatsApp figures are all zero. `canReadWhatsApp` says when
// that zero means hidden -- and, since RLS already does the hiding, it runs
// beside the reads rather than before them.

const DAY = 24 * 3600 * 1000
export const STATS_DAYS = 30

export interface MessageStats {
  sent: number
  delivered: number
  read: number
  failed: number
  /** Recorded in test mode, not sent. */
  recorded: number
}
export interface EmailStats {
  sent: number
  delivered: number
  opened: number
  clicked: number
  bounced: number
  failed: number
  recorded: number
}
export interface RuleStats {
  /** Runs still in it (running or failed). Null for a rule that never starts runs. */
  inside: number
  failedRuns: number
  entered: number
  /** Lead rules: runs that ended because the lead became a patient. */
  converted: number
  /** Patients who booked an appointment within BOOKED_WITHIN_DAYS of entering: a send's goal. */
  booked: number
  whatsapp: MessageStats
  email: EmailStats
}
export interface StepStats {
  /** Runs parked on or failed at this step right now. */
  here: number
  failedHere: number
  applied: number
  yes: number
  no: number
  met: number
  timedOut: number
  failed: number
  whatsapp: MessageStats
  email: EmailStats
}

const blankMessages = (): MessageStats => ({ sent: 0, delivered: 0, read: 0, failed: 0, recorded: 0 })
const blankEmail = (): EmailStats => ({ sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 0, recorded: 0 })
const blankRule = (): RuleStats => ({ inside: 0, failedRuns: 0, entered: 0, converted: 0, booked: 0, whatsapp: blankMessages(), email: blankEmail() })

/** How long after entering a booking still counts towards a send's goal. */
export const BOOKED_WITHIN_DAYS = 14

/**
 * Of these runs, how many were followed by an appointment the patient booked
 * (created, whoever made it) within BOOKED_WITHIN_DAYS of the run starting.
 * Counted per run, so someone who entered twice and booked once counts once.
 */
async function bookedAfter(service: any, accountId: string, since: string, runs: { rule_id: string; patient_id: string | null; started_at: string }[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const patientIds = [...new Set(runs.map((r) => r.patient_id).filter((x): x is string => !!x))]
  if (!patientIds.length) return out
  const created = new Map<string, number[]>()
  const chunks: string[][] = []
  for (let i = 0; i < patientIds.length; i += 200) chunks.push(patientIds.slice(i, i + 200))
  // The chunks only keep each URL short; nothing orders them, so they go together.
  const pages = await Promise.all(
    chunks.map((ids) =>
      allRows<{ patient_id: string; created_at: string }>((from, to) =>
        service.from('appointments').select('patient_id, created_at').eq('account_id', accountId).in('patient_id', ids).gte('created_at', since).order('id').range(from, to),
      ),
    ),
  )
  for (const a of pages.flat()) {
    const list = created.get(a.patient_id)
    if (list) list.push(new Date(a.created_at).getTime())
    else created.set(a.patient_id, [new Date(a.created_at).getTime()])
  }
  for (const r of runs) {
    if (!r.patient_id) continue
    const start = new Date(r.started_at).getTime()
    const end = start + BOOKED_WITHIN_DAYS * DAY
    if ((created.get(r.patient_id) ?? []).some((at) => at >= start && at <= end)) out.set(r.rule_id, (out.get(r.rule_id) ?? 0) + 1)
  }
  return out
}
export const blankStep = (): StepStats => ({ here: 0, failedHere: 0, applied: 0, yes: 0, no: 0, met: 0, timedOut: 0, failed: 0, whatsapp: blankMessages(), email: blankEmail() })

/** Every row of a query, past PostgREST's 1000-row page. */
async function allRows<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>, cap = 50_000): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < cap; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function canReadWhatsApp(supabase: any, teamMember: { account_id: string; is_owner?: boolean }) {
  if (teamMember.is_owner) return true
  const { data } = await supabase.rpc('has_permission', { target_account_id: teamMember.account_id, perm_key: 'inbox_access' })
  return Boolean(data)
}

interface WaRow {
  rule_id: string
  automation_action_id: string | null
  status: string
  patient_id: string | null
  lead_id: string | null
  appointment_id: string | null
  created_at: string
}
interface EmailRow {
  rule_id: string
  automation_action_id: string | null
  dry_run: boolean
  delivered_at: string | null
  first_opened_at: string | null
  first_clicked_at: string | null
  bounced_at: string | null
  failed_at: string | null
  patient_id: string | null
  lead_id: string | null
  sent_at: string
}

function bumpWhatsApp(s: MessageStats, row: WaRow) {
  if (row.status === 'would_send') {
    s.recorded += 1
    return
  }
  if (row.status === 'failed') {
    s.failed += 1
    return
  }
  s.sent += 1
  if (row.status === 'delivered' || row.status === 'read') s.delivered += 1
  if (row.status === 'read') s.read += 1
}
function bumpEmail(s: EmailStats, row: EmailRow) {
  if (row.dry_run) {
    s.recorded += 1
    return
  }
  s.sent += 1
  if (row.delivered_at) s.delivered += 1
  if (row.first_opened_at) s.opened += 1
  if (row.first_clicked_at) s.clicked += 1
  if (row.bounced_at) s.bounced += 1
  if (row.failed_at) s.failed += 1
}

async function messageRows(supabase: any, accountId: string, since: string, ruleId?: string) {
  const [wa, email] = await Promise.all([
    allRows<WaRow>((from, to) => {
      let q = supabase
        .from('whatsapp_messages')
        .select('rule_id, automation_action_id, status, patient_id, lead_id, appointment_id, created_at')
        .eq('account_id', accountId)
        .eq('direction', 'outbound')
        .gte('created_at', since)
      q = ruleId ? q.eq('rule_id', ruleId) : q.not('rule_id', 'is', null)
      return q.range(from, to)
    }),
    allRows<EmailRow>((from, to) => {
      let q = supabase
        .from('email_messages')
        .select('rule_id, automation_action_id, dry_run, delivered_at, first_opened_at, first_clicked_at, bounced_at, failed_at, patient_id, lead_id, sent_at')
        .eq('account_id', accountId)
        .gte('sent_at', since)
      q = ruleId ? q.eq('rule_id', ruleId) : q.not('rule_id', 'is', null)
      return q.range(from, to)
    }),
  ])
  return { wa, email }
}

/**
 * How many people entered a rule that sends straight away (no run rows): one
 * per person per appointment -- or per day, for a trigger with no
 * appointment -- across everything it recorded, test mode included, since a
 * rule in test mode still picked those people.
 */
function immediateEntries(wa: WaRow[], email: EmailRow[]): number {
  const keys = new Set<string>()
  for (const r of wa) keys.add(`${r.patient_id ?? r.lead_id}|${r.appointment_id ?? r.created_at.slice(0, 10)}`)
  for (const r of email) keys.add(`${r.patient_id ?? r.lead_id}|${r.sent_at.slice(0, 10)}`)
  return keys.size
}

interface MessageStatsRow {
  rule_id: string
  wa_sent: number
  wa_delivered: number
  wa_read: number
  wa_failed: number
  wa_recorded: number
  email_sent: number
  email_delivered: number
  email_opened: number
  email_clicked: number
  email_bounced: number
  email_failed: number
  email_recorded: number
  immediate_entries: number
}
interface RunStatsRow {
  rule_id: string
  inside: number
  failed_runs: number
  runs_started: number
  converted: number
  booked: number
  sends: number
}

/**
 * Stats for every automation on the account, counted in the database
 * (20261208073500_automation_stats_counts.sql) by the same rules as
 * bumpWhatsApp, bumpEmail, immediateEntries and bookedAfter above, which
 * statsForRule still applies to one rule's rows. `service` counts runs and
 * cron sends; `supabase` (the caller) counts messages, through RLS.
 */
export async function statsByRule(supabase: any, service: any, accountId: string): Promise<Record<string, RuleStats>> {
  const since = new Date(Date.now() - STATS_DAYS * DAY).toISOString()
  const [messages, runs] = await Promise.all([
    supabase.rpc('automation_message_stats', { p_account_id: accountId, p_since: since }),
    service.rpc('automation_run_stats', { p_account_id: accountId, p_since: since, p_booked_within_days: BOOKED_WITHIN_DAYS }),
  ])
  for (const { error } of [messages, runs]) if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  const stats: Record<string, RuleStats> = {}
  const of = (id: string) => (stats[id] ??= blankRule())
  const immediate = new Map<string, number>()
  for (const m of (messages.data ?? []) as MessageStatsRow[]) {
    const s = of(m.rule_id)
    s.whatsapp = { sent: m.wa_sent, delivered: m.wa_delivered, read: m.wa_read, failed: m.wa_failed, recorded: m.wa_recorded }
    s.email = {
      sent: m.email_sent,
      delivered: m.email_delivered,
      opened: m.email_opened,
      clicked: m.email_clicked,
      bounced: m.email_bounced,
      failed: m.email_failed,
      recorded: m.email_recorded,
    }
    immediate.set(m.rule_id, m.immediate_entries)
  }
  const runsStarted = new Map<string, number>()
  const sends = new Map<string, number>()
  for (const r of (runs.data ?? []) as RunStatsRow[]) {
    const s = of(r.rule_id)
    s.inside = r.inside
    s.failedRuns = r.failed_runs
    s.converted = r.converted
    s.booked = r.booked
    runsStarted.set(r.rule_id, r.runs_started)
    sends.set(r.rule_id, r.sends)
  }
  for (const [id, s] of Object.entries(stats)) {
    const started = runsStarted.get(id) ?? 0
    s.entered = started > 0 ? started : Math.max(immediate.get(id) ?? 0, sends.get(id) ?? 0)
  }
  return stats
}

/** Stats for one automation, per step, plus the rule's own totals. */
export async function statsForRule(supabase: any, service: any, accountId: string, ruleId: string) {
  const since = new Date(Date.now() - STATS_DAYS * DAY).toISOString()
  const [active, runsRecent, events, sends, { wa, email }] = await Promise.all([
    allRows<{ status: string; current_action_id: string | null; waiting_for: string | null }>((from, to) =>
      service.from('automation_sequence_runs').select('status, current_action_id, waiting_for').eq('rule_id', ruleId).in('status', ['running', 'failed']).range(from, to),
    ),
    service.from('automation_sequence_runs').select('id', { count: 'exact', head: true }).eq('rule_id', ruleId).gte('started_at', since),
    allRows<{ action_id: string | null; outcome: string; detail: string | null; automation_sequence_runs: { rule_id: string } }>((from, to) =>
      service
        .from('automation_run_events')
        .select('action_id, outcome, detail, automation_sequence_runs!inner(rule_id)')
        .eq('automation_sequence_runs.rule_id', ruleId)
        .not('action_id', 'is', null)
        .gte('created_at', since)
        .range(from, to),
    ),
    service.from('automation_rule_sends').select('id', { count: 'exact', head: true }).eq('rule_id', ruleId).gte('sent_at', since),
    messageRows(supabase, accountId, since, ruleId),
  ])

  const steps: Record<string, StepStats> = {}
  const of = (id: string) => (steps[id] ??= blankStep())
  const rule = blankRule()
  for (const r of active) {
    rule.inside += 1
    if (r.status === 'failed') rule.failedRuns += 1
    if (!r.current_action_id) continue
    of(r.current_action_id).here += 1
    if (r.status === 'failed') of(r.current_action_id).failedHere += 1
  }
  for (const e of events) {
    const s = of(e.action_id!)
    if (e.outcome === 'applied') s.applied += 1
    if (e.outcome === 'branched') (e.detail === 'Yes' ? s.yes += 1 : s.no += 1)
    if (e.outcome === 'met') s.met += 1
    if (e.outcome === 'timed_out') s.timedOut += 1
    if (e.outcome === 'failed') s.failed += 1
  }
  for (const r of wa) {
    bumpWhatsApp(rule.whatsapp, r)
    if (r.automation_action_id) bumpWhatsApp(of(r.automation_action_id).whatsapp, r)
  }
  for (const r of email) {
    bumpEmail(rule.email, r)
    if (r.automation_action_id) bumpEmail(of(r.automation_action_id).email, r)
  }
  const runs = runsRecent.count ?? 0
  rule.entered = runs > 0 ? runs : Math.max(immediateEntries(wa, email), sends.count ?? 0)
  if (runs > 0) {
    const started = await allRows<{ rule_id: string; patient_id: string | null; started_at: string }>((from, to) =>
      service.from('automation_sequence_runs').select('rule_id, patient_id, started_at').eq('rule_id', ruleId).gte('started_at', since).order('id').range(from, to),
    )
    rule.booked = (await bookedAfter(service, accountId, since, started)).get(ruleId) ?? 0
  }
  return { rule, steps }
}
