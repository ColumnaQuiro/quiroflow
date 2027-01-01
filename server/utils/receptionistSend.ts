import { NOT_AWAY } from '~/utils/receptionistAwayMessage'
import type { H3Event } from 'h3'
import { textLanguage, type CheckedLanguage } from '~/utils/receptionistLanguageCheck'
import { sendInboxMessage, withChoiceLines } from '~/server/utils/inboxSend'
import type { WhatsAppChoices } from '~/server/utils/whatsappSend'
import { CANCELLATION_REASON_BUTTON, cancellationReasonRows, choiceLanguage } from '~/utils/cancellationReason'
import { slotChoices, type OfferedSlot } from '~/utils/receptionistConversion'
import { notifyInboxTeamMembers, sendPushToPatients } from '~/server/utils/pushNotifications'
import { changesTheDiary, offersPastTimeToday } from '~/utils/receptionistAutoReply'
import { handedOverReply } from '~/utils/receptionistFollowThrough'
import { withTeamBackOn, type TeamBackOn } from '~/utils/receptionistHandover'
import { VISIT_SOON_HOURS, handoverTaskTitle, withOwnCancellation } from '~/utils/handoverReminder'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { sendWebchatText } from '~/server/utils/webchat'
import { sendMessengerToLead } from '~/server/utils/messengerSend'
import { sendInstagramToLead } from '~/server/utils/instagramSend'
import { HANDOVER_NOTE_PREFIX } from '~/utils/receptionistSuggestions'
import { accountRegionOf } from '~/server/utils/accountMoney'
import { sendReceptionistSms } from '~/server/utils/smsSend'
import { toUsWords } from '~/utils/receptionistUsClinic'
import { staffNoteInEnglish } from '~/utils/receptionistStaffNotesEn'
import { replyAsSms } from '~/utils/smsText'

// The AI receptionist sending a reply on its own, and passing a conversation
// to a person -- what receptionist-draft-cron does instead of leaving a draft
// when the clinic's hours switches say so (utils/receptionistAutoReply.ts).
//
// A WhatsApp reply goes through sendInboxMessage, the Inbox composer's own
// send, so it is held to everything a person's reply is: the 24-hour window,
// the minor check, the number they last wrote from, the message row on the
// right thread. ("Do not contact" does not stop a reply to someone who wrote
// in, for a person or for the receptionist: see inboxSend.ts.) Only the row says sent_by_ai. An app reply is the
// patient_app_messages row plus the push to their phone that
// /api/patient-messages/send gives a person's reply.

/** The reasons for cancelling, as the list sent with ask_why_cancelled's reply, in their language. */
export function reasonChoices(preferredLanguage: string | null | undefined): WhatsAppChoices {
  const language = choiceLanguage(preferredLanguage)
  return { button: CANCELLATION_REASON_BUTTON[language], rows: cancellationReasonRows(language) }
}

/**
 * What goes under a reply to tap, from how it was written: the reasons for
 * cancelling (ask_why_cancelled), the times it offers (offer_times), or
 * nothing.
 */
export function replyChoices(
  run: { choices: 'cancellation_reason' | 'times' | null; offeredSlots: OfferedSlot[] },
  preferredLanguage: string | null | undefined,
  // The words they go under: the buttons speak the reply's language. Spanish
  // text went out with "• Another day" under it, from a record marked
  // English; the patient tapped it and the rest of the conversation went on in
  // English to somebody who writes Spanish (24 Nov 2026).
  replyText?: string | null,
): WhatsAppChoices | null {
  const language = (replyText ? textLanguage(replyText) : null) ?? preferredLanguage
  if (run.choices === 'cancellation_reason') return reasonChoices(language)
  if (run.choices === 'times' && run.offeredSlots.length) return slotChoices(run.offeredSlots, choiceLanguage(language))
  return null
}

export type ReceptionistTarget =
  /** `channel`: the one they last wrote on, which the reply goes back on. WhatsApp when unsaid. */
  | { kind: 'lead'; leadId: string; channel?: string }
  | { kind: 'patient'; patientId: string; channel: 'whatsapp' | 'app' | 'sms' }

