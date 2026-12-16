import { announceHandover } from '~/server/utils/receptionistSend'
import { PAUSED_UNANSWERED_MAX_HOURS, PAUSED_UNANSWERED_MINUTES, PAUSED_UNANSWERED_REASON, pausedMessageDue, type PausedMessage } from '~/utils/receptionistPausedUnanswered'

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

  const done: string[] = []
  for (const target of targets) {
    try {
      const messagesQuery = supabase.from('whatsapp_messages').select('direction, body_preview, created_at, channel').eq('account_id', target.accountId).order('created_at', { ascending: false }).limit(10)
      const tasksQuery = supabase.from('staff_tasks').select('created_at').eq('account_id', target.accountId).eq('receptionist_handover', true).order('created_at', { ascending: false }).limit(1)
      const [{ data: messages }, { data: tasks }] = await Promise.all([
        target.leadId ? messagesQuery.eq('lead_id', target.leadId) : messagesQuery.eq('patient_id', target.patientId),
        target.leadId ? tasksQuery.eq('lead_id', target.leadId) : tasksQuery.eq('patient_id', target.patientId),
      ])
      const read = (messages ?? []) as { direction: string; body_preview: string | null; created_at: string; channel: string | null }[]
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
        target.leadId ? { kind: 'lead', leadId: target.leadId, channel } : { kind: 'patient', patientId: target.patientId!, channel: 'whatsapp' },
        name,
        PAUSED_UNANSWERED_REASON,
      )
      done.push(target.leadId ?? target.patientId!)
    } catch (err) {
      console.error('[receptionist] could not hand over a paused conversation:', (err as Error)?.message ?? err)
    }
  }
  return done
}
