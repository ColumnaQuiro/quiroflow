import { fromUsClock, plainUsAnswer, smsSection, toUsWords, usClinicSection } from '~/utils/receptionistUsClinic'
import { smsKeyword } from '~/utils/smsText'
import { withTeamBackOn } from '~/utils/receptionistHandover'
import { bookedPriceCheck } from '~/utils/receptionistBookedPrice'
import type { H3Event } from 'h3'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { overMonthlyLimit, overTrialAllowance, recordReceptionistReply } from '~/server/utils/receptionistUsage'
import { announceHandover, heldBackBeforeSending, noteInConversation, PAST_TIME_REASON, sendAsReceptionist, tellHandedOver, replyChoices } from '~/server/utils/receptionistSend'
import { scheduleNudgeAfterOffer } from '~/server/utils/receptionistFollowUps'
import { askWhyCancelledTool, bookingTool, cancellationReasonTool, cancelTool, giveVisitTool, offerTimesTool, stopEarlierTimeOffersTool, stopFollowUpsTool, waitlistTool, writeBackTool, type BookingContext } from '~/server/utils/receptionistBooking'
import { loadEarlierVisitFacts } from '~/server/utils/earlierVisitOffers'
import { recentImages, withImages, type StoredImage } from '~/server/utils/receptionistImages'
import { transcribeVoiceNotes } from '~/server/utils/voiceNoteTranscripts'
import { historyLine, standingClockTimes, withDayMarks, withoutStaleCorrection } from '~/utils/receptionistHistory'
import { clinicDateOf } from '~/utils/clinicClock'
import { addressedToTeamMember, answersTimesAPersonProposed, teamPersonalChat, onlySaysItWasAMistake, autoReplyHeldBack, sentBySystem, campaignNeedsNoAnswer, campaignReplyIsPlainBooking, writesFromTheTeam, handoverStillOpen, isSharedPost, personsConversation, isNoReply, isNoReplyMessage, personActiveUntil, personRepliedSince, PERSON_ACTIVE_MINUTES, replyActed } from '~/utils/receptionistAutoReply'
import { recordReply, type ReplyOutcome } from '~/server/utils/receptionistTrace'
import { unmarkedPastVisits, loadBookedVisits, loadRepeatChanges, loadUsualPartOfDay, loadClinicDetails, loadFamilyAdults, loadPhoneSharers, loadOfferedTypes, loadTeamNames, loadSeparateWork, loadPackagePrices, loadPatientCalendar, loadPatientPractitioners, loadTutorChildren, toConfig, toneWording, uniqueTypes, clinicTodayStart } from '~/server/utils/receptionist'
import { AWAY_ORIGIN } from '~/utils/receptionistAwayMessage'
import { onlineBookingMeanwhile } from '~/server/utils/receptionistOnlineBooking'
import { asksAboutBonos } from '~/utils/receptionistHabits'
import { freeTimesLookup, promptFreeTimes, receptionistFallbackModel, receptionistModelName, runReceptionistModel, type FreeTimesForWhom, type ReceptionistRun } from '~/server/utils/receptionistModel'
import { acceptOfferedTime, alreadyBookedNote, choseAutoOfferedTime, heldChoiceNote, keepOffer } from '~/server/utils/receptionistOffers'
import { takenBackTap, tapAfterColleague } from '~/utils/receptionistOffers'
import { choiceLanguage } from '~/utils/cancellationReason'
import { matchChild, movesWithAnyone, patientAudience, typesAfterFirstVisit, typesForAudience, typesForMinor, typesForSomeoneTheyBring } from '~/utils/receptionistTypes'
import { internalNotes } from '~/utils/receptionistGuard'
import { carePlanCadenceLabel } from '~/utils/carePlanCadence'
import { bodyImageReply, bodyImageSent, BODY_IMAGE_REASON, conditionNotTreated, introducedAsSomeoneElse, answeringCampaign, campaignReason, chosenOfferedTime, chosenTimeNote, handedOverReply, isUnheardVoiceNote, newestInboundOf, saysNothing, REFUSED_REASON, sendFailedReason, VOICE_NOTE_REASON, voiceNoteReply } from '~/utils/receptionistFollowThrough'
import { theirLanguage } from '~/utils/receptionistLanguageCheck'
import { withoutAnsweredOtherDay } from '~/utils/whatsappCalendarWords'
import { policyFor } from '~/utils/receptionistPolicy'
import { oldInjuryHandOverRefusal } from '~/utils/receptionistLeadOrigin'
import { buildPatientReplyPrompt, type PatientAppFacts, openBono, summariseVisitHistory, type PastVisit, type PatientReplyFacts } from '~/utils/patientReplyPrompt'
import { isAiPaused } from '~/server/utils/receptionistPause'
import { accountCurrency, accountRegionOf } from '~/server/utils/accountMoney'

// A reply to a PATIENT's message in the Inbox, drafted by the receptionist
// (Growth's AI receptionist, the one that drafts for leads -- same persona,
// tone, knowledge cards and free times), for a person to read and send.
//
// Unlike a lead draft it is not stored: nobody drafts for patients without
// being asked, so there is no tick to tell "already drafted" to, and the
// words go straight back to the person who pressed the button. Sending is the
// Inbox's ordinary send, by them.
//
// What it knows about the patient (next visits, care plan, what they owe) is
// read with the ASKER's client: a role that cannot see money gets a draft
// that does not mention it. Only the free times are read with the service
// role, for the reason loadReceptionistCalendar gives.

// The same model as for leads (receptionistModelName, and see
// receptionistDraft.ts): short, briefed writing.
const MAX_TOKENS = 2048
const HISTORY_TURNS = 24

/** Why a message written to somebody of the team by name went to them (addressedToTeamMember). */
function personalMessageReason(name: string): string {
  return `Le ha escrito a ${name} personalmente, por su nombre: es para ${name}, no para la recepcionista, que no le ha contestado.`
}

/** How far back "Soy <name>" still says who is writing (introducedAsSomeoneElse). */
const SOMEONE_ELSE_HOURS = 12

/** How recent a handover a "me he equivocado" lifts (onlySaysItWasAMistake). */
const MISTAKE_LIFTS_HANDOVER_HOURS = 2

/** Why a reply to a minor's record went to a person. */
const MINOR_RECORD_REASON = 'Ha escrito desde un número que está en la ficha de un menor, y a un menor no le respondo yo. Te he dejado un borrador: mira quién escribe y contéstale tú.'

export type PatientDraftOutcome =
  | { status: 'drafted'; draft: string }
  /** Sent by the receptionist itself (`send`). */
  | { status: 'sent'; text: string; handedOver: boolean }
  | { status: 'unavailable' }
  | { status: 'refused' }
  | { status: 'nothing_to_answer' }
  | { status: 'not_found' }
  /** The clinic's monthly ceiling is reached (receptionist_config.monthly_reply_limit). */
  | { status: 'limit_reached' }
  /** A trial that has bought nothing has used its allowance (RECEPTIONIST_TRIAL_REPLIES). */
  | { status: 'trial_limit_reached' }

interface Turn extends StoredImage { direction: string; body: string; created_at: string; sent_by_ai?: boolean | null; channel?: string | null; automated?: boolean; transcript?: string | null; campaign?: string | null }

/**
 * `supabase` is the asker's own client (RLS decides what of the patient they
 * see); `service` reads only the free times.
 */