/**
 * Sends `text` as the receptionist. Throws when it cannot be sent (e.g.
 * outside WhatsApp's window). `choices` go as a list to tap on WhatsApp, and
 * as lines under the text anywhere that has no such thing.
 */
export async function sendAsReceptionist(event: H3Event, service: any, accountId: string, target: ReceptionistTarget, written: string, offered?: WhatsAppChoices | null) {
  // Written on a 24-hour clock everywhere before this; a US clinic's patients
  // read "3:30 PM" (utils/receptionistUsClinic.ts).
  const us = (await accountRegionOf(service, accountId)) === 'us'
  const message = us ? toUsWords(written) : written
  const choices = us && offered ? { ...offered, rows: offered.rows.map((row) => ({ ...row, title: toUsWords(row.title) })) } : offered
  if (target.channel === 'sms') {
    await sendReceptionistSms(service, accountId, target.kind === 'lead' ? { leadId: target.leadId } : { patientId: target.patientId }, replyAsSms(message, choices?.rows.map((row) => row.title) ?? []))
    return
  }
  const onWhatsApp = target.kind === 'lead' ? !target.channel || target.channel === 'whatsapp' : target.channel === 'whatsapp'
  const text = choices?.rows.length && !onWhatsApp ? withChoiceLines(message, choices) : message
  if (target.kind === 'patient' && target.channel === 'app') {
    const { error } = await service
      .from('patient_app_messages')
      .insert({ account_id: accountId, patient_id: target.patientId, direction: 'outbound', body: text.slice(0, 4000), sent_by_ai: true })
    if (error) throw new Error(`could not store the app reply: ${error.message}`)
    const { data: account } = await service.from('accounts').select('name').eq('id', accountId).maybeSingle()
    await sendPushToPatients(service, accountId, [target.patientId], { title: account?.name ?? 'Your clinic', body: text, data: { type: 'patient_app_message' } })
    return
  }
  // The website chat, Messenger and Instagram have no phone number for sendInboxMessage
  // to address: each has its own send, the one the Inbox composer uses too.
  if (target.kind === 'lead' && target.channel === 'webchat') {
    await sendWebchatText(service, accountId, target.leadId, text, { sentByAi: true })
    return
  }
  if (target.kind === 'lead' && target.channel === 'messenger') {
    await sendMessengerToLead(service, accountId, target.leadId, text, { sentByAi: true })
    return
  }
  if (target.kind === 'lead' && target.channel === 'instagram') {
    await sendInstagramToLead(service, accountId, target.leadId, text, { sentByAi: true })
    return
  }
  // sendInboxMessage reads only the sender's account; the receptionist has no
  // team member of its own.
  const sender = { supabase: service, teamMember: { account_id: accountId } } as unknown as Parameters<typeof sendInboxMessage>[1]
  const withChoices = choices?.rows.length && onWhatsApp ? { choices } : {}
  await sendInboxMessage(event, sender, target.kind === 'lead' ? { leadId: target.leadId, text, sentByAi: true, ...withChoices } : { patientId: target.patientId, text, sentByAi: true, ...withChoices })
}

/**
 * The times of their own visits today that have already begun, as "HH:MM" in
 * the clinic's time (offersPastTimeToday). A lead's, through the patient
 * record it became. Read only when a reply names a past time today.
 */
async function ownVisitTimesToday(service: any, accountId: string, who: { patientId: string | null; leadId: string | null }, timeZone: string): Promise<string[]> {
  let patientId = who.patientId
  if (!patientId && who.leadId) {
    const { data: lead } = await service.from('leads').select('patient_id').eq('id', who.leadId).eq('account_id', accountId).maybeSingle()
    patientId = lead?.patient_id ?? null
  }
  if (!patientId) return []
  const now = new Date()
  const { data } = await service
    .from('appointments')
    .select('starts_at')
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .is('deleted_at', null)
    .neq('status', 'cancelled')
    .gt('starts_at', new Date(now.getTime() - 86_400_000).toISOString())
    .lte('starts_at', now.toISOString())
    .limit(10)
  const day = (at: Date) => at.toLocaleDateString('en-CA', { timeZone })
  const today = day(now)
  return ((data ?? []) as { starts_at: string }[])
    .map((a) => new Date(a.starts_at))
    .filter((at) => day(at) === today)
    .map((at) => at.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }))
}

