import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { sentBySystem } from '~/utils/receptionistAutoReply'
import { clinicDateOf, wallClockToUtc } from '~/utils/clinicClock'
import { declinesProposal, teamProposal, type TeamProposal } from '~/utils/receptionistTeamTimes'

// The times the team has proposed by hand on WhatsApp, kept from what other
// conversations are offered (utils/receptionistTeamTimes.ts says why). Apart
// from receptionistTeamTimes.ts, which sends: the calendar reads only this.

/** How long a time proposed by hand is kept from other conversations. */
const HOLD_HOURS = 12
/** A visit by hand is mostly a follow-up: its time is taken for this long. */
const HOLD_MINUTES = 15

export type ProposalRow = { account_id: string; patient_id: string | null; lead_id: string | null; direction: string; body_preview: string | null; transcript: string | null; sent_by_ai: boolean | null; template_name: string | null; rule_id: string | null; automation_action_id: string | null; origin: string | null; created_at: string }
export const PROPOSAL_COLUMNS = 'account_id, patient_id, lead_id, direction, body_preview, transcript, sent_by_ai, template_name, rule_id, automation_action_id, origin, created_at'

export interface Proposed {
  key: string
  patientId: string | null
  leadId: string | null
  proposal: TeamProposal
  proposedAt: string
  /** What they wrote after it, oldest first. */
  since: { text: string; at: string }[]
}

/** The newest proposal by hand of each conversation, with what they wrote after it. `rows` oldest first. */
export function latestProposals(rows: ProposalRow[], timeZone: string): Proposed[] {
  const byKey = new Map<string, Proposed>()
  for (const m of rows) {
    const key = m.lead_id ? `lead:${m.lead_id}` : m.patient_id
    if (!key) continue
    if (m.direction === 'inbound') {
      byKey.get(key)?.since.push({ text: m.transcript?.trim() || m.body_preview || '', at: m.created_at })
      continue
    }
    if (m.sent_by_ai || sentBySystem(m)) continue
    const proposal = teamProposal(m.body_preview, clinicDateOf(new Date(m.created_at), timeZone))
    if (proposal) byKey.set(key, { key, patientId: m.patient_id, leadId: m.lead_id, proposal, proposedAt: m.created_at, since: [] })
  }
  return [...byKey.values()]
}

/**
 * The times somebody of the team has proposed to somebody else in the last
 * hours, as busy: not offered in this conversation too. Not one turned down,
 * nor one already in the diary, which is busy there. Best-effort: a read
 * that fails holds nothing.
 */
export async function teamProposedHolds(supabase: SupabaseClient<Database>, accountId: string, exceptKey: string | null, timeZone: string, now: Date): Promise<{ starts_at: string; ends_at: string }[]> {
  try {
    // The newest first: at a clinic writing more than this in twelve hours,
    // what is dropped is the oldest.
    const { data, error } = await (supabase as any)
      .from('whatsapp_messages')
      .select(PROPOSAL_COLUMNS)
      .eq('account_id', accountId)
      .gt('created_at', new Date(now.getTime() - HOLD_HOURS * 3600_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(800)
    if (error) throw new Error(error.message)
    const open = latestProposals(((data ?? []) as ProposalRow[]).reverse(), timeZone).filter((p) => p.key !== exceptKey && !declinesProposal(p.since.map((m) => m.text)))
    const holds = open.flatMap((p) => p.proposal.times.map((time) => ({ patientId: p.patientId, start: wallClockToUtc(p.proposal.date, time, timeZone) }))).filter((h) => h.start > now.getTime())
    if (!holds.length) return []
    const patients = [...new Set(holds.map((h) => h.patientId).filter((id): id is string => Boolean(id)))]
    const { data: visits } = patients.length
      ? await supabase.from('appointments').select('patient_id, starts_at').eq('account_id', accountId).in('patient_id', patients).neq('status', 'cancelled').is('deleted_at', null).gt('starts_at', now.toISOString()).limit(500)
      : { data: [] as { patient_id: string | null; starts_at: string }[] }
    const booked = new Set((visits ?? []).map((v) => `${v.patient_id} ${Date.parse(v.starts_at)}`))
    return holds
      .filter((h) => !booked.has(`${h.patientId} ${h.start}`))
      .map((h) => ({ starts_at: new Date(h.start).toISOString(), ends_at: new Date(h.start + HOLD_MINUTES * 60_000).toISOString() }))
  } catch (err) {
    console.error('[receptionist] could not read the times the team proposed:', (err as Error)?.message ?? err)
    return []
  }
}
