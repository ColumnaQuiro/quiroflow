import { accountRegionOf } from '~/server/utils/accountMoney'
import { fromUsClock } from '~/utils/receptionistUsClinic'
import type { H3Event } from 'h3'
import { announceHandover, noteInConversation, sendAsReceptionist, type ReceptionistTarget } from '~/server/utils/receptionistSend'
import { accountsAnsweringNow } from '~/server/utils/receptionistHeld'
import { receptionistServiceClient } from '~/server/utils/receptionistAudit'
import { isAiPaused } from '~/server/utils/receptionistPause'
import { hasReceptionist } from '~/server/utils/requireGrowth'
import { afterUnattendedCancellation } from '~/server/utils/unattendedCancellation'
import { isWithin24hWindow } from '~/server/utils/whatsappSend'
import { DEFAULT_CLINIC_TIMEZONE, wallClockToUtc } from '~/utils/clinicClock'
import { followUpLanguage } from '~/utils/receptionistConversion'
import { AWAY_ORIGIN } from '~/utils/receptionistAwayMessage'
import { matchAcceptedSlot, type StoredOfferSlot } from '~/utils/receptionistOffers'
import {
  UNCHOSEN_MOVE_MAX_AGE_HOURS,
  UNCHOSEN_MOVE_QUIET_MINUTES,
  UNCHOSEN_MOVE_REQUEST_WINDOW_HOURS,
  asksToMoveVisit,
  confirmsVisitStays,
  givesUpTheVisit,
  keepsTheVisit,
  unchosenMoveCancelledText,
  unchosenMoveDue,
  unchosenMoveNote,
  unchosenMoveVisitInWords,
} from '~/utils/receptionistUnchosenMove'

// The visit somebody asked to change, cancelled once they chose no new time
// (utils/receptionistUnchosenMove.ts says why).
//
// Run from handover-reminder-cron, every 15 minutes, before the job that
// hands an unanswered move to a person (receptionistPendingCancel.ts): what
// this cancels, that one no longer has to pass on. For each open offer the
// receptionist made to move a visit (receptionist_offers.move_visit_on):
// - they asked to change it, in the two days before the offer, in words or
//   with the reminder's button -- an offer the clinic made unasked (an
//   earlier first visit) is left alone;
// - what they wrote gives the visit up: a question whether it could be
//   another time ("¿podría ser a las 18h?") does not (givesUpTheVisit);
// - nothing since says they keep it, and no time of the offer was chosen
//   (handOverAcceptedUnbooked looks after a choice the diary lacks);
// - nobody from the clinic has written since, the conversation is not
//   handed over or paused, and the receptionist is answering now;
// - the visit is still booked, still ahead, and the conversation has been
//   quiet for UNCHOSEN_MOVE_QUIET_MINUTES.
// Then the visit is cancelled as the receptionist cancels one
// (cancel_appointment: reason another_time, no fee, the waiting list and the
// clinic's cancellation automations), they are told in a fixed sentence, and
// the desk gets a note. Where they cannot be told -- WhatsApp's 24 hours are
// over -- nothing is cancelled: a visit cancelled behind their back is worse
// than one left booked, and the unanswered-move handover still reaches a
// person.
//
// receptionist_offers is not in the generated types, hence `any`.

/** Offers looked at per tick; the receptionist starts a handful of moves a day. */
const MAX_PER_TICK = 50

type OfferRow = { id: string; account_id: string; conversation_key: string; slots: StoredOfferSlot[] | null; move_visit_on: string | null; created_at: string }

type Message = { inbound: boolean; text: string; at: string; byPerson: boolean; app: boolean; sms: boolean }

export async function cancelUnchosenMoves(event: H3Event, supabase: any, now = new Date()): Promise<{ key: string; outcome: string }[]> {
  const { data, error } = await supabase
    .from('receptionist_offers')
    .select('id, account_id, conversation_key, slots, move_visit_on, created_at')
    .eq('status', 'open')
    .not('move_visit_on', 'is', null)
    .gt('created_at', new Date(now.getTime() - UNCHOSEN_MOVE_MAX_AGE_HOURS * 3600_000).toISOString())
    .lte('created_at', new Date(now.getTime() - UNCHOSEN_MOVE_QUIET_MINUTES * 60_000).toISOString())
    .order('created_at')
    .limit(MAX_PER_TICK)
  if (error) throw new Error(error.message)
  // Only patients: a lead's conversation has never had a visit to move.
  const rows = ((data ?? []) as OfferRow[]).filter((r) => !r.conversation_key.startsWith('lead:'))
  if (!rows.length) return []

  const accountIds = [...new Set(rows.map((r) => r.account_id))]
  const [answering, { data: configs }, { data: subscriptions }] = await Promise.all([
    accountsAnsweringNow(supabase, accountIds, now),
    supabase.from('receptionist_config').select('account_id, enabled').in('account_id', accountIds),
    supabase.from('subscriptions').select('account_id, plan_id, growth_addon, receptionist_addon, status, comped').in('account_id', accountIds),
  ])
  const enabled = new Set(((configs ?? []) as { account_id: string; enabled: boolean }[]).filter((c) => c.enabled).map((c) => c.account_id))
  const entitled = new Set(((subscriptions ?? []) as { account_id: string }[]).filter((s) => hasReceptionist(s as never)).map((s) => s.account_id))

  const done: { key: string; outcome: string }[] = []
  for (const row of rows) {
    if (!enabled.has(row.account_id) || !entitled.has(row.account_id) || !answering.has(row.account_id)) continue
    try {
      const outcome = await checkOne(event, supabase, row, now)
      if (outcome) done.push({ key: row.conversation_key, outcome })
    } catch (err) {
      console.error(`[receptionist] could not check the unchosen move in ${row.conversation_key}:`, (err as Error)?.message ?? err)
    }
  }
  return done
}