/**
 * Why a reply written from the diary as it was at `readAt` must not go out
 * now, or null -- checked again in the last moment before sending, because a
 * reply takes seconds to write and the front desk does not wait for it.
 *
 * 'person' -- somebody from the clinic wrote in the conversation meanwhile.
 * 'diary' -- one of this patient's visits was booked, moved, cancelled or
 *   had meanwhile by anyone but the receptionist. The team moved a visit to
 *   12:30 and, a minute later, the reply read the 12:30 as taken and told the
 *   patient "me he confundido, es a las 13:30" (22 Oct 2026); the same thing
 *   happened with 18:15 the same afternoon.
 * 'past_time' -- it offers a time today that has already gone by
 *   (offersPastTimeToday).
 * 'newer_message' -- they wrote again after `newestInboundAt`, the newest
 *   message the reply answers. Asked about Monday the 9th, a patient wrote
 *   "El 11" while the reply was being written, and got "el lunes 9 no tengo
 *   nada" a few seconds after saying they wanted the 11th (31 Oct 2026).
 *   Passed only while nothing in the reply changed the diary: a reply saying
 *   what it booked or cancelled goes out whatever they wrote meanwhile.
 *
 * 'person' and 'diary' are a person on the conversation: the reply stays a
 * draft for them, as autoReplyHeldBack's 'person' does. A past time has
 * nobody on it, so the caller hands it over. A newer message is simply
 * answered on the next tick, with the reply thrown away (dropSupersededReply).
 */
/**
 * Tells them their message went to a person (HANDED_OVER_REPLY), when the
 * receptionist could not write a reply -- unless a person has written to
 * them, or changed their visits, since it read the conversation: then a
 * person is already on it. Whether it was sent; a failure is logged and
 * left to the handover, which is announced either way.
 */
export async function tellHandedOver(
  event: H3Event,
  service: any,
  accountId: string,
  target: ReceptionistTarget,
  who: { patientId: string | null; leadId: string | null },
  readAt: string,
  timeZone: string,
  // The day the team is back when nobody can answer today (teamAnswersOn): the message says it.
  teamBackOn: TeamBackOn | null = null,
  // The language they write in (theirLanguage): the fixed words go out in it, Spanish when unknown.
  language: CheckedLanguage | null = null,
): Promise<boolean> {
  const text = withTeamBackOn(handedOverReply(language), teamBackOn, language === 'en' ? 'en' : 'es')
  const held = await heldBackBeforeSending(service, accountId, who, readAt, text, timeZone)
  if (held === 'person' || held === 'diary') return false
  try {
    await sendAsReceptionist(event, service, accountId, target, text)
    return true
  } catch (err) {
    console.error('[receptionist] could not say it was handed over:', (err as Error)?.message ?? err)
    return false
  }
}