export async function draftPatientReply(
  supabase: any,
  service: any,
  accountId: string,
  patientId: string,
  // `store`: written by the tick, without anyone asking, and kept in
  // inbox_reply_drafts for whoever opens the thread. Then it must not
  // mention money -- anyone with Inbox access reads it -- and `supabase` is
  // the service role too.
  opts: { store?: boolean; send?: { event: H3Event } } = {},
  // `send`: from the tick, when the clinic's hours switches say the
  // receptionist answers now -- sent rather than stored, unless the
  // conversation holds it back (a person in it, the day's limit, a handover
  // nobody has picked up yet), when it is stored as a draft as before.
): Promise<PatientDraftOutcome> {
  // What everything below is read as of: anything the team does after this,
  // in the conversation or the diary, holds a sent reply back (heldBackBeforeSending).
  const readAt = new Date().toISOString()
  const startedAt = Date.now()
  const { data: patient } = await supabase.from('patients').select('id, first_name, last_name, user_id, is_minor, preferred_language').eq('id', patientId).eq('account_id', accountId).maybeSingle()
  if (!patient) return { status: 'not_found' }

  // Both channels the Inbox shows as one conversation: WhatsApp and the app.
  const [{ data: wa }, { data: app }] = await Promise.all([
    supabase.from('whatsapp_messages').select('id, direction, body_preview, created_at, sent_by_ai, channel, template_name, purpose, rule_id, automation_action_id, origin, media_type, media_storage_path, media_mime_type, media_filename, transcript').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(HISTORY_TURNS),
    supabase.from('patient_app_messages').select('direction, body, created_at, sent_by_ai').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(HISTORY_TURNS),
  ])
  // Which sends were a campaign's: a segment rule's, other than a recall
  // (answeringCampaign). Read with the service role, like the rest of what
  // only decides what the receptionist does.
  const campaignRules = new Set<string>()
  const ruleIds = [...new Set(((wa ?? []) as { rule_id?: string | null; template_name?: string | null; purpose?: string | null }[]).filter((m) => m.rule_id && m.template_name && m.purpose !== 'recall').map((m) => m.rule_id!))]
  if (ruleIds.length) {
    const { data: rules } = await service.from('automation_rules').select('id, trigger_event').in('id', ruleIds)
    for (const rule of (rules ?? []) as { id: string; trigger_event: string | null }[]) if (rule.trigger_event === 'segment') campaignRules.add(rule.id)
  }
  // Voice notes as what they said, where they can be transcribed (oldest
  // first, as the history reads); the rest still read as "[Voice note]".
  const waRows = [...((wa ?? []) as { id: string; direction: string; media_type?: string | null; media_storage_path?: string | null; media_mime_type?: string | null; transcript?: string | null }[])].reverse()
  await transcribeVoiceNotes(service, waRows, useRuntimeConfig().mistralApiKey)
  // A US clinic: every time read on a 24-hour clock, as all the code below
  // does, and told back in theirs when it is sent (utils/receptionistUsClinic.ts).
  const us = (await accountRegionOf(service, accountId)) === 'us'
  const read = (text: string) => (us ? fromUsClock(text) : text)
  const shown = (text: string) => (us ? toUsWords(text) : text)
  const turns: Turn[] = withoutAnsweredOtherDay([
    // The phone's own "estamos cerrados" is nobody's answer, and read after
    // their message it hid that the message was still waiting (24 Dec 2026).
    ...((wa ?? []) as { direction: string; body_preview: string | null; created_at: string; sent_by_ai?: boolean | null; channel?: string | null; template_name?: string | null; purpose?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null; media_type?: string | null; media_storage_path?: string | null; media_mime_type?: string | null; media_filename?: string | null; transcript?: string | null }[]).filter((m) => m.origin !== AWAY_ORIGIN).map((m) => ({
      direction: m.direction,
      // As the model reads it: a reminder marked as the system's, a voice
      // note or a photo as what it is rather than dropped (historyLine).
      body: read(historyLine({ direction: m.direction, body: m.body_preview, automated: sentBySystem(m), sentByAi: m.sent_by_ai === true, templateName: m.template_name, mediaType: m.media_type, mediaFilename: m.media_filename, transcript: m.transcript })),
      media_type: m.media_type,
      media_storage_path: m.media_storage_path,
      media_mime_type: m.media_mime_type,
      // Filled above when it could be transcribed (isUnheardVoiceNote).
      transcript: m.transcript,
      created_at: m.created_at,
      sent_by_ai: m.sent_by_ai,
      // A template or an automation's send: the system, not a person (autoReplyHeldBack).
      automated: sentBySystem(m),
      campaign: m.rule_id && m.template_name && m.purpose !== 'recall' && campaignRules.has(m.rule_id) ? m.template_name : null,
      channel: m.channel ?? 'whatsapp',
    })),
    ...((app ?? []) as Turn[]).map((m) => ({ ...m, body: read(historyLine({ direction: m.direction, body: m.body, sentByAi: m.sent_by_ai === true })), channel: 'app' })),
  ]
    .filter((m) => m.body.trim().length > 0)
    .sort((a, b) => a.created_at.localeCompare(b.created_at)))
    .slice(-HISTORY_TURNS)
  // The model's messages must alternate; consecutive messages from one side
  // (three WhatsApps in a row) are one turn.
  const asHistory = (lines: { direction: string; content: string }[]) => {
    const merged: { role: 'user' | 'assistant'; content: string }[] = []
    for (const m of lines) {
      const role = m.direction === 'inbound' ? 'user' as const : 'assistant' as const
      const last = merged[merged.length - 1]
      if (last && last.role === role) last.content += `\n${m.content}`
      else merged.push({ role, content: m.content })
    }
    while (merged.length && merged[0]!.role !== 'user') merged.shift()
    return merged
  }
  const history = asHistory(turns.map((m) => ({ direction: m.direction, content: m.body })))
  // The newest thing they said, which a stored draft answers: the tick writes
  // another only once they have said something after it.
  const newestInboundAt = [...turns].reverse().find((m) => m.direction === 'inbound')?.created_at ?? null
  if (history.length === 0 || history[history.length - 1]!.role !== 'user') {
    // Someone answered after their last message (a person at the desk, the
    // app, an automation), so there is nothing to answer -- and the tick has
    // to be told, or it finds the same message unanswered-by-a-draft next
    // minute and sends the conversation here again. Until 15 Dec 2026 it did,
    // every minute for the whole 24 hours the message stays in its window:
    // ~4,300 calls a day, each reading the conversation, for ~110 replies.
    // Only drafted_through_at moves (markReadThrough): a draft already
    // waiting stays exactly as the Inbox shows it.
    if (opts.store || opts.send) await markReadThrough(service, accountId, patientId, newestInboundOf([...(wa ?? []), ...(app ?? [])]))
    return { status: 'nothing_to_answer' }
  }

  const apiKey = useRuntimeConfig().anthropicApiKey
  if (!apiKey) return { status: 'unavailable' }

  const { data: configRow } = await supabase.from('receptionist_config').select('*').eq('account_id', accountId).maybeSingle()
  const config = toConfig(configRow)

  // Read as answered, with nothing sent or drafted: the tick moves past it.
  const leaveAlone = async (): Promise<PatientDraftOutcome> => {
    if ((opts.store || opts.send) && newestInboundAt) {
      const at = new Date().toISOString()
      await service.from('inbox_reply_drafts').upsert({ account_id: accountId, conversation_key: patientId, body: '-', drafted_through_at: newestInboundAt, dismissed_at: at, created_at: at })
    }
    return { status: 'nothing_to_answer' }
  }

  // A person took this conversation off the receptionist ("Tomar el
  // control") after the tick picked it: nothing from the tick. One a person
  // asks for in the Inbox is still theirs to have.
  if ((opts.store || opts.send) && (await isAiPaused(service, accountId, patientId))) return { status: 'nothing_to_answer' }

  // "Confirmar" tapped on the reminder, "Gracias", "👍" since the clinic last
  // wrote: the clinic's own list of messages that want no answer, checked
  // before any model is asked. The reminder flow records a confirmation.
  const lastOutbound = turns.map((m) => m.direction).lastIndexOf('outbound')
  const ours = lastOutbound >= 0 ? turns[lastOutbound]! : null
  // STOP, START and HELP are dealt with as they arrive (api/sms/webhook.post.ts).
  const newest = turns[turns.length - 1]!
  if (newest.channel === 'sms' && smsKeyword(newest.body)) return leaveAlone()
  // What the code may book a time from, with no model asked (plainUsAnswer).
  const acceptable = (words: string[]) => (us ? plainUsAnswer(words) : words)
  if (isNoReplyMessage(turns.slice(lastOutbound + 1).map((m) => m.body), config.noReplyPhrases, ours ? { body: ours.body, automated: Boolean(ours.automated) } : null)) return leaveAlone()

  const nowIso = new Date().toISOString()
  // From midnight, so a visit earlier today is still one they can ask about.
  const todayStart = await clinicTodayStart(supabase, accountId)
  const [{ data: upcoming }, { data: last }, { data: plans }, { data: balance }, { data: packages }, { data: past }, { data: first, count: attended }, { data: cancelledAhead }, currency] = await Promise.all([
    supabase.from('appointments').select('starts_at, appointment_types(name, default_price_cents), team_members(full_name)').eq('patient_id', patientId).eq('status', 'booked').is('deleted_at', null).gte('starts_at', todayStart).order('starts_at').limit(3),
    supabase.from('appointments').select('starts_at, appointment_types(name)').eq('patient_id', patientId).eq('status', 'completed').is('deleted_at', null).lt('starts_at', nowIso).order('starts_at', { ascending: false }).limit(1),
    supabase.from('care_plans').select('name, total_visits, started_at, frequency_value, frequency_unit, visits_per_period').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(1),
    supabase.from('patient_live_balances').select('outstanding_cents').eq('patient_id', patientId).maybeSingle(),
    // An open bono: what a visit booked now is taken from (returningPatientSection).
    supabase.from('package_purchases').select('package_name, sessions_total, sessions_used').eq('patient_id', patientId).eq('account_id', accountId).eq('is_closed', false),
    // Their past appointments, whatever became of them -- a missed one too,
    // which nothing else here shows. Summarised (summariseVisitHistory), never
    // handed over as a list.
    supabase.from('appointments').select('starts_at, status, appointment_types(name), team_members(full_name)').eq('patient_id', patientId).is('deleted_at', null).lt('starts_at', nowIso).order('starts_at', { ascending: false }).limit(40),
    // Every visit they came to, counted, and the first of them.
    supabase.from('appointments').select('starts_at', { count: 'exact' }).eq('patient_id', patientId).eq('status', 'completed').is('deleted_at', null).order('starts_at').limit(1),
    // Visits still ahead that are already cancelled: asked to cancel one the
    // desk had cancelled the day before, it could not see it and handed the
    // patient to a person instead of saying so (28 Oct 2026).
    supabase.from('appointments').select('starts_at, appointment_types(name)').eq('patient_id', patientId).eq('status', 'cancelled').is('deleted_at', null).gte('starts_at', todayStart).order('starts_at').limit(3),
    // What their unpaid amount is in (accounts.region).
    accountCurrency(supabase, accountId),
  ])
  // Visits had, for whether they are someone new: the completed ones, or at a
  // clinic that does not mark them, the ones whose time is over
  // (unmarkedPastVisits).
  const visitsHad = (attended ?? 0) || await unmarkedPastVisits(supabase, accountId, patientId)
  const plan = (plans ?? [])[0] as { name: string; total_visits: number | null; started_at: string; frequency_value: number; frequency_unit: string; visits_per_period: number | null } | undefined
  let done = 0
  if (plan) {
    const { count } = await supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('patient_id', patientId).eq('status', 'completed').is('deleted_at', null).gte('starts_at', plan.started_at)
    done = count ?? 0
  }
  const en = (e: string) => e
  const facts: PatientReplyFacts = {
    firstName: patient.first_name ?? null,
    upcoming: ((upcoming ?? []) as { starts_at: string; appointment_types: { name: string; default_price_cents: number | null } | null; team_members: { full_name: string } | null }[]).map((a) => ({
      startsAt: a.starts_at,
      typeName: a.appointment_types?.name ?? null,
      practitionerName: a.team_members?.full_name ?? null,
      // What this visit costs them (utils/receptionistBookedPrice.ts says why).
      priceCents: a.appointment_types?.default_price_cents ?? null,
    })),
    cancelledAhead: ((cancelledAhead ?? []) as { starts_at: string; appointment_types: { name: string } | null }[]).map((a) => ({ startsAt: a.starts_at, typeName: a.appointment_types?.name ?? null })),
    lastVisitAt: (last ?? [])[0]?.starts_at ?? null,
    lastVisitType: ((last ?? [])[0] as { appointment_types?: { name: string } | null } | undefined)?.appointment_types?.name ?? null,
    plan: plan ? { name: plan.name, totalVisits: plan.total_visits, done, cadence: carePlanCadenceLabel(plan, en) } : null,
    bono: openBono(packages),
    outstandingCents: !opts.store && typeof balance?.outstanding_cents === 'number' ? balance.outstanding_cents : null,
    currency,
    history: summariseVisitHistory(
      ((past ?? []) as { starts_at: string; status: string; appointment_types: { name: string } | null; team_members: { full_name: string } | null }[])
        // A visit still booked for later today is listed under the next visits.
        .filter((a) => !(a.status === 'booked' && a.starts_at >= todayStart))
        .map((a): PastVisit => ({ startsAt: a.starts_at, status: a.status, typeName: a.appointment_types?.name ?? null, practitionerName: a.team_members?.full_name ?? null })),
      { now: new Date(nowIso), attended: attended ?? 0, firstVisitAt: ((first ?? []) as { starts_at: string }[])[0]?.starts_at ?? null },
    ),
  }

  // A patient who has been before is never offered a first visit. One who
  // has not -- a lead from the ad whose first visit was cancelled before they
  // came -- is still somebody new, and offered the ad's offer if a lead of
  // theirs came from the ad (patientAudience). The leads are read with the
  // service role: they only decide which type is offered, nothing of them
  // reaches the reply, and an asker without Growth access must not turn the
  // offer into the full-price visit.
  const offered = await loadOfferedTypes(supabase, accountId, config)
  const { data: leads } = await service.from('leads').select('channel, source, external_source, lead_attribution(campaign, ad)').eq('account_id', accountId).eq('patient_id', patientId)
  const audience = patientAudience({
    attended: visitsHad,
    bonoSessionsLeft: facts.bono?.sessionsLeft ?? 0,
    leadOrigins: ((leads ?? []) as { channel: string | null; source: string | null; external_source: string | null; lead_attribution: { campaign: string | null; ad: string | null } | { campaign: string | null; ad: string | null }[] | null }[]).map((lead) => {
      // One-to-one on lead_id: an object, or an array, as receptionistDraft.ts reads it.
      const attribution = Array.isArray(lead.lead_attribution) ? lead.lead_attribution[0] : lead.lead_attribution
      return { channel: lead.channel, source: lead.source, externalSource: lead.external_source, campaign: attribution?.campaign ?? null, ad: attribution?.ad ?? null }
    }),
  })
  const { types, adOnly, regular } = typesForAudience(offered, audience)
  // What a returning relative is offered, and the reactivation visit: a
  // returning patient's types, whoever is writing.
  const returning = audience === 'existing' ? types : typesForAudience(offered, 'existing').types
  // ...but their child may well be new: a patient writing "cita para mi
  // hija" was told there was no first visit (minorsSection).
  const minors = { forNewChild: typesForMinor(offered, false), forReturningChild: typesForMinor(offered, true), children: await loadTutorChildren(service, accountId, patientId) }
  // ...and an adult linked to them as family may be booked for too, as
  // anyone else would be: new, a first visit; returning, the rest.
  // Someone new, linked or not, is referred by them -- the referral visit
  // when the clinic has one (typesForSomeoneTheyBring) -- once they have
  // been to the clinic themselves: a record with only a booked first visit
  // refers nobody.
  // Referring someone takes a visit they really came to: an unmarked one may
  // be a no-show nobody recorded (unmarkedPastVisits is not enough here).
  const referred = Boolean(facts.lastVisitAt)
  const bringsSomeone = { types: typesForSomeoneTheyBring(offered, referred), referred }
  // What the visits and the clinic's bonos cost, from the types and Settings > Bonos.
  const laterPrices = { sessions: typesAfterFirstVisit(offered), packages: await loadPackagePrices(supabase, accountId) }
  // Where the clinic is and when it sees patients, from its settings.
  const clinicDetails = await loadClinicDetails(supabase, accountId, config)
  // Who sees patients, by name (teamSection, fixStyle).
  const [team, separate] = await Promise.all([loadTeamNames(supabase, accountId), loadSeparateWork(supabase, accountId)])
  // What the app holds for them (patientAppSection): the exercises they ask
  // to be sent, and the code the app asks for the first time it is opened.
  const [{ count: exercises, error: exercisesError }, { data: account }] = await Promise.all([
    supabase.from('patient_exercises').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('patient_id', patientId).is('ended_at', null),
    supabase.from('accounts').select('slug').eq('id', accountId).maybeSingle(),
  ])
  const family = { forNew: bringsSomeone.types, forReturning: returning, members: await loadFamilyAdults(service, accountId, patientId) }
  // Who else is on this mobile, and their next visits (phoneSharersSection).
  const phoneSharers = await loadPhoneSharers(service, accountId, patientId)
  // Back after a long break with no bono: the clinic's own visit for that
  // (returningPatientSection), when it is one it offers.
  const reactivationType = returning.find((type) => type.id === config.reactivationAppointmentTypeId)?.name ?? null
  // Moving a visit keeps its type, offered or not -- the prompt lists the
  // visits themselves under patient facts.
  const booked = await loadBookedVisits(supabase, accountId, patientId)
  // The child's first visit too, so its free times are in the list.
  const bookable = uniqueTypes(types, adOnly, booked.types, minors.forNewChild, bringsSomeone.types)
  // Somebody who has been before is seen by their own practitioner; a
  // patient record with no visit yet is still somebody new, and a first
  // visit is with whoever is free -- unless one is booked already.
  // When their own has no free time at all (on leave, say), the times are
  // the rest of the team's, and practitionerIds is what they are really with.
  // Moving a visit already booked keeps it with that visit's practitioner,
  // new or not, so the times offered for the move are hers -- except a first
  // visit, which moves to whoever is free first (movesWithAnyone), so someone
  // new with only that booked sees the whole team's times.
  const keptWith = [...new Set(booked.appointments.filter((a) => !movesWithAnyone(booked.types.find((t) => t.id === a.typeId))).map((a) => a.practitionerId).filter((id): id is string => Boolean(id)))]
  const own = visitsHad > 0 ? await loadPatientPractitioners(supabase, accountId, patientId, booked.practitionerIds) : keptWith.length ? keptWith : null
  const { calendar, practitionerIds } = await loadPatientCalendar(service, accountId, config, bookable, own, patientId)
  // Changed twice already without coming: the next change is a person's
  // (repeatChangeSection).
  const { count: changesWithoutComing, changedToday, limits: changeLimits } = await loadRepeatChanges(service as never, accountId, patientId, calendar.timeZone)
  // Mornings or afternoons, as nearly all their visits are (usualPartOfDaySection).
  const usualPart = await loadUsualPartOfDay(service as never, accountId, patientId, calendar.timeZone)
  // A child's or a relative's times, by name: with their own practitioner,
  // for the types they may have.
  const forWhom: FreeTimesForWhom = (name) => {
    const child = matchChild(minors.children, name)
    const relative = child ? null : matchChild(family.members, name)
    if (child === 'ambiguous' || relative === 'ambiguous') return { error: 'More than one person in their family has that first name. Ask the surname.' }
    if (child) return { practitionerIds: child.practitionerIds, types: child.hasBeenBefore ? minors.forReturningChild : minors.forNewChild }
    if (relative) return { practitionerIds: relative.practitionerIds, types: relative.hasBeenBefore ? family.forReturning : family.forNew }
    // Someone not on file yet -- a child, or an adult they bring: a first
    // visit, with whoever is free.
    return { practitionerIds: null, types: uniqueTypes(minors.forNewChild, bringsSomeone.types) }
  }
  // Everything they wrote here: naming the chiropractor of a first visit
  // being moved is what keeps its move with her (namedByThem).
  const allTheirWords = turns.filter((m) => m.direction === 'inbound').map((m) => m.body ?? '')
  const findFreeTimes = calendar.availability ? freeTimesLookup(service, accountId, config, bookable, calendar.timeZone, practitionerIds, forWhom, patientId, booked, allTheirWords) : null

  // Sent rather than stored: asked for, on the channel they last wrote on
  // (WhatsApp or the app), and nothing in the conversation holding it back.
  const lastInbound = [...turns].reverse().find((m) => m.direction === 'inbound')
  const channel: 'app' | 'whatsapp' | 'sms' | null = lastInbound?.channel === 'app' || lastInbound?.channel === 'whatsapp' || lastInbound?.channel === 'sms' ? lastInbound.channel : null
  const patientApp: PatientAppFacts = { exercises: exercisesError ? null : (exercises ?? 0), hasAccount: Boolean(patient.user_id), writingFromApp: channel === 'app', clinicCode: account?.slug ?? null }
  const asTurns = turns.map((m) => ({ direction: m.direction, sentByAi: m.sent_by_ai === true, automated: m.automated === true, createdAt: m.created_at, body: m.body }))
  let handoverOpen = false
  let handover: { handed_over_at: string | null; handover_lifts_on_reply: boolean | null } | null = null
  if (opts.send) {
    const { data: state } = await service.from('inbox_reply_drafts').select('handed_over_at, handover_lifts_on_reply').eq('account_id', accountId).eq('conversation_key', patientId).maybeSingle()
    handover = state ?? null
    handoverOpen = handoverStillOpen(asTurns, { handedOverAt: state?.handed_over_at ?? null, liftsOnReply: state?.handover_lifts_on_reply === true })
  }
  // A minor's record: nothing is sent to it (inboxSend refuses), so a reply
  // written to go out would fail at the last step and reach a person as an
  // error. It is a draft from the start, and a person is told why.
  const minorsRecord = Boolean(patient.is_minor) && (channel === 'whatsapp' || channel === 'sms')
  // A time tapped from the times offered in the very reply that handed the
  // conversation over: booked in code through the handover, which stays the
  // colleague's for everything else (choseAutoOfferedTime).
  const tapThroughHandover = handoverOpen && Boolean(opts.send) && channel !== null && !minorsRecord &&
    await choseAutoOfferedTime({
      service,
      accountId,
      conversationKey: patientId,
      ours: ours ? { createdAt: ours.created_at, sentByAi: ours.sent_by_ai === true, automated: Boolean(ours.automated) } : null,
      inbound: acceptable(turns.slice(lastOutbound + 1).filter((m) => m.direction === 'inbound').map((m) => m.body)),
      teamNames: team,
    })
  const mayAutoSend = Boolean(opts.send) && channel !== null && (!handoverOpen || tapThroughHandover) && !minorsRecord
  // Why it would not send although it may: somebody from the clinic is in
  // the conversation, or the day's limit is reached.
  const hold = mayAutoSend ? autoReplyHeldBack(asTurns, new Date()) : null
  // A button of the receptionist's offer tapped after a colleague asked
  // something that offers no time of its own ("dime qué día te viene
  // bien"): the tap is the answer, booked in code although a person is in
  // the conversation -- nothing else the model would say (tapAfterColleague).
  const afterColleague = hold === 'person' ? tapAfterColleague(turns.map((m) => ({ direction: m.direction, body: m.body, sentByAi: m.sent_by_ai === true, automated: m.automated === true, createdAt: m.created_at }))) : null
  const tapThroughColleague = Boolean(afterColleague) &&
    await choseAutoOfferedTime({ service, accountId, conversationKey: patientId, ours: { createdAt: afterColleague!.offerAt, sentByAi: true, automated: false }, inbound: afterColleague!.inbound, teamNames: team, tapsOnly: true })
  const sends = mayAutoSend && (hold === null || tapThroughColleague)
  // Its record (receptionist_reply_traces), at whichever exit it leaves by. Only
  // the tick's replies: one a person asked for in the Inbox is theirs.
  const record = (outcome: ReplyOutcome, run: ReceptionistRun | null, extra: { handedOver?: boolean; heldUntil?: Date | null } = {}) =>
    opts.store || opts.send
      ? recordReply(service, { accountId, conversationKey: patientId, kind: 'patient', mode: mayAutoSend ? 'send' : 'draft', outcome, answersThrough: newestInboundAt, run, model: receptionistModelName(), startedAt, ...extra })
      : Promise.resolve()

  // A voice note since the clinic last wrote that could not be transcribed:
  // always a person's, decided here rather than by the model
  // (utils/receptionistFollowThrough.ts). A transcribed one goes on to the
  // model, which reads what it said.
  // The language they write in, for the fixed words below (theirLanguage):
  // Spanish unless their own messages are clearly English.
  // At a US clinic, English unless they are clearly Spanish.
  const theirs = theirLanguage(turns.filter((m) => m.direction === 'inbound').map((m) => m.body)) ?? (us ? 'en' as const : null)
  if (turns.slice(lastOutbound + 1).some((m) => m.direction === 'inbound' && isUnheardVoiceNote(m.media_type, m.transcript)) && newestInboundAt && (opts.store || opts.send)) {
    const now = new Date().toISOString()
    const voiceNoteText = voiceNoteReply(theirs)
    await service.from('inbox_reply_drafts').upsert({ account_id: accountId, conversation_key: patientId, body: voiceNoteText, handover_lifts_on_reply: false, drafted_through_at: newestInboundAt, dismissed_at: null, handed_over_at: sends ? now : null, created_at: now })
    if (!sends || !opts.send || !channel) {
      await record('voice_note', null)
      return { status: 'drafted', draft: voiceNoteText }
    }
    const target = { kind: 'patient' as const, patientId, channel }
    const name = patient.first_name ?? 'Paciente'
    await record('voice_note', null, { handedOver: true })
    try {
      await sendAsReceptionist(opts.send.event, service, accountId, target, withTeamBackOn(voiceNoteText, calendar.teamBackOn ?? null, theirs === 'en' ? 'en' : 'es'))
    } catch (err) {
      console.error(`[receptionist] could not send to patient ${patientId}:`, (err as Error)?.message ?? err)
      await announceHandover(service, accountId, target, name, `${VOICE_NOTE_REASON} ${sendFailedReason(err)}`)
      return { status: 'drafted', draft: voiceNoteText }
    }
    await service.from('inbox_reply_drafts').update({ dismissed_at: new Date().toISOString() }).eq('account_id', accountId).eq('conversation_key', patientId)
    await announceHandover(service, accountId, target, name, VOICE_NOTE_REASON)
    return { status: 'sent', text: voiceNoteText, handedOver: true }
  }

  // A picture of their body or of a medical test: never commented on. It goes
  // to their record and to the chiropractor, in words written here
  // (bodyImageSent), not by the model.
  if (!handoverOpen && newestInboundAt && (opts.store || opts.send) && bodyImageSent(turns.map((m) => ({ direction: m.direction, body: m.body, mediaType: m.media_type, sentByAi: m.sent_by_ai === true, automated: m.automated === true, createdAt: m.created_at })))) {
    const now = new Date().toISOString()
    const imageText = bodyImageReply(theirs)
    await service.from('inbox_reply_drafts').upsert({ account_id: accountId, conversation_key: patientId, body: imageText, handover_lifts_on_reply: false, drafted_through_at: newestInboundAt, dismissed_at: null, handed_over_at: sends ? now : null, created_at: now })
    if (!sends || !opts.send || !channel) {
      await record('drafted', null)
      return { status: 'drafted', draft: imageText }
    }
    const target = { kind: 'patient' as const, patientId, channel }
    const name = patient.first_name ?? 'Paciente'
    await record('sent', null, { handedOver: true })
    try {
      await sendAsReceptionist(opts.send.event, service, accountId, target, withTeamBackOn(imageText, calendar.teamBackOn ?? null, theirs === 'en' ? 'en' : 'es'))
    } catch (err) {
      console.error(`[receptionist] could not send to patient ${patientId}:`, (err as Error)?.message ?? err)
      await announceHandover(service, accountId, target, name, `${BODY_IMAGE_REASON} ${sendFailedReason(err)}`)
      return { status: 'drafted', draft: imageText }
    }
    await service.from('inbox_reply_drafts').update({ dismissed_at: new Date().toISOString() }).eq('account_id', accountId).eq('conversation_key', patientId)
    await announceHandover(service, accountId, target, name, BODY_IMAGE_REASON)
    return { status: 'sent', text: imageText, handedOver: true }
  }

  // Somebody of the team writing from their own record ("220€ bono" from the
  // owner, 3 Dec 2026) is not a patient: nothing to answer (writesFromTheTeam).
  if (newestInboundAt && (opts.store || opts.send)) {
    const { data: staff } = await service.from('team_members').select('full_name, user_id').eq('account_id', accountId).is('deleted_at', null)
    const members = ((staff ?? []) as { full_name: string; user_id: string | null }[]).map((m) => ({ fullName: m.full_name, userId: m.user_id }))
    if (writesFromTheTeam({ firstName: patient.first_name ?? null, lastName: (patient as { last_name?: string | null }).last_name ?? null, userId: patient.user_id ?? null }, members)) {
      await record('no_reply', null)
      return leaveAlone()
    }
    // Written to somebody of the team by name, about nothing the receptionist
    // does ("Hey <name>... I made this for you", 11 Dec 2026): theirs, in
    // silence. The receptionist stays out until somebody has answered.
    const sinceOurs = turns.slice(lastOutbound + 1).filter((m) => m.direction === 'inbound').map((m) => m.body)
    const addressee = handoverOpen ? null : addressedToTeamMember(sinceOurs, members.map((m) => m.fullName))
    if (addressee && opts.send && channel) {
      const now = new Date().toISOString()
      await service.from('inbox_reply_drafts').upsert({ account_id: accountId, conversation_key: patientId, body: '-', drafted_through_at: newestInboundAt, dismissed_at: now, handed_over_at: now, handover_lifts_on_reply: false, created_at: now })
      await record('no_reply', null, { handedOver: true })
      await announceHandover(service, accountId, { kind: 'patient', patientId, channel }, patient.first_name ?? 'Paciente', personalMessageReason(addressee))
      return { status: 'nothing_to_answer' }
    }
    // Only that what they sent was a mistake ("Ostras perdón, me he
    // equivocado", 11 Dec 2026): nothing to answer, and a handover made for
    // what they sent by mistake -- within the last couple of hours, and
    // nobody having answered it -- is lifted, its task ticked off.
    if (onlySaysItWasAMistake(sinceOurs)) {
      const handedOverAt = handover?.handed_over_at ?? null
      if (handoverOpen && handedOverAt && Date.now() - Date.parse(handedOverAt) < MISTAKE_LIFTS_HANDOVER_HOURS * 3600_000) {
        const now = new Date().toISOString()
        await service.from('inbox_reply_drafts').update({ handed_over_at: null }).eq('account_id', accountId).eq('conversation_key', patientId)
        await service.from('staff_tasks').update({ done_at: now }).eq('account_id', accountId).eq('patient_id', patientId).eq('receptionist_handover', true).is('done_at', null).gte('created_at', new Date(Date.parse(handedOverAt) - 60_000).toISOString())
      }
      await record('no_reply', null)
      return leaveAlone()
    }
    // A personal chat of somebody in the team, or an answer to times a
    // person proposed that is not going out on its own: a person's, and no
    // draft or task (teamPersonalChat, answersTimesAPersonProposed).
    const worded = turns.map((m) => ({ direction: m.direction, body: m.body, sentByAi: m.sent_by_ai === true, automated: m.automated === true, createdAt: m.created_at }))
    // Only reels or posts shared: nothing to answer, and nothing to draft.
    if (sinceOurs.length > 0 && sinceOurs.every(isSharedPost)) {
      await record('no_reply', null)
      return leaveAlone()
    }
    // Where it only drafts, a person who has just written in it, or whose
    // conversation it is, gets no draft beside theirs; unanswered in an hour,
    // it is their task (resumeHeldReplies, UNANSWERED_NO_DRAFT_REASON).
    if (!mayAutoSend && !handoverOpen && !minorsRecord) {
      const heldFor = autoReplyHeldBack(asTurns, new Date()) === 'person' ? personActiveUntil(asTurns) : null
      if (heldFor || personsConversation(worded)) {
        await record('held_person', null, { heldUntil: heldFor ?? new Date(Date.now() + PERSON_ACTIVE_MINUTES * 60_000) })
        return leaveAlone()
      }
    }
    if (!handoverOpen && (teamPersonalChat(worded) || (!sends && answersTimesAPersonProposed(worded)))) {
      await record('no_reply', null)
      return leaveAlone()
    }
  }

  // A reply to a campaign: a person's, decided here rather than by the model,
  // which knows nothing of what the campaign offers (answeringCampaign). Once
  // handed over, the next messages wait for that person in silence.
  const campaign = answeringCampaign(turns.map((m) => ({ direction: m.direction, sentByAi: m.sent_by_ai === true, campaign: m.campaign ?? null, createdAt: m.created_at })), new Date())
  // Everything they wrote since the campaign itself was sent -- the
  // receptionist's own answers in between do not reset it.
  let campaignAt = turns.length
  while (campaignAt > 0 && !(turns[campaignAt - 1]!.direction === 'outbound' && turns[campaignAt - 1]!.sent_by_ai !== true)) campaignAt--
  const sinceCampaign = turns.slice(campaignAt).filter((m) => m.direction === 'inbound').map((m) => m.body)
  // An ordinary request for a visit of their own ("Can I book an appointment
  // for Monday?") is answered like any other, with times: nothing in it needs
  // to know what the campaign offers (campaignReplyIsPlainBooking).
  if (campaign && newestInboundAt && (opts.store || opts.send) && !campaignReplyIsPlainBooking(sinceCampaign)) {
    if (handoverOpen) return leaveAlone()
    // "No gracias", a thanks, "¡Felices fiestas!": nothing to answer, and
    // nothing for a colleague either (campaignNeedsNoAnswer).
    if (campaignNeedsNoAnswer(turns.slice(lastOutbound + 1).filter((m) => m.direction === 'inbound').map((m) => m.body))) {
      await record('no_reply', null)
      return leaveAlone()
    }
    const now = new Date().toISOString()
    const reason = campaignReason(campaign)
    const handedOverText = handedOverReply(theirs)
    await service.from('inbox_reply_drafts').upsert({ account_id: accountId, conversation_key: patientId, body: handedOverText, handover_lifts_on_reply: false, drafted_through_at: newestInboundAt, dismissed_at: null, handed_over_at: sends ? now : null, created_at: now })
    if (!sends || !opts.send || !channel) {
      await record('campaign', null)
      return { status: 'drafted', draft: handedOverText }
    }
    const target = { kind: 'patient' as const, patientId, channel }
    const name = patient.first_name ?? 'Paciente'
    await record('campaign', null, { handedOver: true })
    try {
      await sendAsReceptionist(opts.send.event, service, accountId, target, withTeamBackOn(handedOverText, calendar.teamBackOn ?? null, theirs === 'en' ? 'en' : 'es'))
    } catch (err) {
      console.error(`[receptionist] could not send to patient ${patientId}:`, (err as Error)?.message ?? err)
      await announceHandover(service, accountId, target, name, `${reason} ${sendFailedReason(err)}`)
      return { status: 'drafted', draft: handedOverText }
    }
    await service.from('inbox_reply_drafts').update({ dismissed_at: new Date().toISOString() }).eq('account_id', accountId).eq('conversation_key', patientId)
    await announceHandover(service, accountId, target, name, reason)
    return { status: 'sent', text: handedOverText, handedOver: true }
  }

  // Earlier times for a first visit days away (earlierVisitOffers.ts), at a
  // clinic that offers them: an offer open now, or that they are on the list.
  const { data: earlierAccount } = await service.from('accounts').select('earlier_first_visit_offers').eq('id', accountId).maybeSingle()
  const earlierOn = Boolean((earlierAccount as { earlier_first_visit_offers?: boolean } | null)?.earlier_first_visit_offers)
  const earlierVisit = earlierOn ? await loadEarlierVisitFacts(service, accountId, patientId) : null

  // Booking on its own only when it is also answering on its own, and from a
  // calendar it could read: never behind a draft nobody has read yet.
  const actions: BookingContext | null =
    sends && opts.send && channel && calendar.availability
      ? {
          event: opts.send.event,
          service,
          accountId,
          config,
          timeZone: calendar.timeZone,
          types: [...types, ...adOnly],
          booked: { appointments: booked.appointments, types: booked.types },
          changesWithoutComing,
          changeLimits,
          changedToday,
          practitionerIds,
          usualPartOfDay: usualPart,
          person: { kind: 'patient', patientId },
          minors,
          family,
          bringsSomeone,
          onBooked: (summary) => noteInConversation(service, accountId, { kind: 'patient', patientId, channel }, summary),
          conversation: { key: patientId, channel },
          earlierTimeOffers: earlierOn,
          theirWords: turns.slice(lastOutbound + 1).filter((m) => m.direction === 'inbound').map((m) => m.body ?? ''),
          clinicLastWords: ours?.body ?? null,
          // "Soy <name>" from this phone, in the last half day (introducedAsSomeoneElse).
          writerIsSomeoneElse: introducedAsSomeoneElse(turns.filter((m) => m.direction === 'inbound' && Date.now() - Date.parse(m.created_at) < SOMEONE_ELSE_HOURS * 3600_000).map((m) => m.body), { firstName: patient.first_name ?? null, lastName: (patient as { last_name?: string | null }).last_name ?? null }),
          // Someone new naming a condition the clinic does not list (conditionNotTreated).
          untreatedCondition: audience === 'existing' ? null : conditionNotTreated(config.knowledge ?? [], config.escalationRules ?? [], allTheirWords),
        }
      : null
  const book = actions ? bookingTool(actions) : null
  const waitlist = actions ? waitlistTool(actions) : null
  const cancel = actions ? cancelTool(actions) : null
  // Why a first visit was cancelled, asked with the reasons to tap and
  // recorded (utils/cancellationReason.ts): the clinic's only way to know
  // why new patients drop out, and how "later" lands in Recalls.
  if (actions) actions.asksWhyCancelled = true
  const askWhyCancelled = actions ? askWhyCancelledTool(actions) : null
  const cancellationReason = actions ? cancellationReasonTool(actions) : null
  const give = actions ? giveVisitTool(actions) : null
  // Times to tap under the reply, and the day it agrees to write on
  // (utils/receptionistConversion.ts).
  const offerTimes = actions ? (onOffered: Parameters<typeof offerTimesTool>[1]) => offerTimesTool(actions, onOffered) : null
  const writeBack = actions ? writeBackTool(actions) : null
  const stopEarlier = actions && earlierOn ? stopEarlierTimeOffersTool(actions) : null
  // Taking someone who has left off the recalls needs no calendar, only that
  // the reply is sent on its own: a draft waits for a person anyway.
  const stopFollowUps = sends && opts.send && channel ? stopFollowUpsTool({ event: opts.send.event, accountId, patientId }) : null
  // What they sent since the clinic last wrote, pictures included.
  const images = await recentImages(service, turns.slice(lastOutbound + 1))

  // Their answer can only be one of the times it just offered: said so in the
  // prompt, so it books rather than asking "¿te confirmo?" again (5 Nov 2026).
  // A colleague's offer as much as its own: accepted, either is booked.
  const offer = ours && ours.direction === 'outbound' && !ours.automated ? ours.body : ''
  const offeredBy = ours?.sent_by_ai === true ? 'you' as const : 'colleague' as const
  const answered = turns.slice(lastOutbound + 1).filter((m) => m.direction === 'inbound').map((m) => m.body)
  // Not one they tapped and then took back (takenBackTap).
  const chosen = offer && !takenBackTap(answered) ? chosenOfferedTime(offer, (us ? plainUsAnswer(answered) : answered).join(' ')) : null
  // Last in the prompt, after everything the clinics share: a US clinic's
  // language and clock, and what a text message can hold.
  const withPlace = <P extends { conversation: string }>(prompt: P): P => {
    const extra = [us ? usClinicSection() : '', channel === 'sms' ? smsSection() : ''].filter(Boolean)
    return extra.length ? { ...prompt, conversation: [prompt.conversation, ...extra].join('\n\n') } : prompt
  }
  // What goes to a person whatever the model thinks of it (policyFor): a
  // warning sign, a complaint, a refund. Not behind a draft, which a person
  // reads anyway, and not again for a conversation a person already has.
  const policy = sends && !handoverOpen && !tapThroughColleague ? policyFor({ theirs: answered }) : null
  const withPolicy = <P extends { conversation: string }>(prompt: P): P => (policy ? { ...prompt, conversation: `${prompt.conversation}\n\n${policy.note}` } : prompt)
  const withChosenTime = <P extends { conversation: string }>(prompt: P): P => (chosen ? { ...prompt, conversation: `${prompt.conversation}\n\n${chosenTimeNote(chosen, Boolean(book), ours ? { sentOn: clinicDateOf(new Date(ours.created_at), calendar.timeZone), today: clinicDateOf(new Date(), calendar.timeZone) } : undefined, offeredBy)}` } : prompt)

  // The clinic's monthly ceiling, if it set one: checked before the model is
  // asked, because the model call is what the ceiling is there to stop.
  if (await overMonthlyLimit(service, accountId, config.monthlyReplyLimit)) return { status: 'limit_reached' }
  // And the trial's, for a trial that has bought nothing.
  if (await overTrialAllowance(service, accountId)) return { status: 'trial_limit_reached' }

  // One of the times it offered, accepted: booked here, from the offer as it
  // was kept, and confirmed in words written from the booking -- no model is
  // asked (acceptOfferedTime).
  // The language they write in first, their record's only when that cannot
  // be told: a confirmation written in code to someone writing English is
  // in English whatever the record says (10 Dec 2026).
  const language = theirs ?? choiceLanguage(patient.preferred_language)
  // Not with a policy: what they wrote beside it needs the reply to say more.
  const accepted = actions && !policy
    ? await acceptOfferedTime({
        service,
        accountId,
        conversationKey: patientId,
        actions,
        ...(tapThroughColleague
          ? { ours: { createdAt: afterColleague!.offerAt, sentByAi: true, automated: false }, inbound: afterColleague!.inbound, tapsOnly: true }
          : { ours: ours ? { createdAt: ours.created_at, sentByAi: ours.sent_by_ai === true, automated: Boolean(ours.automated) } : null, inbound: acceptable(turns.slice(lastOutbound + 1).filter((m) => m.direction === 'inbound').map((m) => m.body)) }),
        language,
        newPersonReady: true,
        teamNames: team,
      })
    : null
  // Through a handover, only the booking itself: a tap the code could not
  // book (the time went meanwhile) is no reason for the model to take back a
  // conversation a colleague has. Left for them, and the fifteen-minute
  // check tells them which time was accepted (handOverAcceptedUnbooked).
  if (tapThroughHandover && sends && accepted?.kind !== 'reply' && accepted?.kind !== 'booked') {
    console.info(`[receptionist] the time tapped in handed-over conversation ${patientId} was not booked in code; left for a person`)
    return leaveAlone()
  }
  // The same with a colleague in the conversation: only the booking, never
  // the model, which the hold is there to keep out of it.
  if (tapThroughColleague && accepted?.kind !== 'reply' && accepted?.kind !== 'booked') {
    console.info(`[receptionist] the time tapped after a colleague wrote in ${patientId} was not booked in code; left for a person`)
    // Held as before, and picked up again once the colleague's hour is over
    // (resumeHeldReplies); the fifteen-minute check tells them which time was
    // tapped meanwhile (handOverAcceptedUnbooked).
    await record('held_person', null, { heldUntil: personActiveUntil(asTurns) })
    return { status: 'nothing_to_answer' }
  }
  // Booked in code, with a confirmation that is the model's to word: told so
  // instead of which time they chose.
  // A time they chose earlier and is still held, on every later turn (heldChoiceNote).
  const stillHeld = accepted ? '' : await heldChoiceNote(service, accountId, patientId, calendar.timeZone)
  const withHeld = <P extends { conversation: string }>(prompt: P): P => (stillHeld ? { ...prompt, conversation: `${prompt.conversation}\n\n${stillHeld}` } : prompt)
  const withAccepted = <P extends { conversation: string }>(prompt: P): P => (accepted?.kind === 'booked' ? { ...prompt, conversation: `${prompt.conversation}\n\n${alreadyBookedNote(accepted.note)}` } : accepted?.kind === 'held' ? { ...prompt, conversation: `${prompt.conversation}\n\n${accepted.note}` } : withHeld(withChosenTime(prompt)))

  const run = accepted?.kind === 'reply' ? accepted.run : await runReceptionistModel(await createAnthropicClient(apiKey, { feature: 'receptionist_patient', accountId }), {
    model: receptionistModelName(),
    fallbackModel: receptionistFallbackModel(),
    alreadyBooked: accepted?.kind === 'booked' ? { input: accepted.input, details: accepted.details } : null,
    heldTime: accepted?.kind === 'held' ? accepted.slot : null,
    language,
    maxTokens: MAX_TOKENS,
    usClock: us,
    system: withPlace(withPolicy(withAccepted(buildPatientReplyPrompt({ ...config, toneLine: toneWording(config.tone) }, { facts, offeredTypes: types, adOnlyTypes: adOnly, regularFirstVisit: regular, audience, calendar, searchTool: Boolean(findFreeTimes), bookedVisits: booked.visits, changesWithoutComing, changeLimits, sendsItself: sends, canBook: Boolean(book), canWaitlist: Boolean(waitlist), minors, family: { forNew: family.forNew, forReturning: family.forReturning, members: family.members }, bringsSomeone: { ...bringsSomeone, canGive: Boolean(give) }, laterPrices: { ...laterPrices, bonosAsked: asksAboutBonos(allTheirWords) }, usualPartOfDay: usualPart, clinicDetails, team, separate, app: patientApp, reactivationType, canStopFollowUps: Boolean(stopFollowUps), phoneSharers, earlierVisit, canStopEarlier: Boolean(stopEarlier) })))),
    // With the day each message was sent (withDayMarks): "mañana jueves" in
    // yesterday's offer is today, not a week from now.
    messages: withImages(asHistory(withDayMarks(turns.map((m) => ({ direction: m.direction, content: m.body, at: m.created_at })), calendar.timeZone)), images),
    findFreeTimes,
    freeTimes: promptFreeTimes(calendar, config.bookingWindowDays),
    handOver: sends,
    policy,
    // Someone new hurt in an old accident is booked, not handed over (oldInjuryHandOverRefusal).
    refuseHandOver: audience !== 'existing' && book ? (reason: string) => oldInjuryHandOverRefusal(reason, allTheirWords) : null,
    book,
    waitlist,
    cancel,
    askWhyCancelled,
    cancellationReason,
    give,
    stopFollowUps,
    stopEarlier,
    offerTimes,
    writeBack,
    maxTimesPerReply: config.slotsPerReply,
    standingTimes: standingClockTimes(booked.appointments, calendar.timeZone),
    bookedPrice: bookedPriceCheck(booked.types, offered),
    internalNotes: internalNotes(config),
    teamNames: team,
    logLabel: `patient ${patientId}`,
    teamBackOn: calendar.teamBackOn ?? null,
    style: { typeNames: bookable.map((type) => type.name), knowledge: JSON.stringify(config.knowledge ?? []), personaName: config.personaName },
  })
  const { refused, handedOver, toolUses } = run
  // A "correction" of a reply from another day is not one (withoutStaleCorrection).
  let draft = run.text ? withoutStaleCorrection(run.text, turns.filter((m) => m.direction === 'outbound' && m.sent_by_ai === true).map((m) => m.created_at), new Date(), calendar.timeZone) : run.text
  if (draft !== run.text) run.checks.push('stale_correction_dropped')
  // They booked on the web while this was being written: their visit is said,
  // not two other times (onlineBookingMeanwhile).
  const bookedMeanwhile = !refused && draft && run.choices === 'times' && newestInboundAt ? await onlineBookingMeanwhile(service, accountId, { patientId, phone: null }, newestInboundAt, calendar.timeZone, language) : null
  if (bookedMeanwhile) {
    draft = bookedMeanwhile
    run.choices = null
    run.offer = null
    run.checks.push('booked_online_meanwhile')
  }
  // The model judged that nothing needs saying (a thanks the list missed).
  if (!refused && draft && (isNoReply(draft) || saysNothing(draft))) {
    await record('no_reply', run)
    return leaveAlone()
  }

  // Counted for the monthly allowance: every reply it writes, sent or left as
  // a draft -- writing it is what cost money, whatever happens to it next.
  // Not one written in code: no model was paid for.
  if (!refused && draft && !run.inCode) await recordReceptionistReply(service, accountId, patientId, sends && opts.send ? 'sent' : 'draft')
  const name = patient.first_name ?? 'Paciente'
  if (sends && opts.send && channel && newestInboundAt) {
    const target = { kind: 'patient' as const, patientId, channel }
    const now = new Date().toISOString()
    // Nothing to send: their question goes to a person now, and the
    // receptionist stays quiet here until somebody has answered.
    if (refused || !draft) {
      await record('refused', run, { handedOver: true })
      await service.from('inbox_reply_drafts').upsert({ account_id: accountId, conversation_key: patientId, body: '-', drafted_through_at: newestInboundAt, dismissed_at: now, handed_over_at: now, handover_lifts_on_reply: false })
      // And they are told so, unless a person is already writing to them:
      // handed over in silence, a lead who proposed a time at 19:49 heard
      // nothing until 9:27 the next morning (11 Nov 2026).
      const told = await tellHandedOver(opts.send.event, service, accountId, target, { patientId, leadId: null }, readAt, calendar.timeZone, calendar.teamBackOn ?? null, theirs)
      await announceHandover(service, accountId, target, name, told ? REFUSED_REASON : 'La recepcionista no ha podido responder a su último mensaje.')
      return { status: 'refused' }
    }
    // Recorded BEFORE it is sent: answered up to here, with the words kept as
    // a waiting draft. Cut off after the send but before the record, the next
    // tick used to answer the same message again; now the worst a cut-off
    // can do is leave this draft for a person to send -- never a second reply.
    const { error: recordError } = await service.from('inbox_reply_drafts').upsert({
      account_id: accountId,
      conversation_key: patientId,
      body: shown(draft).slice(0, 4000),
      drafted_through_at: newestInboundAt,
      dismissed_at: null,
      // A tap booked through a handover leaves it as it was: what was handed
      // over is still the colleague's (tapThroughHandover).
      handed_over_at: handedOver ? now : tapThroughHandover ? (handover?.handed_over_at ?? null) : null,
      // A promise a colleague was told to keep waits on them only until the
      // patient writes again (handoverStillOpen).
      handover_lifts_on_reply: handedOver ? run.checks.includes('promise_handed_over') : tapThroughHandover && handover?.handover_lifts_on_reply === true,
      created_at: now,
    })
    // Not recorded, not sent: a reply it could not mark would be sent again.
    if (recordError) throw new Error(`could not record the reply before sending: ${recordError.message}`)
    // Read again now: written from a diary or a conversation that has moved
    // on, it stays the waiting draft recorded above rather than going out.
    const holdsBack = await heldBackBeforeSending(service, accountId, { patientId, leadId: null }, readAt, draft, calendar.timeZone, replyActed(toolUses) ? null : newestInboundAt)
    // The change to their diary is that booking, and what the reply is about.
    const heldBack = holdsBack === 'diary' && bookedMeanwhile ? null : holdsBack
    // They wrote again meanwhile: answered whole on the next tick, which sees
    // a message newer than drafted_through_at; this draft is put away.
    if (heldBack === 'newer_message') {
      await record('superseded', run)
      await service.from('inbox_reply_drafts').update({ dismissed_at: now }).eq('account_id', accountId).eq('conversation_key', patientId)
      return { status: 'nothing_to_answer' }
    }
    if (heldBack === 'past_time') {
      await record('held_past_time', run, { handedOver: true })
      await service.from('inbox_reply_drafts').update({ handed_over_at: now, handover_lifts_on_reply: true }).eq('account_id', accountId).eq('conversation_key', patientId)
      await announceHandover(service, accountId, target, name, PAST_TIME_REASON)
    }
    // A person is on it ('person', 'diary'): a draft for them, picked up again
    // once the hold ends if nobody has answered by then (resumeHeldReplies).
    if (heldBack === 'person' || heldBack === 'diary') {
      await record(heldBack === 'person' ? 'held_person' : 'held_diary', run, { heldUntil: new Date(Date.now() + PERSON_ACTIVE_MINUTES * 60_000) })
    }
    if (heldBack) return { status: 'drafted', draft: shown(draft) }
    try {
      await sendAsReceptionist(opts.send.event, service, accountId, target, draft, replyChoices(run, us ? language : patient.preferred_language, draft))
    } catch (err) {
      // Refused (the window closed, "do not contact"...): it stays a waiting
      // draft, so a person still sees what it would have said -- and is told
      // so. A draft nobody was told about left a patient waiting nine hours
      // for a reply already written (6 Nov 2026).
      console.error(`[receptionist] could not send to patient ${patientId}:`, (err as Error)?.message ?? err)
      await record('send_failed', run, { handedOver: true })
      await service.from('inbox_reply_drafts').update({ handed_over_at: new Date().toISOString(), handover_lifts_on_reply: false }).eq('account_id', accountId).eq('conversation_key', patientId)
      await announceHandover(service, accountId, target, name, sendFailedReason(err))
      return { status: 'drafted', draft: shown(draft) }
    }
    // Sent: dealt with, so it no longer shows as a draft.
    await record('sent', run)
    // The times it offered, kept as data: one accepted is booked from here.
    if (run.choices === 'times') await keepOffer(service, accountId, patientId, run.offer)
    // Times offered and nothing booked: asked about once, the next morning,
    // if they have not answered by then.
    await scheduleNudgeAfterOffer(service, accountId, patientId, channel, { text: draft, offeredTimes: run.choices === 'times', changedDiary: replyActed(toolUses) }, calendar.timeZone)
    await service.from('inbox_reply_drafts').update({ dismissed_at: new Date().toISOString() }).eq('account_id', accountId).eq('conversation_key', patientId)
    if (handedOver) await announceHandover(service, accountId, target, name, handedOver)
    return { status: 'sent', text: draft, handedOver: Boolean(handedOver) }
  }

  if (refused || !draft) {
    await record('refused', run)
    return { status: 'refused' }
  }
  if ((opts.store || opts.send) && newestInboundAt) {
    const handOverMinor = Boolean(opts.send) && minorsRecord && channel !== null && !handoverOpen
    const { error } = await service
      .from('inbox_reply_drafts')
      .upsert({ account_id: accountId, conversation_key: patientId, body: shown(draft).slice(0, 4000), drafted_through_at: newestInboundAt, dismissed_at: null, created_at: new Date().toISOString(), ...(handOverMinor ? { handed_over_at: new Date().toISOString(), handover_lifts_on_reply: false } : {}) })
    if (error) throw new Error(`could not store the draft: ${error.message}`)
    if (handOverMinor) await announceHandover(service, accountId, { kind: 'patient', patientId, channel: channel! }, patient.first_name ?? 'Paciente', MINOR_RECORD_REASON)
    // Held back although it may send on its own: a person is in the
    // conversation (picked up again once the hold ends), or the day's limit.
    if (handOverMinor) await record('minor', run, { handedOver: true })
    else if (hold === 'person') await record('held_person', run, { heldUntil: personActiveUntil(asTurns) })
    else if (hold === 'limit') await record('held_limit', run)
    else await record('drafted', run)
  }
  return { status: 'drafted', draft: shown(draft) }
}