async function checkOne(event: H3Event, supabase: any, row: OfferRow, now: Date): Promise<string | null> {
  const patientId = row.conversation_key
  const settle = async () => {
    const { data } = await supabase.from('receptionist_offers').update({ status: 'superseded', resolved_at: now.toISOString() }).eq('id', row.id).eq('status', 'open').select('id')
    return (data ?? []).length > 0
  }

  // The conversation from two days before the offer, oldest first. A
  // reminder or an automation is neither them nor a person.
  const from = new Date(new Date(row.created_at).getTime() - UNCHOSEN_MOVE_REQUEST_WINDOW_HOURS * 3600_000).toISOString()
  const [{ data: wa }, { data: app }] = await Promise.all([
    supabase.from('whatsapp_messages').select('direction, body_preview, sent_by_ai, template_name, rule_id, automation_action_id, origin, channel, created_at').eq('account_id', row.account_id).eq('patient_id', patientId).gte('created_at', from).order('created_at').limit(200),
    supabase.from('patient_app_messages').select('direction, body, sent_by_ai, created_at').eq('account_id', row.account_id).eq('patient_id', patientId).gte('created_at', from).order('created_at').limit(200),
  ])
  const us = (await accountRegionOf(supabase, row.account_id)) === 'us'
  const messages: Message[] = [
    ...((wa ?? []) as { direction: string; body_preview: string | null; sent_by_ai: boolean | null; template_name: string | null; rule_id: string | null; automation_action_id: string | null; origin: string | null; channel: string | null; created_at: string }[]).map((m) => ({
      inbound: m.direction === 'inbound',
      text: us ? fromUsClock(m.body_preview ?? '') : m.body_preview ?? '',
      at: m.created_at,
      byPerson: m.direction === 'outbound' && m.sent_by_ai !== true && !m.template_name && !m.rule_id && !m.automation_action_id && m.origin !== AWAY_ORIGIN,
      app: false,
      sms: m.channel === 'sms',
    })),
    ...((app ?? []) as { direction: string; body: string | null; sent_by_ai: boolean | null; created_at: string }[]).map((m) => ({
      inbound: m.direction === 'inbound',
      text: m.body ?? '',
      at: m.created_at,
      byPerson: m.direction === 'outbound' && m.sent_by_ai !== true,
      app: true,
      sms: false,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at))

  // Their request to change it, the newest before the offer.
  const request = [...messages].reverse().find((m) => m.inbound && m.at < row.created_at && asksToMoveVisit(m.text))
  if (!request) return null
  // They keep it after all, in their words or as the receptionist confirmed to them.
  const since = messages.filter((m) => m.at > request.at)
  if (since.some((m) => (m.inbound ? keepsTheVisit(m.text) : !m.byPerson && confirmsVisitStays(m.text)))) return (await settle()) ? 'kept' : null
  const sinceOffer = messages.filter((m) => m.at > row.created_at)
  if (matchAcceptedSlot(row.slots ?? [], sinceOffer.filter((m) => m.inbound).map((m) => m.text))) return null
  if (sinceOffer.some((m) => m.byPerson)) return null
  // Only a question whether it could be another time: the visit is still
  // theirs, and the offer stays open for them to choose from. What they wrote
  // in the hour before the request counts too: "Mañana no puedo ir", then
  // "¿me la podéis cambiar?".
  const requestFrom = new Date(new Date(request.at).getTime() - 3600_000).toISOString()
  if (!messages.some((m) => m.inbound && m.at >= requestFrom && givesUpTheVisit(m.text))) return null

  const [{ data: state }, paused, { data: patient }, { data: clinics }] = await Promise.all([
    supabase.from('inbox_reply_drafts').select('handed_over_at').eq('account_id', row.account_id).eq('conversation_key', patientId).maybeSingle(),
    isAiPaused(supabase, row.account_id, patientId),
    supabase.from('patients').select('first_name, preferred_language, do_not_contact, is_minor').eq('id', patientId).eq('account_id', row.account_id).maybeSingle(),
    supabase.from('clinics').select('timezone').eq('account_id', row.account_id).is('archived_at', null).order('created_at').limit(1),
  ])
  if (state?.handed_over_at && state.handed_over_at > row.created_at) return null
  if (paused || !patient || patient.is_minor || patient.do_not_contact) return null

  const timeZone = ((clinics ?? []) as { timezone: string | null }[])[0]?.timezone || DEFAULT_CLINIC_TIMEZONE
  const [date, time] = row.move_visit_on!.replace('T', ' ').split(' ')
  if (!date || !time) return null
  const startsAt = new Date(wallClockToUtc(date, time.slice(0, 5), timeZone)).toISOString()
  const { data: visits } = await supabase
    .from('appointments')
    .select('id, starts_at, created_at')
    .eq('account_id', row.account_id)
    .eq('patient_id', patientId)
    .eq('starts_at', startsAt)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .limit(1)
  const visit = ((visits ?? []) as { id: string; starts_at: string; created_at: string }[])[0]
  // Moved, cancelled or done already; or booked after the offer, so not the one it moves.
  if (!visit || visit.created_at > row.created_at) return null

  const lastMessageAt = messages.at(-1)?.at ?? row.created_at
  if (!unchosenMoveDue({ offerAt: row.created_at, lastMessageAt: lastMessageAt > row.created_at ? lastMessageAt : row.created_at, visitStartsAt: visit.starts_at, now })) return null

  // They are told, or nothing is cancelled.
  const lastInbound = [...messages].reverse().find((m) => m.inbound)
  const onApp = lastInbound?.app === true
  const bySms = lastInbound?.sms === true
  if (!onApp && !bySms && !isWithin24hWindow(lastInbound?.at ?? null)) return null

  // Cancelled as cancel_appointment cancels: only while still booked, so a
  // second tick, or a colleague a moment earlier, changes nothing twice.
  const writer = receptionistServiceClient(event) as any
  const { data: changed, error } = await writer
    .from('appointments')
    .update({ status: 'cancelled', cancellation_reason: 'another_time' })
    .eq('id', visit.id)
    .eq('account_id', row.account_id)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(error.message)
  if (!(changed ?? []).length) return null
  await settle()
  console.info(`[receptionist] cancelled appointment ${visit.id} (account ${row.account_id}): asked to change it, chose no new time`)

  const ourLast = [...messages].reverse().find((m) => !m.inbound && !m.byPerson)?.text ?? null
  const language = followUpLanguage(messages.filter((m) => m.inbound).map((m) => m.text), ourLast, us ? 'en' : patient.preferred_language)
  const target: ReceptionistTarget = { kind: 'patient', patientId, channel: onApp ? 'app' : bySms ? 'sms' : 'whatsapp' }
  let told = false
  try {
    await sendAsReceptionist(event, supabase, row.account_id, target, unchosenMoveCancelledText(patient.first_name, unchosenMoveVisitInWords(visit.starts_at, timeZone, language), language))
    told = true
  } catch (err) {
    console.error(`[receptionist] could not tell ${patientId} their visit was cancelled:`, (err as Error)?.message ?? err)
  }
  const askedAt = new Date(request.at).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone })
  const note = unchosenMoveNote(unchosenMoveVisitInWords(visit.starts_at, timeZone, 'es'), askedAt, told)
  if (told) await noteInConversation(supabase, row.account_id, target, note)
  else await announceHandover(supabase, row.account_id, target, patient.first_name ?? 'Paciente', note)

  await afterUnattendedCancellation(supabase, getRequestURL(event).origin, row.account_id, visit.id, patientId)
  await recordCancelled(supabase, row, lastInbound?.at ?? null, told)
  return told ? 'cancelled' : 'cancelled_untold'
}

/** In receptionist_reply_traces beside every other reply, as one no model wrote. */
async function recordCancelled(supabase: any, row: OfferRow, answersThrough: string | null, told: boolean): Promise<void> {
  const { error } = await supabase.from('receptionist_reply_traces').insert({
    account_id: row.account_id,
    conversation_key: row.conversation_key,
    kind: 'patient',
    mode: 'send',
    outcome: told ? 'sent' : 'send_failed',
    answers_through: answersThrough,
    tool_uses: [{ name: 'cancel_appointment', ok: true, input: { visit_on: row.move_visit_on, reason: 'another_time' } }],
    checks: ['unchosen_move_cancelled'],
    handed_over: !told,
    model: 'code',
    rounds: 0,
    duration_ms: 0,
  })
  if (error) console.error('[receptionist] could not record the cancelled move:', error.message)
}