export async function heldBackBeforeSending(
  service: any,
  accountId: string,
  who: { patientId: string | null; leadId: string | null },
  readAt: string,
  text: string,
  timeZone: string,
  newestInboundAt: string | null = null,
): Promise<'person' | 'diary' | 'past_time' | 'newer_message' | null> {
  if (offersPastTimeToday(text, new Date(), timeZone) && offersPastTimeToday(text, new Date(), timeZone, await ownVisitTimesToday(service, accountId, who, timeZone))) return 'past_time'

  // A person's message: not the receptionist's, not a template or automation.
  const byPerson = (query: any) => query.eq('account_id', accountId).eq('direction', 'outbound').not('sent_by_ai', 'is', true).gt('created_at', readAt).limit(1)
  const reads: Promise<{ data: unknown[] | null }>[] = []
  if (who.leadId) reads.push(byPerson(service.from('whatsapp_messages').select('id')).eq('lead_id', who.leadId).is('template_name', null).is('rule_id', null).is('automation_action_id', null).or(NOT_AWAY))
  if (who.patientId) {
    reads.push(byPerson(service.from('whatsapp_messages').select('id')).eq('patient_id', who.patientId).is('template_name', null).is('rule_id', null).is('automation_action_id', null).or(NOT_AWAY))
    reads.push(byPerson(service.from('patient_app_messages').select('id')).eq('patient_id', who.patientId))
  }
  const written = await Promise.all(reads)
  if (written.some(({ data }) => (data ?? []).length > 0)) return 'person'

  if (who.patientId) {
    const { data: changes } = await service
      .from('audit_logs')
      .select('action, changes')
      .eq('account_id', accountId)
      .eq('entity_type', 'appointment')
      .eq('patient_id', who.patientId)
      // Not its own booking in this same reply. A row with no actor is
      // somebody's, so it counts.
      .or('actor.is.null,actor.neq.receptionist')
      .gt('created_at', readAt)
      .limit(20)
    if (((changes ?? []) as { action: string; changes: Record<string, unknown> | null }[]).some(changesTheDiary)) return 'diary'
  }

  if (newestInboundAt) {
    const theirs = (query: any) => query.eq('account_id', accountId).eq('direction', 'inbound').gt('created_at', newestInboundAt).limit(1)
    const newer: Promise<{ data: unknown[] | null }>[] = []
    if (who.leadId) newer.push(theirs(service.from('whatsapp_messages').select('id')).eq('lead_id', who.leadId))
    if (who.patientId) {
      newer.push(theirs(service.from('whatsapp_messages').select('id')).eq('patient_id', who.patientId))
      newer.push(theirs(service.from('patient_app_messages').select('id')).eq('patient_id', who.patientId))
    }
    if ((await Promise.all(newer)).some(({ data }) => (data ?? []).length > 0)) return 'newer_message'
  }
  return null
}

/** The handover note when a reply was held back for offering a time already gone. */
export const PAST_TIME_REASON = 'Mi respuesta ofrecía una hora de hoy que ya había pasado; la he dejado como borrador para que la revises.'

/** The Inbox's key for the conversation: a patient's id, or lead:<id>. */
export function conversationKeyFor(target: ReceptionistTarget): string {
  return target.kind === 'lead' ? `lead:${target.leadId}` : target.patientId
}

/**
 * An internal note in the conversation by "Recepcionista IA" (NoteBubble.vue:
 * a note with no author) -- seen by the team, never sent. What it did that a
 * person may need to check or undo: a handover, a visit it booked or moved.
 */
export async function noteInConversation(service: any, accountId: string, target: ReceptionistTarget, written: string) {
  const body = (await accountRegionOf(service, accountId)) === 'us' ? staffNoteInEnglish(written) : written
  const { error } = await service.from('inbox_notes').insert({ account_id: accountId, conversation_key: conversationKeyFor(target), author_id: null, body: body.slice(0, 2000), mentions: [] })
  if (error) console.error('[receptionist] could not leave a note in the conversation:', error.message)
}

/**
 * The receptionist passed this conversation to a person: an internal note in
 * the thread saying why (seen by the team, never sent), and a push to whoever
 * the Inbox notifies about it. The caller records the state that keeps the
 * receptionist quiet there (a lead's ai_state, a patient's handed_over_at).
 */
export async function announceHandover(service: any, accountId: string, target: ReceptionistTarget, personName: string, givenReason: string) {
  const { timeZone, patientId } = await whoAndWhere(service, accountId, target)
  const us = (await accountRegionOf(service, accountId)) === 'us'
  const told = withOwnCancellation(givenReason, await ownCancellation(service, accountId, patientId, givenReason), timeZone)
  const reason = us ? staffNoteInEnglish(told) : told
  // Mejoras sugeridas finds the week's handovers by this note (receptionistSuggestions.ts).
  await noteInConversation(service, accountId, target, `${HANDOVER_NOTE_PREFIX}${reason}`)
  await notifyInboxTeamMembers(service, accountId, us ? `${personName} · needs a person` : `${personName} · necesita a una persona`, reason, {
    type: target.kind === 'patient' && target.channel === 'app' ? 'patient_app_message' : 'whatsapp_message',
    key: conversationKeyFor(target),
  })
  await handoverTask(service, accountId, target, personName, reason, { timeZone, patientId, us })
}

