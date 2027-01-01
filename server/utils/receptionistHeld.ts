import { announceHandover, type ReceptionistTarget } from '~/server/utils/receptionistSend'
import { receptionistHandlesNewLeads } from '~/server/utils/receptionist'
import { NOT_AWAY } from '~/utils/receptionistAwayMessage'
import { answersWhatAPersonAsked, autoReplyNow, campaignNeedsNoAnswer, clinicOpenAt, needsNoAnswer, onlyAcknowledgesAPerson, onlySaysItWasAMistake, sentBySystem, UNSENT_DRAFT_MINUTES, UNSENT_DRAFT_OUTCOMES, type WordedMessage } from '~/utils/receptionistAutoReply'
import type { BusinessHours } from '~/utils/businessHours'
import { isAiPaused } from '~/server/utils/receptionistPause'

// A reply the receptionist held back because somebody from the clinic was in
// the conversation ('person'), or changed the patient's visits while it was
// being written ('diary'), picked up again once the hold ends.
//
// Held, it became a draft and the message counted as answered. A person who
// was on the conversation but did not answer that last message -- they had
// moved on, or thought the receptionist would -- left it unanswered for good:
// a patient sent an MRI at 19:03, four minutes after somebody at the desk
// had written, and nothing answered until they wrote again the next morning
// (29 Oct 2026). The tick that answers only runs while messages arrive, so
// it never came back to it.
//
// Run from handover-reminder-cron, every 15 minutes. For each held reply
// whose hold has ended (receptionist_reply_traces.held_until):
// - somebody has written since, they have written again, or a person has the
//   conversation now: nothing to do;
// - otherwise, if the receptionist answers on its own at this hour, it
//   answers the conversation again, from scratch -- the diary and the
//   conversation may have moved since the draft;
// - if it does not, a person is told there is a message nobody answered,
//   with the draft waiting (the usual handover: note, push, task).

/** Held replies looked at per tick. */
const MAX_PER_TICK = 50
/** Older than this, WhatsApp's 24-hour window is closing: a person's, by handover, not ours. */
const MAX_AGE_HOURS = 20

/** The reason a person is given when the receptionist is not answering now. */
export const UNANSWERED_AFTER_HOLD_REASON = 'Escribió cuando había alguien del equipo en la conversación y nadie le ha contestado después. Te he dejado un borrador: revísalo y envíaselo.'
/** The same when nothing was drafted, the conversation being the team's (personsConversation, or somebody in it). */
export const UNANSWERED_NO_DRAFT_REASON = 'Escribió en una conversación que lleva alguien del equipo y nadie le ha contestado en una hora. Contéstale tú.'

// A reply the receptionist only drafted -- the conversation was already with
// a person, the clinic answers by hand at that hour, or the reply allowance
// was spent -- is waiting for somebody to press send. Nothing used to tell
// anyone it was there: on Saturday 21 Nov 2026 a new patient asked at 13:13
// for morning times, the reply sat ready in the Inbox all weekend, and she
// had no answer until somebody happened to open it the next morning. A
// handover task already existed for her mother's case; it was due on a day
// the clinic was closed, so its reminder never fired either.
//
// So a draft nobody has sent or put away within the hour is handed over like
// any other unanswered message: a note, a push to the team -- whatever day it
// is -- and a task. Once per draft (resumed_at). Never re-answered on its
// own: whatever made it a draft still holds.

/** The reason a person is given for a draft nobody has sent. */
export const UNSENT_DRAFT_REASON = 'Tiene un mensaje sin contestar desde hace más de una hora. Te he dejado un borrador: revísalo y envíaselo, o contéstale tú.'

