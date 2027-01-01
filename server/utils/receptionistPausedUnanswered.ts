import { AWAY_ORIGIN } from '~/utils/receptionistAwayMessage'
import { announceHandover } from '~/server/utils/receptionistSend'
import { deliveredLate } from '~/utils/receptionistAutoReply'
import { LATE_DELIVERED_MAX_HOURS, LATE_DELIVERED_REASON, PAUSED_UNANSWERED_MAX_HOURS, PAUSED_UNANSWERED_MINUTES, PAUSED_UNANSWERED_REASON, pausedMessageDue, type PausedMessage } from '~/utils/receptionistPausedUnanswered'

// A new message in a conversation taken off the receptionist that nobody has
// answered in an hour becomes a handover task (utils/receptionistPausedUnanswered.ts).
// Run from handover-reminder-cron every 15 minutes; bounded per tick.

const MAX_PER_TICK = 50

type Recent = { account_id: string; lead_id: string | null; patient_id: string | null }

/** The paused conversations with a message nobody answered, each handed to a person once. */
export async function handOverUnansweredPaused(supabase: any, now: Date): Promise<string[]> {
  const from = new Date(now.getTime() - PAUSED_UNANSWERED_MAX_HOURS * 3600_000).toISOString()
  const until = new Date(now.getTime() - PAUSED_UNANSWERED_MINUTES * 60_000).toISOString()
  // Their messages in the window: who might be waiting.
  const { data: recent, error } = await supabase
    .from('whatsapp_messages')
    .select('account_id, lead_id, patient_id')
    .eq('direction', 'inbound')
    .gte('created_at', from)
    .lte('created_at', until)
    .limit(2000)
  if (error) {
    console.error('[receptionist] could not read messages for paused conversations:', error.message)
    return []
  }
  const rows = (recent ?? []) as Recent[]
  const leadIds = [...new Set(rows.map((r) => r.lead_id).filter((id): id is string => Boolean(id)))]
  const patientIds = [...new Set(rows.filter((r) => !r.lead_id && r.patient_id).map((r) => r.patient_id!))]
  if (!leadIds.length && !patientIds.length) return []

  const [{ data: leads }, { data: pauses }] = await Promise.all([
    leadIds.length ? supabase.from('leads').select('id, account_id, full_name').in('id', leadIds).eq('ai_state', 'paused') : Promise.resolve({ data: [] }),
    patientIds.length ? supabase.from('inbox_ai_pauses').select('account_id, conversation_key').in('conversation_key', patientIds) : Promise.resolve({ data: [] }),
  ])
  const targets: { accountId: string; leadId: string | null; patientId: string | null; name: string }[] = [
    ...((leads ?? []) as { id: string; account_id: string; full_name: string | null }[]).map((l) => ({ accountId: l.account_id, leadId: l.id, patientId: null, name: l.full_name ?? 'Lead' })),
    ...((pauses ?? []) as { account_id: string; conversation_key: string }[]).map((p) => ({ accountId: p.account_id, leadId: null, patientId: p.conversation_key, name: 'Paciente' })),
  ].slice(0, MAX_PER_TICK)

  return handOver(supabase, targets, PAUSED_UNANSWERED_REASON, now)
}

interface Target { accountId: string; leadId: string | null; patientId: string | null; name: string }

/**
 * A message WhatsApp delivered long after it was sent (deliveredLate) is one
 * the receptionist does not answer by itself -- it may be a conversation from
 * days ago -- and until 26 Dec 2026 nobody was told so either. A lead from an
 * ad answered the clinic's welcome at 19:08, the message reached us at 20:44,
 * and she heard nothing from anyone (19 Dec). Unanswered an hour later, it is
 * a person's.
 */