/** The patient behind the conversation (a lead's, once it has one) and the clinic's zone. */
async function whoAndWhere(service: any, accountId: string, target: ReceptionistTarget): Promise<{ timeZone: string; patientId: string | null }> {
  try {
    const [{ data: clinics }, { data: lead }] = await Promise.all([
      service.from('clinics').select('timezone').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1),
      target.kind === 'lead' ? service.from('leads').select('patient_id').eq('id', target.leadId).eq('account_id', accountId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    return { timeZone: ((clinics ?? []) as { timezone: string | null }[])[0]?.timezone || DEFAULT_CLINIC_TIMEZONE, patientId: target.kind === 'patient' ? target.patientId : (lead?.patient_id ?? null) }
  } catch {
    return { timeZone: DEFAULT_CLINIC_TIMEZONE, patientId: target.kind === 'patient' ? target.patientId : null }
  }
}

/**
 * When the receptionist itself cancelled a visit of theirs in the last day,
 * read only for a reason that speaks of one already cancelled: null otherwise.
 */
async function ownCancellation(service: any, accountId: string, patientId: string | null, reason: string): Promise<string | null> {
  if (!patientId || !/cancelad|anulad/i.test(reason)) return null
  try {
    const { data } = await service
      .from('audit_logs')
      .select('created_at, changes')
      .eq('account_id', accountId)
      .eq('entity_type', 'appointment')
      .eq('patient_id', patientId)
      .eq('actor', 'receptionist')
      .gt('created_at', new Date(Date.now() - 86_400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(10)
    return ((data ?? []) as { created_at: string; changes: { status?: { to?: string | null } } | null }[]).find((row) => row.changes?.status?.to === 'cancelled')?.created_at ?? null
  } catch {
    return null
  }
}

/** Their next booked visit within VISIT_SOON_HOURS, or null. */
async function visitSoon(service: any, accountId: string, patientId: string | null): Promise<string | null> {
  if (!patientId) return null
  const now = Date.now()
  const { data } = await service
    .from('appointments')
    .select('starts_at')
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .gt('starts_at', new Date(now).toISOString())
    .lte('starts_at', new Date(now + VISIT_SOON_HOURS * 3600_000).toISOString())
    .order('starts_at')
    .limit(1)
  return ((data ?? []) as { starts_at: string }[])[0]?.starts_at ?? null
}

/**
 * The handover in Mi día as well: a task for whoever answers patients
 * (inbox_task_role_id), until somebody ticks it off. A push is gone once it is
 * swiped away, and a patient told "mi compañera te escribirá" about cancelling
 * a visit still had it booked the next morning. Overdue and unanswered, it
 * earns one more push (handover-reminder-cron). Best-effort -- the note and
 * the push have already gone out.
 */
async function handoverTask(service: any, accountId: string, target: ReceptionistTarget, personName: string, reason: string, who: { timeZone: string; patientId: string | null; us: boolean }) {
  try {
    const { data: roleId } = await service.rpc('inbox_task_role_id', { p_account_id: accountId })
    if (!roleId) return
    const { error } = await service.from('staff_tasks').insert({
      account_id: accountId,
      role_id: roleId,
      patient_id: target.kind === 'patient' ? target.patientId : null,
      lead_id: target.kind === 'lead' ? target.leadId : null,
      title: handoverTaskTitle(personName, reason, await visitSoon(service, accountId, who.patientId), who.timeZone, new Date(), who.us),
      due_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
      // What handover-reminder-cron looks for: still open and overdue, with
      // nobody having written since, it pushes the team once more.
      receptionist_handover: true,
    })
    if (error) console.error('[receptionist] could not add the handover task:', error.message)
  } catch (err) {
    console.error('[receptionist] could not add the handover task:', (err as Error)?.message ?? err)
  }
}