export async function resumeHeldReplies(supabase: any, opts: { url: string; secret: string; now?: Date }): Promise<{ key: string; outcome: string }[]> {
  const now = opts.now ?? new Date()
  const { data: held, error } = await supabase
    .from('receptionist_reply_traces')
    .select('id, account_id, conversation_key, kind, outcome, mode, model, answers_through, created_at')
    .in('outcome', ['held_person', 'held_diary'])
    .is('resumed_at', null)
    .lte('held_until', now.toISOString())
    .gt('created_at', new Date(now.getTime() - MAX_AGE_HOURS * 3600_000).toISOString())
    .order('held_until')
    .limit(MAX_PER_TICK)
  if (error) {
    console.error('[receptionist] could not read held replies:', error.message)
    return []
  }
  const { data: drafted, error: draftedError } = await supabase
    .from('receptionist_reply_traces')
    .select('id, account_id, conversation_key, kind, outcome, mode, model, answers_through, created_at')
    .in('outcome', [...UNSENT_DRAFT_OUTCOMES])
    .is('resumed_at', null)
    .lte('created_at', new Date(now.getTime() - UNSENT_DRAFT_MINUTES * 60_000).toISOString())
    .gt('created_at', new Date(now.getTime() - MAX_AGE_HOURS * 3600_000).toISOString())
    .order('created_at')
    .limit(MAX_PER_TICK)
  if (draftedError) console.error('[receptionist] could not read unsent drafts:', draftedError.message)
  const rows = [...(held ?? []), ...(drafted ?? [])] as HeldRow[]
  if (!rows.length) return []

  // Only the newest held reply per conversation: an older one is answered
  // by whatever is done for the newer.
  const newest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    const seen = newest.get(row.conversation_key)
    if (!seen || row.created_at > seen.created_at) newest.set(row.conversation_key, row)
  }
  const older = rows.filter((row) => newest.get(row.conversation_key)!.id !== row.id).map((row) => row.id)
  if (older.length) await supabase.from('receptionist_reply_traces').update({ resumed_at: now.toISOString(), resume_outcome: 'superseded' }).in('id', older).is('resumed_at', null)

  const accountIds = [...new Set(rows.map((r) => r.account_id))]
  const [answering, open] = await Promise.all([accountsAnsweringNow(supabase, accountIds, now), accountsOpenNow(supabase, accountIds, now)])
  const done: { key: string; outcome: string }[] = []
  for (const row of newest.values()) {
    try {
      const outcome = await resumeOne(supabase, row, answering.has(row.account_id), opts, open.get(row.account_id) ?? null)
      if (outcome) done.push({ key: row.conversation_key, outcome })
    } catch (err) {
      console.error(`[receptionist] could not resume the held reply in ${row.conversation_key}:`, (err as Error)?.message ?? err)
    }
  }
  return done
}

/** The conversation's last messages, oldest first, as the checks below read them. */
async function recentMessages(supabase: any, accountId: string, leadId: string | null, patientId: string | null): Promise<WordedMessage[]> {
  const recent = (query: any) => query.eq('account_id', accountId).order('created_at', { ascending: false }).limit(10)
  const columns = 'direction, body_preview, created_at, sent_by_ai, template_name, rule_id, automation_action_id, origin'
  const reads: Promise<{ data: unknown[] | null }>[] = []
  if (leadId) reads.push(recent(supabase.from('whatsapp_messages').select(columns).eq('lead_id', leadId)))
  if (patientId) {
    reads.push(recent(supabase.from('whatsapp_messages').select(columns).eq('patient_id', patientId)))
    reads.push(recent(supabase.from('patient_app_messages').select('direction, body, created_at, sent_by_ai').eq('patient_id', patientId)))
  }
  type Row = { direction: string; body_preview?: string | null; body?: string | null; created_at: string; sent_by_ai?: boolean | null; template_name?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null }
  return (await Promise.all(reads))
    .flatMap(({ data }) => (data ?? []) as Row[])
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
    .map((m) => ({ direction: m.direction, body: m.body_preview ?? m.body ?? '', createdAt: m.created_at, sentByAi: m.sent_by_ai === true, automated: sentBySystem(m) }))
}

/**
 * Whether everything they wrote since the clinic last wrote wants no answer:
 * courtesy ("Vale, gracias", a thanks, an emoji: campaignNeedsNoAnswer), or
 * only that their last message was a mistake (onlySaysItWasAMistake).
 */