/**
 * "Read up to here, nothing to answer", for the tick (patientsDue in
 * receptionist-draft-cron.post.ts compares it with their newest message).
 * Moves only drafted_through_at, and only forward: a draft already waiting
 * keeps its words and stays where the Inbox shows it. With no row yet, the
 * same dismissed '-' mark leaveAlone writes.
 */
async function markReadThrough(service: any, accountId: string, conversationKey: string, at: string | null): Promise<void> {
  if (!at) return
  const { data: moved, error } = await service
    .from('inbox_reply_drafts')
    .update({ drafted_through_at: at })
    .eq('account_id', accountId)
    .eq('conversation_key', conversationKey)
    .lt('drafted_through_at', at)
    .select('conversation_key')
  if (error) {
    console.error(`[receptionist] could not mark ${conversationKey} as read:`, error.message)
    return
  }
  if (moved?.length) return
  const now = new Date().toISOString()
  // ignoreDuplicates: a row already at or past `at` is left as it is.
  const { error: insertError } = await service
    .from('inbox_reply_drafts')
    .upsert({ account_id: accountId, conversation_key: conversationKey, body: '-', drafted_through_at: at, dismissed_at: now, created_at: now }, { onConflict: 'account_id,conversation_key', ignoreDuplicates: true })
  if (insertError) console.error(`[receptionist] could not mark ${conversationKey} as read:`, insertError.message)
}
