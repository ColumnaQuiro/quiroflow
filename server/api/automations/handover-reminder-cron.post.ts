import { NOT_AWAY } from '~/utils/receptionistAwayMessage'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { notifyInboxTeamMembers, sendPushToUsers } from '~/server/utils/pushNotifications'
import { clinicOpenAt } from '~/utils/receptionistAutoReply'
import { handoverReminderBody, handoverReminderDecision, isDaytime, isRedFlagHandover, isVisitSoonHandover, RED_FLAG_REMINDER_TITLE } from '~/utils/handoverReminder'
import { handOverAcceptedTeamTimes } from '~/server/utils/receptionistTeamTimes'
import { DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import type { BusinessHours } from '~/utils/businessHours'
import { handOverUnansweredCancelQuestions } from '~/server/utils/receptionistPendingCancel'
import { resumeHeldReplies } from '~/server/utils/receptionistHeld'
import { handOverLateDelivered, handOverUnansweredPaused } from '~/server/utils/receptionistPausedUnanswered'
import { runDueFollowUps } from '~/server/utils/receptionistFollowUps'
import { handOverAcceptedUnbooked } from '~/server/utils/receptionistOffers'
import { cancelUnchosenMoves } from '~/server/utils/receptionistUnchosenMove'
import { runDueDeposits } from '~/server/utils/depositRelease'

// One more push for a handover nobody has answered.
//
// When the receptionist passes a conversation to a person it pushes the team
// and leaves a task in Mi día due two hours later (receptionistSend.ts,
// announceHandover). Both can be missed: the push is gone once it is swiped
// away, and the task is only seen by whoever opens Mi día. On 16 Oct a
// patient sent a photo the chiropractor had asked for, was told "mi compañera
// revisará la foto y te comentará en breve", and nobody had written back by
// closing time -- with the task sitting there, overdue.
//
// So, once the task is overdue and nobody has written in the conversation
// since the handover: the same Inbox push again, saying it is still waiting.
// Once per task (reminded_at), and only while the clinic is open, so it is
// not spent on a closed clinic overnight. A task whose conversation a person
// already answered -- or the receptionist did, once the patient wrote again
// to a handover that only waited on them -- is ticked off and never looked at
// again.
//
// Every 15 minutes, like same-day-cron. Bounded per tick; anything over the
// limit is the next tick's.
const MAX_PER_TICK = 100
/** A handover older than this is history, not something to push about now. */
const MAX_AGE_DAYS = 7

export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const supabase = serverSupabaseServiceRole<Database>(event)
  const now = new Date()

  // A visit they asked to change, other times offered, and none chosen in
  // fifteen quiet minutes: cancelled, so the time is free, and they are told
  // (receptionistUnchosenMove.ts). Before the handover below, which is then
  // left with only what this could not cancel.
  const unchosenMoves = await cancelUnchosenMoves(event, supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not cancel the unchosen moves:', (err as Error)?.message ?? err)
    return [] as { key: string; outcome: string }[]
  })

  // "¿Te quito la cita?", or other times offered for a visit they asked to
  // change, left unanswered with the visit within a day: to a person, before
  // the time is lost (receptionistPendingCancel.ts).
  const cancelQuestions = await handOverUnansweredCancelQuestions(supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not check unanswered cancel questions:', (err as Error)?.message ?? err)
    return [] as string[]
  })

  // Replies held back while a person was in the conversation, whose hold has
  // ended with nobody having answered: answered again, or a person told
  // (receptionistHeld.ts).
  const heldReplies = await resumeHeldReplies(supabase, { url: `${getRequestURL(event).origin}/api/automations/receptionist-reply`, secret: runtimeConfig.cronSecret, now }).catch((err) => {
    console.error('[handover-reminder-cron] could not resume held replies:', (err as Error)?.message ?? err)
    return [] as { key: string; outcome: string }[]
  })

  // A message in a conversation taken off the receptionist that nobody has
  // answered in an hour: a person is told (receptionistPausedUnanswered.ts).
  const pausedUnanswered = await handOverUnansweredPaused(supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not check paused conversations:', (err as Error)?.message ?? err)
    return [] as string[]
  })

  // And one WhatsApp delivered long after it was sent, which the
  // receptionist does not answer by itself.
  const lateDelivered = await handOverLateDelivered(supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not check the messages delivered late:', (err as Error)?.message ?? err)
    return [] as string[]
  })

  // A time somebody accepted from the receptionist's offer that the diary
  // does not have, with nobody having answered them: a person is told
  // (receptionistOffers.ts).
  const acceptedUnbooked = await handOverAcceptedUnbooked(supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not check the accepted times:', (err as Error)?.message ?? err)
    return [] as { key: string; outcome: string }[]
  })

  // A time somebody of the team proposed on WhatsApp, accepted, and in no
  // diary an hour later: a person is told (receptionistTeamTimes.ts).
  const acceptedTeamTimes = await handOverAcceptedTeamTimes(supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not check the times the team proposed:', (err as Error)?.message ?? err)
    return [] as string[]
  })

  // What the receptionist owes somebody: the nudge the morning after times
  // nobody answered, and the day it agreed to write on (receptionistFollowUps.ts).
  const followUps = await runDueFollowUps(event, supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not run the follow-ups:', (err as Error)?.message ?? err)
    return [] as { id: string; outcome: string }[]
  })

  // Deposits with a deadline: a reminder before it, the visit released at it
  // when nothing was paid, a thank-you when it was (depositRelease.ts).
  const deposits = await runDueDeposits(event, supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not run the deposit deadlines:', (err as Error)?.message ?? err)
    return [] as { id: string; outcome: string }[]
  })

  // Every open handover a person (or the receptionist, taken back) has since
  // answered is ticked off now, not only the overdue ones not yet reminded:
  // 46 open at one clinic and 36 at another, most answered on WhatsApp
  // within the hour (3 Dec 2026).
  const tickedOff = await tickOffAnswered(supabase, now).catch((err) => {
    console.error('[handover-reminder-cron] could not tick off answered handovers:', (err as Error)?.message ?? err)
    return [] as string[]
  })

  const { data: tasks, error } = await supabase
    .from('staff_tasks')
    .select('id, account_id, patient_id, lead_id, title, created_at, due_at')
    .eq('receptionist_handover', true)
    .is('done_at', null)
    .is('reminded_at', null)
    .lte('due_at', now.toISOString())
    .gt('created_at', new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000).toISOString())
    .order('due_at')
    .limit(MAX_PER_TICK)
  if (error) {
    console.error('[handover-reminder-cron] could not read handover tasks:', error.message)
    throw createError({ statusCode: 500, statusMessage: 'Could not read handover tasks' })
  }
  const rows = tasks ?? []
  if (rows.length === 0) return { reminded: [] as string[], answered: [] as string[], tickedOff, unchosenMoves, cancelQuestions, heldReplies, pausedUnanswered, lateDelivered, followUps, acceptedUnbooked, acceptedTeamTimes, deposits }

  const accountIds = [...new Set(rows.map((t) => t.account_id))]
  const since = rows.reduce((min, t) => (t.created_at < min ? t.created_at : min), rows[0]!.created_at)
  const [lastReply, open, takenBack] = await Promise.all([
    lastPersonReplies(supabase, rows, since),
    clinicsOpenNow(supabase, accountIds, now),
    receptionistTookBack(supabase, rows, since),
  ])

  const reminded: string[] = []
  const answered: string[] = []
  for (const task of rows) {
    const key = task.lead_id ? `lead:${task.lead_id}` : task.patient_id
    if (!key) continue
    // The receptionist answered them again once they wrote, the handover
    // having only waited on them (handoverStillOpen): as answered as a person.
    const back = takenBack.get(key)
    const answeredByReceptionist = Boolean(back && back.aiAt > task.created_at && (!back.handedOverAt || back.handedOverAt < task.created_at))
    // A warning sign (tingling, the bladder, chest pain...) is not left until
    // the clinic opens (isRedFlagHandover).
    const urgent = isRedFlagHandover(task.title)
    const decision = answeredByReceptionist ? 'answered' : handoverReminderDecision(task, lastReply.get(key) ?? null, open.get(task.account_id)?.open ?? null, now, urgent || (isVisitSoonHandover(task.title) && isDaytime(now, open.get(task.account_id)?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)))
    if (decision === 'wait') continue

    // Claimed before the push, and only if still unclaimed: a second call in
    // the same tick (a retried request, a manual run) finds it taken and
    // sends nothing.
    const { data: claimed } = await supabase
      .from('staff_tasks')
      // Answered: ticked off too. Left for a person to tick, a clinic that
      // works from the Inbox never did -- 47 of 47 handover tasks still open
      // at one clinic, 39 of them answered (1 Dec 2026).
      .update({ reminded_at: now.toISOString(), ...(decision === 'answered' ? { done_at: now.toISOString() } : {}) })
      .eq('id', task.id)
      .is('reminded_at', null)
      .is('done_at', null)
      .select('id')
      .maybeSingle()
    if (!claimed) continue

    if (decision === 'answered') {
      answered.push(task.id)
      continue
    }
    await notifyInboxTeamMembers(supabase, task.account_id, urgent ? RED_FLAG_REMINDER_TITLE : 'Recordatorio · necesita a una persona', handoverReminderBody(task.title), {
      type: 'inbox_handover_reminder',
      key,
    })
    // And to the owner, whoever has the Inbox or its pushes off, and whatever
    // their hours: nobody had answered a warning sign in two hours.
    if (urgent) await pushOwners(supabase, task.account_id, handoverReminderBody(task.title), key)
    reminded.push(task.id)
  }

  // The ids, not just counts: a background job nobody watches.
  return { reminded, answered, tickedOff, unchosenMoves, cancelQuestions, heldReplies, pausedUnanswered, lateDelivered, followUps, acceptedUnbooked, acceptedTeamTimes, deposits }
})

