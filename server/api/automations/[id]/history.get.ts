import { canReadWhatsApp } from '~/server/utils/automationStats'
import { HISTORY_DAYS, isHistoryFailure, mergeHistory, type HistoryItem, type HistoryResponse } from '~/utils/automationHistory'
import { searchNameFilter, searchNameWords } from '~/utils/searchText'

// Historial: what this automation did in the last days, newest first -- the
// run history (entered, waited, branched, tagged, failed…) together with the
// messages it recorded, so a rule that sends straight away (and so has no
// runs) has a history too -- and the counts above it. WhatsApp rows only for
// someone with Inbox access, the same rule the Inbox applies.
//
// `q` finds a person, in the whole period rather than in the rows listed.
const LIMIT = 300
const NOBODY = '00000000-0000-0000-0000-000000000000'

const personName = (p: any, l: any): string | null => (p ? `${p.first_name} ${p.last_name ?? ''}`.trim() : (l?.full_name ?? null))

export default defineEventHandler(async (event): Promise<HistoryResponse> => {
  const ruleId = getRouterParam(event, 'id')
  if (!ruleId) throw createError({ statusCode: 400, statusMessage: 'Missing automation id' })
  const { supabase, teamMember } = await requirePermission(event, 'communication_config')
  const accountId = teamMember.account_id
  const query = getQuery(event)
  const days = HISTORY_DAYS.find((d) => String(d) === query.days) ?? 30
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : ''

  // Who the search means, among the patients and leads the caller can see.
  let who: string | null = null
  const words = searchNameWords(q)
  if (words.length) {
    let leads = supabase.from('leads').select('id').eq('account_id', accountId)
    for (const w of words) leads = leads.ilike('full_name', `%${w}%`)
    const [{ data: p }, { data: l }] = await Promise.all([
      supabase.from('patients').select('id').eq('account_id', accountId).or(searchNameFilter(q)).limit(100),
      leads.limit(100),
    ])
    const ids = (rows: { id: string }[] | null) => (rows?.length ? rows.map((r) => r.id) : [NOBODY]).join(',')
    who = `patient_id.in.(${ids(p)}),lead_id.in.(${ids(l)})`
  }

  let events = supabase
    .from('automation_run_events')
    .select('id, run_id, action_id, step_label, outcome, detail, created_at, automation_sequence_runs!inner(rule_id, patient_id, lead_id, status, current_action_id, patients(first_name, last_name), leads(full_name))')
    .eq('automation_sequence_runs.rule_id', ruleId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(LIMIT)
  let wa = supabase
    .from('whatsapp_messages')
    .select('id, automation_action_id, template_name, status, error_message, created_at, patient_id, lead_id, patients(first_name, last_name), leads(full_name)')
    .eq('account_id', accountId)
    .eq('rule_id', ruleId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(LIMIT)
  let email = supabase
    .from('email_messages')
    .select('id, automation_action_id, subject, dry_run, delivered_at, first_opened_at, first_clicked_at, bounced_at, failed_at, sent_at, patient_id, lead_id, patients(first_name, last_name), leads(full_name)')
    .eq('account_id', accountId)
    .eq('rule_id', ruleId)
    .gte('sent_at', since)
    .order('sent_at', { ascending: false })
    .limit(LIMIT)
  if (who) {
    events = events.or(who, { referencedTable: 'automation_sequence_runs' })
    wa = wa.or(who)
    email = email.or(who)
  }

  const runs = (status?: 'done') => {
    const base = supabase.from('automation_sequence_runs').select('id', { count: 'exact', head: true }).eq('rule_id', ruleId)
    return status ? base.eq('status', status).gte('updated_at', since) : base.gte('started_at', since)
  }
  const waCount = (statuses: string[]) =>
    supabase.from('whatsapp_messages').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('rule_id', ruleId).gte('created_at', since).in('status', statuses)
  const emailCount = () =>
    supabase.from('email_messages').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('rule_id', ruleId).eq('dry_run', false).gte('sent_at', since)

  // One round trip: the rule check and the Inbox permission run beside the
  // reads rather than before them. Everything is read with the caller's
  // client, so a rule on another account yields nothing before its 404, and
  // RLS gives someone without Inbox access no WhatsApp rows (0164).
  const [
    { data: rule }, readWhatsApp, eventRows, waRows, emailRows,
    entered, finished, whatsappSent, whatsappRead, emailSent, emailOpened,
    failedEvents, failedWa, failedEmail,
  ] = await Promise.all([
    supabase.from('automation_rules').select('id').eq('id', ruleId).eq('account_id', accountId).maybeSingle(),
    canReadWhatsApp(supabase, teamMember),
    events,
    wa,
    email,
    runs(),
    runs('done'),
    waCount(['sent', 'delivered', 'read']),
    waCount(['read']),
    emailCount().is('failed_at', null),
    emailCount().not('first_opened_at', 'is', null),
    supabase.from('automation_run_events').select('automation_sequence_runs!inner(rule_id, patient_id, lead_id)').eq('automation_sequence_runs.rule_id', ruleId).eq('outcome', 'failed').gte('created_at', since).limit(1000),
    supabase.from('whatsapp_messages').select('patient_id, lead_id').eq('account_id', accountId).eq('rule_id', ruleId).eq('status', 'failed').gte('created_at', since).limit(1000),
    supabase.from('email_messages').select('patient_id, lead_id').eq('account_id', accountId).eq('rule_id', ruleId).or('failed_at.not.is.null,bounced_at.not.is.null').gte('sent_at', since).limit(1000),
  ])
  if (!rule) throw createError({ statusCode: 404, statusMessage: 'Automation not found' })
  // An error is not an empty history: "nothing yet" would be a lie.
  const broken = eventRows.error ?? waRows.error ?? emailRows.error
  if (broken) throw createError({ statusCode: 500, statusMessage: broken.message })

  const fromEvents: HistoryItem[] = (eventRows.data ?? []).map((e: any) => {
    const run = e.automation_sequence_runs
    return {
      kind: 'event' as const,
      id: e.id,
      runId: e.run_id,
      stepId: e.action_id,
      at: e.created_at,
      outcome: e.outcome,
      label: e.step_label,
      detail: e.detail,
      person: personName(run?.patients, run?.leads),
      patientId: run?.patient_id ?? null,
      leadId: run?.lead_id ?? null,
      canRetry: e.outcome === 'failed' && run?.status === 'failed' && (!run.current_action_id || run.current_action_id === e.action_id),
    }
  })
  const fromMessages: HistoryItem[] = [
    ...(waRows.data ?? []).map((m: any) => ({
      kind: 'whatsapp' as const,
      id: m.id,
      runId: null,
      stepId: m.automation_action_id,
      at: m.created_at,
      outcome: m.status,
      label: m.template_name,
      detail: m.error_message,
      person: personName(m.patients, m.leads),
      patientId: m.patient_id,
      leadId: m.lead_id,
      canRetry: false,
    })),
    ...(emailRows.data ?? []).map((m: any) => ({
      kind: 'email' as const,
      id: m.id,
      runId: null,
      stepId: m.automation_action_id,
      at: m.sent_at,
      outcome: m.dry_run ? 'dry_run' : m.bounced_at ? 'bounced' : m.failed_at ? 'failed' : m.first_clicked_at ? 'clicked' : m.first_opened_at ? 'opened' : m.delivered_at ? 'delivered' : 'sent',
      label: m.subject,
      detail: null,
      person: personName(m.patients, m.leads),
      patientId: m.patient_id,
      leadId: m.lead_id,
      canRetry: false,
    })),
  ]
  const merged = mergeHistory(fromEvents, fromMessages)
  // One "Retry" per run, on its latest failure.
  const offered = new Set<string>()
  for (const i of merged) {
    if (!i.canRetry) continue
    if (!isHistoryFailure(i.outcome) || !i.runId || offered.has(i.runId)) i.canRetry = false
    else offered.add(i.runId)
  }

  const people = new Set<string>()
  const add = (r: { patient_id: string | null; lead_id: string | null } | null | undefined) => {
    const id = r?.patient_id ?? r?.lead_id
    if (id) people.add(id)
  }
  for (const r of failedEvents.data ?? []) add((r as any).automation_sequence_runs)
  for (const r of failedWa.data ?? []) add(r)
  for (const r of failedEmail.data ?? []) add(r)

  return {
    items: merged.slice(0, LIMIT),
    truncated: merged.length > LIMIT || [eventRows, waRows, emailRows].some((r) => (r.data ?? []).length === LIMIT),
    stats: {
      entered: entered.count ?? 0,
      finished: finished.count ?? 0,
      whatsappSent: whatsappSent.count ?? 0,
      whatsappRead: whatsappRead.count ?? 0,
      emailSent: emailSent.count ?? 0,
      emailOpened: emailOpened.count ?? 0,
      failed: people.size,
    },
    canReadWhatsApp: readWhatsApp,
  }
})