function nothingToAnswer(messages: WordedMessage[]): boolean {
  const since: string[] = []
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.direction !== 'inbound') break
    since.unshift(messages[i]!.body)
  }
  return campaignNeedsNoAnswer(since) || onlySaysItWasAMistake(since) || needsNoAnswer(since)
}

type HeldRow = { id: string; account_id: string; conversation_key: string; kind: 'lead' | 'patient'; outcome?: string; answers_through: string | null; created_at: string; model?: string | null; mode?: string | null }

async function resumeOne(
  supabase: any,
  row: HeldRow,
  answeringNow: boolean,
  opts: { url: string; secret: string },
  // The clinic is open now: somebody from the team is about. Null: it has no
  // hours set, unknown.
  clinicOpen: boolean | null = false,
): Promise<string | null> {
  const leadId = row.kind === 'lead' ? row.conversation_key.replace(/^lead:/, '') : null
  const patientId = row.kind === 'patient' ? row.conversation_key : null
  const settle = async (outcome: string) => {
    // Claimed: a second tick that read the same row finds it taken.
    const { data } = await supabase.from('receptionist_reply_traces').update({ resumed_at: new Date().toISOString(), resume_outcome: outcome }).eq('id', row.id).is('resumed_at', null).select('id')
    return (data ?? []).length > 0
  }

  // Anything in the conversation since the reply was held: somebody wrote
  // (not a reminder or an automation), or they did.
  const since = row.created_at
  const after = (query: any) => query.eq('account_id', row.account_id).gt('created_at', since).limit(1)
  const outbound = (query: any) => after(query).eq('direction', 'outbound')
  const notAutomated = (query: any) => query.is('template_name', null).is('rule_id', null).is('automation_action_id', null).or(NOT_AWAY)
  const wrote: Promise<{ data: unknown[] | null }>[] = []
  const theyWrote: Promise<{ data: unknown[] | null }>[] = []
  const inboundAfter = row.answers_through ?? since
  const inbound = (query: any) => query.eq('account_id', row.account_id).eq('direction', 'inbound').gt('created_at', inboundAfter).limit(1)
  if (leadId) {
    wrote.push(notAutomated(outbound(supabase.from('whatsapp_messages').select('id')).eq('lead_id', leadId)))
    theyWrote.push(inbound(supabase.from('whatsapp_messages').select('id')).eq('lead_id', leadId))
  }
  if (patientId) {
    wrote.push(notAutomated(outbound(supabase.from('whatsapp_messages').select('id')).eq('patient_id', patientId)))
    wrote.push(outbound(supabase.from('patient_app_messages').select('id')).eq('patient_id', patientId))
    theyWrote.push(inbound(supabase.from('whatsapp_messages').select('id')).eq('patient_id', patientId))
    theyWrote.push(inbound(supabase.from('patient_app_messages').select('id')).eq('patient_id', patientId))
  }
  if ((await Promise.all(wrote)).some(({ data }) => (data ?? []).length > 0)) return (await settle('answered')) ? 'answered' : null
  // Their visits changed since, by anyone: what they agreed with a person was
  // done, and the confirmation that followed is a template, which the check
  // above does not count. Three "nadie le ha contestado" tasks were opened
  // after the owner had booked exactly what each had accepted (14 Dec 2026).
  if (patientId) {
    const { data: changed } = await supabase.from('audit_logs').select('id').eq('account_id', row.account_id).eq('entity_type', 'appointment').eq('patient_id', patientId).gt('created_at', inboundAfter).limit(1)
    if ((changed ?? []).length > 0) return (await settle('answered')) ? 'answered' : null
  }
  // Their newer message is the tick's: it is due there, and answered whole.
  if ((await Promise.all(theyWrote)).some(({ data }) => (data ?? []).length > 0)) return (await settle('superseded')) ? 'superseded' : null

  // Held with nothing written: the receptionist only drafts there and the
  // conversation is the team's (patientReplyDraft.ts, receptionistDraft.ts).
  const undrafted = row.outcome === 'held_person' && row.mode === 'draft' && !row.model
  // A person has the conversation, or put the draft away.
  let name = 'Paciente'
  let channel: string = 'whatsapp'
  if (leadId) {
    const { data: lead } = await supabase.from('leads').select('full_name, ai_state, ai_draft_body').eq('id', leadId).eq('account_id', row.account_id).maybeSingle()
    if (!lead || !['handling', 'none'].includes(lead.ai_state)) return (await settle('person')) ? 'person' : null
    if (!lead.ai_draft_body && !undrafted) return (await settle('dismissed')) ? 'dismissed' : null
    name = lead.full_name ?? 'Lead'
    const { data: last } = await supabase.from('whatsapp_messages').select('channel').eq('lead_id', leadId).eq('direction', 'inbound').order('created_at', { ascending: false }).limit(1).maybeSingle()
    channel = last?.channel ?? 'whatsapp'
  } else if (patientId) {
    const { data: draft } = await supabase.from('inbox_reply_drafts').select('dismissed_at, handed_over_at').eq('account_id', row.account_id).eq('conversation_key', patientId).maybeSingle()
    if (draft?.dismissed_at && !undrafted) return (await settle('dismissed')) ? 'dismissed' : null
    if (draft?.handed_over_at && draft.handed_over_at > since) return (await settle('person')) ? 'person' : null
    // Taken off the receptionist ("Tomar el control"): a person has it.
    if (await isAiPaused(supabase, row.account_id, patientId)) return (await settle('person')) ? 'person' : null
    const { data: patient, error: patientError } = await supabase.from('patients').select('first_name').eq('id', patientId).eq('account_id', row.account_id).maybeSingle()
    // Deleted (or merged into another record) since the reply was held:
    // there is nobody left to answer here, and the handover task's
    // patient_id would fail its foreign key (Sentry JAVASCRIPT-NUXT-3W,
    // 14 Dec 2026). A merge moves the messages to the survivor, whose own
    // conversation is answered there.
    if (!patient && !patientError) return (await settle('patient_gone')) ? 'patient_gone' : null
    name = patient?.first_name ?? name
    const [{ data: wa }, { data: app }] = await Promise.all([
      supabase.from('whatsapp_messages').select('created_at, channel').eq('patient_id', patientId).eq('direction', 'inbound').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('patient_app_messages').select('created_at').eq('patient_id', patientId).eq('direction', 'inbound').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    ])
    channel = app?.created_at && (!wa?.created_at || app.created_at > wa.created_at) ? 'app' : wa?.channel === 'sms' ? 'sms' : 'whatsapp'
  }

  const unsentDraft = (UNSENT_DRAFT_OUTCOMES as readonly string[]).includes(row.outcome ?? '')

  // A draft nobody sent for "Vale, gracias" after a colleague's message is
  // not a question waiting: it was answered by not answering. It made a
  // "mensaje sin contestar" task all the same (3 Dec 2026). Nor is a reply
  // held for "Pues me he equivocado de nombre", written after a colleague's
  // message: it became a task saying nobody had answered her (11 Dec 2026).
  const messages = await recentMessages(supabase, row.account_id, leadId, patientId)
  if (nothingToAnswer(messages) || onlyAcknowledgesAPerson(messages)) {
    return (await settle('dismissed')) ? 'dismissed' : null
  }

  // Answering on its own now, and still switched on and paid for: answered
  // again from scratch, as if they had just written. Not a draft it chose
  // to leave: that would only be drafted again.
  // Held because somebody from the clinic was talking to them, with the
  // clinic open: what they said was said to that person, so it is theirs to
  // answer. Answered by the receptionist an hour later instead, it stepped
  // into conversations a colleague was having -- "no encuentro ninguna cita
  // tuya para mañana" to somebody a colleague had just booked -- and the
  // colleague apologised for "el asistente virtual que se mete" (25 such
  // replies in 21 conversations at one clinic, 21 Nov - 1 Dec 2026). Out of
  // hours nobody is about, and the receptionist still answers: an MRI sent at
  // 19:03 sat unanswered until morning when it did not (29 Oct 2026).
  // A clinic with no opening hours is not known to be closed: somebody who
  // was writing an hour ago may well be there. And an answer to what a person
  // asked or proposed is theirs at any hour (answersWhatAPersonAsked): it was
  // resent to an owner's patients twice in three days at a clinic with no
  // hours set (7 and 9 Dec 2026).
  const theirConversation = row.outcome === 'held_person' && (clinicOpen !== false || answersWhatAPersonAsked(messages))
  if (!unsentDraft && !undrafted && !theirConversation && answeringNow && (await receptionistHandlesNewLeads(supabase, row.account_id))) {
    if (!(await settle('resent'))) return null
    const { error } = await supabase.rpc('dispatch_receptionist_reply', {
      p_url: opts.url,
      p_secret: opts.secret,
      p_body: { kind: row.kind, id: leadId ?? patientId, accountId: row.account_id, send: true },
    })
    if (error) {
      console.error(`[receptionist] could not dispatch the held reply in ${row.conversation_key}:`, error.message)
      await supabase.from('receptionist_reply_traces').update({ resumed_at: null, resume_outcome: null }).eq('id', row.id)
      return null
    }
    return 'resent'
  }

  // Not answering now: a person is told, with the draft there for them.
  if (!(await settle('handed_over'))) return null
  const target: ReceptionistTarget = leadId ? { kind: 'lead', leadId, channel } : { kind: 'patient', patientId: patientId!, channel: channel === 'app' || channel === 'sms' ? channel : 'whatsapp' }
  await announceHandover(supabase, row.account_id, target, name, unsentDraft ? UNSENT_DRAFT_REASON : undrafted ? UNANSWERED_NO_DRAFT_REASON : UNANSWERED_AFTER_HOLD_REASON)
  return 'handed_over'
}