/** A push to the account's owners directly (sendPushToUsers), past their Avisos. */
async function pushOwners(supabase: any, accountId: string, body: string, key: string) {
  try {
    const { data: owners } = await supabase.from('team_members').select('user_id').eq('account_id', accountId).eq('is_owner', true).is('deleted_at', null).not('user_id', 'is', null)
    const userIds = ((owners ?? []) as { user_id: string | null }[]).map((o) => o.user_id).filter((id): id is string => Boolean(id))
    await sendPushToUsers(supabase, userIds, { title: RED_FLAG_REMINDER_TITLE, body, data: { type: 'inbox_handover_reminder', key } })
  } catch (err) {
    console.error('[handover-reminder-cron] could not push the owner:', (err as Error)?.message ?? err)
  }
}

/** How far back an open handover is still looked at to tick it off. */
const TICK_OFF_MAX_AGE_DAYS = 30

/**
 * Ticks off every open handover task whose conversation somebody answered
 * after the task was made: a person by hand, or the receptionist once the
 * patient wrote again to a handover that only waited on them. Reminded or
 * not, due or not.
 */
async function tickOffAnswered(supabase: any, now: Date): Promise<string[]> {
  const { data: open } = await supabase
    .from('staff_tasks')
    .select('id, patient_id, lead_id, created_at')
    .eq('receptionist_handover', true)
    .is('done_at', null)
    .gt('created_at', new Date(now.getTime() - TICK_OFF_MAX_AGE_DAYS * 86_400_000).toISOString())
    .order('created_at')
    .limit(500)
  const rows = (open ?? []) as { id: string; patient_id: string | null; lead_id: string | null; created_at: string }[]
  if (!rows.length) return []
  const since = rows[0]!.created_at
  const [lastReply, takenBack] = await Promise.all([lastPersonReplies(supabase, rows, since), receptionistTookBack(supabase, rows, since)])
  const done = rows.filter((task) => {
    const key = task.lead_id ? `lead:${task.lead_id}` : task.patient_id
    if (!key) return false
    const person = lastReply.get(key)
    const back = takenBack.get(key)
    return Boolean((person && person > task.created_at) || (back && back.aiAt > task.created_at && (!back.handedOverAt || back.handedOverAt < task.created_at)))
  }).map((task) => task.id)
  if (!done.length) return []
  const { error } = await supabase.from('staff_tasks').update({ done_at: now.toISOString() }).in('id', done).is('done_at', null)
  if (error) throw new Error(error.message)
  return done
}

