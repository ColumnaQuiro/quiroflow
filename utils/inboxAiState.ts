// Whether the AI receptionist has a conversation, for the Inbox chips -- web
// and app alike.
//
// A plain module (no Nuxt auto-imports): the app imports it by path, and the
// unit tests pin it.

// 'paused': a person took the conversation off the receptionist ("Tomar el
// control"): a lead's ai_state, a patient's row in inbox_ai_pauses.
export type InboxAiState = 'handling' | 'needs_human' | 'paused'

/** A lead's ai_state as a chip: handling, or a person needed. */
export function leadAiState(state: string | null | undefined): InboxAiState | null {
  if (state === 'handling') return 'handling'
  if (state === 'needs_human' || state === 'blocked') return 'needs_human'
  return null
}

export interface AiOutbound { patient_id: string; created_at: string; sent_by_ai: boolean | null }
export interface AiHandover { conversation_key: string; handed_over_at: string }

/**
 * A patient's conversation has no ai_state -- only leads carry one -- so it is
 * read from what happened: the receptionist wrote last for the clinic
 * (handling), or it handed the conversation over and no person has written
 * since (needs a person). The same test the server makes before answering
 * (personRepliedSince). `outbound` is what the clinic sent by hand or by the
 * receptionist, never a template or an automation.
 */
export function aiStatesFromMessages(handovers: AiHandover[], outbound: AiOutbound[]): Record<string, InboxAiState> {
  const lastAi: Record<string, string> = {}
  const lastPerson: Record<string, string> = {}
  for (const m of outbound) {
    const into = m.sent_by_ai ? lastAi : lastPerson
    if (!into[m.patient_id] || into[m.patient_id]! < m.created_at) into[m.patient_id] = m.created_at
  }
  const states: Record<string, InboxAiState> = {}
  for (const h of handovers) {
    const person = lastPerson[h.conversation_key]
    if (!person || person < h.handed_over_at) states[h.conversation_key] = 'needs_human'
  }
  for (const [id, at] of Object.entries(lastAi)) {
    const person = lastPerson[id]
    if (!states[id] && (!person || person < at)) states[id] = 'handling'
  }
  return states
}

/** How far back a conversation counts as the receptionist's. */
const SINCE_DAYS = 7

export interface PatientAiDetails {
  states: Record<string, InboxAiState>
  /** Patients with a receptionist draft waiting on a person (inbox_reply_drafts). */
  drafts: Set<string>
  /** Who took each paused conversation, by name (null once they have left the team). */
  pausedBy: Record<string, string | null>
}

/**
 * The states with the paused conversations laid over them: a person taking a
 * conversation over outranks whatever the messages say, as a lead's
 * ai_state = 'paused' does.
 */
export function withPauses(states: Record<string, InboxAiState>, paused: Iterable<string>): Record<string, InboxAiState> {
  const out = { ...states }
  for (const key of paused) out[key] = 'paused'
  return out
}

/**
 * The states for these patients' conversations, and which of them have a
 * draft waiting, read with the caller's own client (RLS scopes it to their
 * account). Empty when the receptionist is off.
 *
 * The drafts come from the same table as the handovers, so they cost no
 * extra request: a row with a body (the tick writes '-' when it read a
 * message and had nothing to say) that nobody has dealt with yet.
 */
export async function fetchPatientAiDetails(supabase: any, patientIds: string[]): Promise<PatientAiDetails> {
  if (patientIds.length === 0) return { states: {}, drafts: new Set(), pausedBy: {} }
  const since = new Date(Date.now() - SINCE_DAYS * 86_400_000).toISOString()
  const [{ data: config }, { data: rows }, { data: wa }, { data: app }, { data: pauses }] = await Promise.all([
    supabase.from('receptionist_config').select('enabled').maybeSingle(),
    supabase.from('inbox_reply_drafts').select('conversation_key, handed_over_at, body, dismissed_at').in('conversation_key', patientIds),
    supabase.from('whatsapp_messages').select('patient_id, created_at, sent_by_ai').in('patient_id', patientIds).eq('direction', 'outbound').is('template_name', null).is('rule_id', null).is('automation_action_id', null).gt('created_at', since).order('created_at', { ascending: false }).limit(1000),
    supabase.from('patient_app_messages').select('patient_id, created_at, sent_by_ai').in('patient_id', patientIds).eq('direction', 'outbound').gt('created_at', since).order('created_at', { ascending: false }).limit(1000),
    // Who took which conversation. An error (a database without the table
    // yet) reads as nothing paused, which is what it was before.
    supabase.from('inbox_ai_pauses').select('conversation_key, team_members:paused_by(full_name)').in('conversation_key', patientIds),
  ])
  if (!(config as { enabled?: boolean } | null)?.enabled) return { states: {}, drafts: new Set(), pausedBy: {} }
  const all = (rows ?? []) as { conversation_key: string; handed_over_at: string | null; body: string; dismissed_at: string | null }[]
  const handovers = all.filter((r): r is typeof r & { handed_over_at: string } => Boolean(r.handed_over_at))
  const drafts = new Set(all.filter((r) => !r.dismissed_at && r.body && r.body !== '-').map((r) => r.conversation_key))
  const pausedBy: Record<string, string | null> = {}
  for (const p of (pauses ?? []) as { conversation_key: string; team_members: { full_name: string | null } | null }[]) pausedBy[p.conversation_key] = p.team_members?.full_name ?? null
  const states = withPauses(aiStatesFromMessages(handovers, [...(wa ?? []), ...(app ?? [])] as AiOutbound[]), Object.keys(pausedBy))
  return { states, drafts, pausedBy }
}