/** Whether each account's first clinic is open at `now` by its hours (clinicOpenAt): null with no hours set. */
async function accountsOpenNow(supabase: any, accountIds: string[], now: Date): Promise<Map<string, boolean | null>> {
  const open = new Map<string, boolean | null>()
  if (!accountIds.length) return open
  const { data: clinics } = await supabase.from('clinics').select('account_id, timezone, business_hours, created_at').in('account_id', accountIds).is('archived_at', null).order('created_at')
  for (const clinic of (clinics ?? []) as { account_id: string; timezone: string | null; business_hours: BusinessHours | null }[]) {
    if (!open.has(clinic.account_id)) open.set(clinic.account_id, clinicOpenAt(now, clinic.timezone, clinic.business_hours))
  }
  return open
}

/** Accounts whose receptionist answers on its own at `now` (utils/receptionistAutoReply.ts). */
export async function accountsAnsweringNow(supabase: any, accountIds: string[], now: Date): Promise<Set<string>> {
  if (!accountIds.length) return new Set()
  const [{ data: configs }, { data: clinics }] = await Promise.all([
    supabase.from('receptionist_config').select('account_id, after_hours, answer_during_hours').in('account_id', accountIds),
    supabase.from('clinics').select('account_id, timezone, business_hours, created_at').in('account_id', accountIds).is('archived_at', null).order('created_at'),
  ])
  const firstClinic = new Map<string, { timezone: string | null; business_hours: BusinessHours | null }>()
  for (const clinic of (clinics ?? []) as { account_id: string; timezone: string | null; business_hours: BusinessHours | null }[]) {
    if (!firstClinic.has(clinic.account_id)) firstClinic.set(clinic.account_id, clinic)
  }
  const answering = new Set<string>()
  for (const config of (configs ?? []) as { account_id: string; after_hours: boolean | null; answer_during_hours: boolean | null }[]) {
    const clinic = firstClinic.get(config.account_id)
    const open = clinicOpenAt(now, clinic?.timezone, clinic?.business_hours)
    if (autoReplyNow({ afterHours: config.after_hours ?? false, answerDuringHours: config.answer_during_hours ?? false }, open)) answering.add(config.account_id)
  }
  return answering
}