/**
 * The newest message a person sent in each task's conversation since `since`:
 * outbound, not by the receptionist, not a template or an automation -- the
 * same test as personRepliedSince and the Inbox chips (utils/inboxAiState.ts).
 */
async function lastPersonReplies(
  supabase: any,
  tasks: { patient_id: string | null; lead_id: string | null }[],
  since: string,
): Promise<Map<string, string>> {
  const leadIds = [...new Set(tasks.map((t) => t.lead_id).filter((id): id is string => Boolean(id)))]
  const patientIds = [...new Set(tasks.filter((t) => !t.lead_id).map((t) => t.patient_id).filter((id): id is string => Boolean(id)))]
  const byHand = (query: any) => query
    .eq('direction', 'outbound')
    .not('sent_by_ai', 'is', true)
    .gt('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1000)
  const waHand = (query: any) => byHand(query).is('template_name', null).is('rule_id', null).is('automation_action_id', null).or(NOT_AWAY)

  const [leadWa, patientWa, patientApp] = await Promise.all([
    leadIds.length ? waHand(supabase.from('whatsapp_messages').select('lead_id, created_at').in('lead_id', leadIds)) : { data: [] },
    patientIds.length ? waHand(supabase.from('whatsapp_messages').select('patient_id, created_at').in('patient_id', patientIds).is('lead_id', null)) : { data: [] },
    patientIds.length ? byHand(supabase.from('patient_app_messages').select('patient_id, created_at').in('patient_id', patientIds)) : { data: [] },
  ])

  const newest = new Map<string, string>()
  const note = (key: string, at: string) => {
    const seen = newest.get(key)
    if (!seen || at > seen) newest.set(key, at)
  }
  for (const m of (leadWa.data ?? []) as { lead_id: string; created_at: string }[]) note(`lead:${m.lead_id}`, m.created_at)
  for (const m of [...(patientWa.data ?? []), ...(patientApp.data ?? [])] as { patient_id: string; created_at: string }[]) note(m.patient_id, m.created_at)
  return newest
}

/**
 * For each patient's conversation, the receptionist's newest message since
 * `since` and the handover the conversation is under now (null once the
 * receptionist answered again without handing over). Leads keep their own
 * ai_state and are not taken back.
 */
async function receptionistTookBack(
  supabase: any,
  tasks: { patient_id: string | null; lead_id: string | null }[],
  since: string,
): Promise<Map<string, { aiAt: string; handedOverAt: string | null }>> {
  const patientIds = [...new Set(tasks.filter((t) => !t.lead_id).map((t) => t.patient_id).filter((id): id is string => Boolean(id)))]
  const out = new Map<string, { aiAt: string; handedOverAt: string | null }>()
  if (!patientIds.length) return out
  const [wa, app, drafts] = await Promise.all([
    supabase.from('whatsapp_messages').select('patient_id, created_at').in('patient_id', patientIds).eq('direction', 'outbound').eq('sent_by_ai', true).gt('created_at', since).limit(1000),
    supabase.from('patient_app_messages').select('patient_id, created_at').in('patient_id', patientIds).eq('direction', 'outbound').eq('sent_by_ai', true).gt('created_at', since).limit(1000),
    supabase.from('inbox_reply_drafts').select('conversation_key, handed_over_at').in('conversation_key', patientIds),
  ])
  const handed = new Map<string, string | null>(((drafts.data ?? []) as { conversation_key: string; handed_over_at: string | null }[]).map((d) => [d.conversation_key, d.handed_over_at]))
  for (const m of [...(wa.data ?? []), ...(app.data ?? [])] as { patient_id: string; created_at: string }[]) {
    const seen = out.get(m.patient_id)
    if (!seen || m.created_at > seen.aiAt) out.set(m.patient_id, { aiAt: m.created_at, handedOverAt: handed.get(m.patient_id) ?? null })
  }
  return out
}

/** Whether each account's first clinic is open at `now` (null: no hours set), and its zone. */
async function clinicsOpenNow(supabase: any, accountIds: string[], now: Date): Promise<Map<string, { open: boolean | null; timeZone: string }>> {
  const { data: clinics } = await supabase
    .from('clinics')
    .select('account_id, timezone, business_hours, created_at')
    .in('account_id', accountIds)
    .is('archived_at', null)
    .order('created_at')
  const open = new Map<string, { open: boolean | null; timeZone: string }>()
  for (const clinic of (clinics ?? []) as { account_id: string; timezone: string | null; business_hours: BusinessHours | null }[]) {
    if (!open.has(clinic.account_id)) open.set(clinic.account_id, { open: clinicOpenAt(now, clinic.timezone, clinic.business_hours), timeZone: clinic.timezone || DEFAULT_CLINIC_TIMEZONE })
  }
  return open
}
