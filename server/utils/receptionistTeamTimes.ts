import { announceHandover } from '~/server/utils/receptionistSend'
import { PROPOSAL_COLUMNS, latestProposals, type ProposalRow, type Proposed } from '~/server/utils/receptionistTeamHolds'
import { DEFAULT_CLINIC_TIMEZONE, wallClockToUtc } from '~/utils/clinicClock'
import { TEAM_TIME_MARK, acceptedProposalTime, teamTimeUnbookedReason } from '~/utils/receptionistTeamTimes'

// A time the team proposed by hand on WhatsApp, accepted, that nobody put in
// the diary. utils/receptionistTeamTimes.ts says why.

/** How long an accepted one waits to be booked before a person is told. */
const UNBOOKED_MINUTES = 60
/** Older than this it is history. */
const MAX_AGE_HOURS = 24

/**
 * A time somebody of the team proposed by hand, accepted an hour ago or
 * more, that the diary does not have: a person is told once. Run from
 * handover-reminder-cron, every fifteen minutes, for the clinics with the
 * receptionist on.
 */
export async function handOverAcceptedTeamTimes(supabase: any, now = new Date()): Promise<string[]> {
  const { data: configs } = await supabase.from('receptionist_config').select('account_id').eq('enabled', true)
  const accountIds = ((configs ?? []) as { account_id: string }[]).map((c) => c.account_id)
  if (!accountIds.length) return []
  const { data: clinics } = await supabase.from('clinics').select('account_id, timezone, created_at').in('account_id', accountIds).is('archived_at', null).order('created_at')
  const zones = new Map<string, string>()
  for (const c of (clinics ?? []) as { account_id: string; timezone: string | null }[]) if (!zones.has(c.account_id)) zones.set(c.account_id, c.timezone || DEFAULT_CLINIC_TIMEZONE)

  const done: string[] = []
  // A clinic at a time, so that one with many messages cannot push another's
  // out of the page.
  for (const accountId of accountIds) {
    const timeZone = zones.get(accountId) ?? DEFAULT_CLINIC_TIMEZONE
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .select(PROPOSAL_COLUMNS)
      .eq('account_id', accountId)
      .gt('created_at', new Date(now.getTime() - MAX_AGE_HOURS * 3600_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(1000)
    if (error) {
      console.error('[receptionist] could not read the times the team proposed:', error.message)
      continue
    }
    for (const p of latestProposals(((data ?? []) as ProposalRow[]).reverse(), timeZone)) {
      try {
        if (await checkOne(supabase, accountId, p, timeZone, now)) done.push(p.key)
      } catch (err) {
        console.error(`[receptionist] could not check the proposed time in ${p.key}:`, (err as Error)?.message ?? err)
      }
    }
  }
  return done
}

async function checkOne(supabase: any, accountId: string, p: Proposed, timeZone: string, now: Date): Promise<boolean> {
  if (!p.since.length) return false
  const time = acceptedProposalTime(p.proposal, p.since.map((m) => m.text))
  if (!time) return false
  const acceptedAt = p.since[p.since.length - 1]!.at
  if (now.getTime() - Date.parse(acceptedAt) < UNBOOKED_MINUTES * 60_000) return false
  const start = wallClockToUtc(p.proposal.date, time, timeZone)
  if (start <= now.getTime()) return false

  let patientId = p.patientId
  let name = 'Paciente'
  if (p.leadId) {
    const { data: lead } = await supabase.from('leads').select('full_name, patient_id').eq('id', p.leadId).eq('account_id', accountId).is('deleted_at', null).maybeSingle()
    if (!lead) return false
    patientId = lead.patient_id ?? patientId
    name = lead.full_name ?? 'Lead'
  } else {
    const { data: patient } = await supabase.from('patients').select('first_name').eq('id', patientId).eq('account_id', accountId).maybeSingle()
    if (!patient) return false
    name = patient.first_name ?? name
  }
  const visits = () => supabase.from('appointments').select('id').eq('account_id', accountId).neq('status', 'cancelled').is('deleted_at', null).limit(1)
  if (patientId) {
    // Theirs at that time -- or any change to their visits since they
    // accepted: somebody has been at it, and may have agreed another time.
    const [{ data: theirs }, { data: changed }] = await Promise.all([
      visits().eq('patient_id', patientId).eq('starts_at', new Date(start).toISOString()),
      supabase.from('audit_logs').select('id').eq('account_id', accountId).eq('entity_type', 'appointment').eq('patient_id', patientId).gt('created_at', acceptedAt).limit(1),
    ])
    if ((theirs ?? []).length || (changed ?? []).length) return false
  }
  // Booked under somebody else's record (a mother for her son) since it was proposed.
  const { data: others } = await visits().eq('starts_at', new Date(start).toISOString()).gt('created_at', p.proposedAt)
  if ((others ?? []).length) return false

  // Once: this same time already told, whatever became of the task.
  const told = supabase.from('staff_tasks').select('id').eq('account_id', accountId).eq('receptionist_handover', true).gt('created_at', p.proposedAt).ilike('title', `%${TEAM_TIME_MARK}%`).limit(1)
  const { data: tasks } = await (p.leadId ? told.eq('lead_id', p.leadId) : told.eq('patient_id', patientId))
  if ((tasks ?? []).length) return false

  await announceHandover(supabase, accountId, p.leadId ? { kind: 'lead', leadId: p.leadId } : { kind: 'patient', patientId: patientId!, channel: 'whatsapp' }, name, teamTimeUnbookedReason(p.proposal.date, time))
  return true
}