export async function handOverLateDelivered(supabase: any, now: Date): Promise<string[]> {
  const { data: configs } = await supabase.from('receptionist_config').select('account_id, answers_patients, ad_leads_only').eq('enabled', true)
  const answers = new Map(((configs ?? []) as { account_id: string; answers_patients: boolean | null; ad_leads_only: boolean | null }[]).map((c) => [c.account_id, c.answers_patients !== false && c.ad_leads_only !== true]))
  if (!answers.size) return []
  const { data: recent, error } = await supabase
    .from('whatsapp_messages')
    .select('account_id, lead_id, patient_id, created_at, sent_at')
    .in('account_id', [...answers.keys()])
    .eq('direction', 'inbound')
    .not('sent_at', 'is', null)
    .or('origin.is.null,origin.neq.history')
    .gte('created_at', new Date(now.getTime() - PAUSED_UNANSWERED_MAX_HOURS * 3600_000).toISOString())
    .lte('created_at', new Date(now.getTime() - PAUSED_UNANSWERED_MINUTES * 60_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(2000)
  if (error) {
    console.error('[receptionist] could not read the messages delivered late:', error.message)
    return []
  }
  const late = ((recent ?? []) as (Recent & { created_at: string; sent_at: string })[])
    .filter((m) => deliveredLate({ createdAt: m.created_at, sentAt: m.sent_at }) && Date.parse(m.created_at) - Date.parse(m.sent_at) < LATE_DELIVERED_MAX_HOURS * 3600_000)
    // Patients only where the receptionist answers them.
    .filter((m) => m.lead_id || (m.patient_id && answers.get(m.account_id)))
  const seen = new Set<string>()
  const targets: Target[] = []
  for (const m of late) {
    const key = m.lead_id ?? m.patient_id!
    if (seen.has(key) || targets.length >= MAX_PER_TICK) continue
    seen.add(key)
    targets.push({ accountId: m.account_id, leadId: m.lead_id, patientId: m.lead_id ? null : m.patient_id, name: 'Paciente' })
  }
  const leadIds = targets.map((t) => t.leadId).filter((id): id is string => Boolean(id))
  if (leadIds.length) {
    const { data: leads } = await supabase.from('leads').select('id, full_name').in('id', leadIds).in('ai_state', ['handling', 'none']).is('deleted_at', null)
    const names = new Map(((leads ?? []) as { id: string; full_name: string | null }[]).map((l) => [l.id, l.full_name ?? 'Lead']))
    return handOver(supabase, targets.filter((t) => !t.leadId || names.has(t.leadId)).map((t) => (t.leadId ? { ...t, name: names.get(t.leadId)! } : t)), LATE_DELIVERED_REASON, now)
  }
  return handOver(supabase, targets, LATE_DELIVERED_REASON, now)
}

/** Hands each conversation still waiting (pausedMessageDue) to a person, once. */
async function handOver(supabase: any, targets: Target[], reason: string, now: Date): Promise<string[]> {
  const done: string[] = []
  for (const target of targets) {
    try {
      const messagesQuery = supabase.from('whatsapp_messages').select('direction, body_preview, created_at, channel, origin').eq('account_id', target.accountId).order('created_at', { ascending: false }).limit(10)
      const tasksQuery = supabase.from('staff_tasks').select('created_at').eq('account_id', target.accountId).eq('receptionist_handover', true).order('created_at', { ascending: false }).limit(1)
      const [{ data: messages }, { data: tasks }] = await Promise.all([
        target.leadId ? messagesQuery.eq('lead_id', target.leadId) : messagesQuery.eq('patient_id', target.patientId),
        target.leadId ? tasksQuery.eq('lead_id', target.leadId) : tasksQuery.eq('patient_id', target.patientId),
      ])
      const read = ((messages ?? []) as { direction: string; body_preview: string | null; created_at: string; channel: string | null; origin: string | null }[]).filter((m) => m.origin !== AWAY_ORIGIN)
      const worded: PausedMessage[] = read.map((m) => ({ direction: m.direction, body: m.body_preview ?? '', createdAt: m.created_at }))
      const taskSince = ((tasks ?? []) as { created_at: string }[])[0]?.created_at ?? null
      if (!pausedMessageDue(worded, taskSince, now)) continue
      let name = target.name
      if (target.patientId) {
        const { data: patient } = await supabase.from('patients').select('first_name').eq('id', target.patientId).eq('account_id', target.accountId).maybeSingle()
        // Deleted or merged since: nobody left to answer here.
        if (!patient) continue
        name = patient.first_name ?? name
      }
      const channel = read.find((m) => m.direction === 'inbound')?.channel ?? 'whatsapp'
      await announceHandover(
        supabase,
        target.accountId,
        target.leadId ? { kind: 'lead', leadId: target.leadId, channel } : { kind: 'patient', patientId: target.patientId!, channel: channel === 'sms' ? 'sms' : 'whatsapp' },
        name,
        reason,
      )
      done.push(target.leadId ?? target.patientId!)
    } catch (err) {
      console.error('[receptionist] could not hand over a paused conversation:', (err as Error)?.message ?? err)
    }
  }
  return done
}