/**
 * Pauses being written right now, laid over what a read found. A read that
 * began before the write landed would otherwise put the old state back, and
 * "Tomar el control" looked as if it had done nothing. `pending` maps a
 * patient to whether they are being paused (true) or handed back (false);
 * `myName` is who is pausing, for the banner.
 */
export function withPendingPauses(details: PatientAiDetails, pending: ReadonlyMap<string, boolean>, myName: string | null): PatientAiDetails {
  if (pending.size === 0) return details
  const states = { ...details.states }
  const pausedBy = { ...details.pausedBy }
  for (const [id, paused] of pending) {
    if (paused) {
      states[id] = 'paused'
      pausedBy[id] = pausedBy[id] ?? myName
    } else {
      // What it is underneath is read again once the hand-back lands.
      if (states[id] === 'paused') delete states[id]
      delete pausedBy[id]
    }
  }
  return { ...details, states, pausedBy }
}

/**
 * Takes a patient's conversation off the receptionist, in the name of
 * `teamMemberId` (the policy refuses anyone else's), or hands it back.
 * Both idempotent: pausing a paused one, or handing back one that is not,
 * succeeds. Returns the error message, or null.
 */
export async function setPatientAiPaused(supabase: any, accountId: string, patientId: string, paused: boolean, teamMemberId: string | null): Promise<string | null> {
  if (paused) {
    if (!teamMemberId) return 'No team member'
    const { error } = await supabase.from('inbox_ai_pauses').upsert({ account_id: accountId, conversation_key: patientId, paused_by: teamMemberId }, { onConflict: 'account_id,conversation_key', ignoreDuplicates: true })
    return error?.message ?? null
  }
  const { error } = await supabase.from('inbox_ai_pauses').delete().eq('account_id', accountId).eq('conversation_key', patientId)
  return error?.message ?? null
}

/**
 * Clears a patient's handover (inbox_reply_drafts.handed_over_at,
 * patientReplyDraft.ts): the receptionist may answer them again and the row
 * stops saying "Needs human". Returns the error message, or null.
 */
export async function clearPatientHandover(supabase: any, patientId: string): Promise<string | null> {
  const { error } = await supabase.from('inbox_reply_drafts').update({ handed_over_at: null }).eq('conversation_key', patientId)
  return error?.message ?? null
}

/**
 * The receptionist's draft waiting on a patient's thread
 * (receptionist-draft-cron, inbox_reply_drafts), keyed by the conversation --
 * the patient's id: read while it is not dismissed, and dismissed.
 */
export function patientReplyDraftStore(supabase: any, patientId: string) {
  return {
    load: async (): Promise<string | null> => {
      const { data } = await supabase.from('inbox_reply_drafts').select('body').eq('conversation_key', patientId).is('dismissed_at', null).maybeSingle()
      return data?.body ?? null
    },
    dismiss: async (): Promise<void> => {
      await supabase.from('inbox_reply_drafts').update({ dismissed_at: new Date().toISOString() }).eq('conversation_key', patientId).is('dismissed_at', null)
    },
  }
}

/**
 * Why a conversation was handed to a person: the latest note the receptionist
 * left saying so (receptionistSend.ts, announceHandover), without its fixed
 * opening. Null when no such note is in the thread.
 */
export function latestHandoverReason(notes: { author_id: string | null; body: string; created_at: string }[]): string | null {
  const handovers = notes.filter((n) => !n.author_id && /^(?:he pasado esta conversación|I passed this conversation)/i.test(n.body.trim()))
  const latest = handovers.sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  if (!latest) return null
  const match = /(?:motivo|reason):\s*(.+)$/is.exec(latest.body)
  return (match?.[1] ?? latest.body).trim()
}

/**
 * Who-answers changes not yet confirmed by a read that began after them,
 * keyed by conversation. A refresh already on its way when someone clicked
 * "Tomar el control" brought the old state back over the new one, so the
 * click looked as if it had done nothing.
 */
export function aiStateSettling<T>() {
  const settling = new Map<string, { value: T; seq: number }>()
  let reads = 0
  return {
    /** Call as a read starts; hand what it returns to `over`. */
    reading: () => ++reads,
    /** A change being saved: laid over every read until `saved` or `failed`. Returns it. */
    saving: (key: string, value: T): T => (settling.set(key, { value, seq: Infinity }), value),
    /** Saved as `value`: laid over the reads that began before now. Returns it. */
    saved: (key: string, value: T): T => (settling.set(key, { value, seq: ++reads }), value),
    failed: (key: string) => void settling.delete(key),
    /** What a read that began at `readAt` found, with a change still settling laid over it. */
    over<R>(key: string, read: R, readAt: number, lay: (read: R, value: T) => R): R {
      const s = settling.get(key)
      if (!s) return read
      if (s.seq < readAt) {
        settling.delete(key)
        return read
      }
      return lay(read, s.value)
    },
  }
}
