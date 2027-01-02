import { accountRegionOf } from '~/server/utils/accountMoney'
import { fromUsClock, plainUsAnswer, smsSection, toUsWords, usClinicSection } from '~/utils/receptionistUsClinic'
import { smsKeyword } from '~/utils/smsText'
import { withTeamBackOn } from '~/utils/receptionistHandover'
import { bookedPriceCheck } from '~/utils/receptionistBookedPrice'
import type { H3Event } from 'h3'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { overMonthlyLimit, overTrialAllowance, recordReceptionistReply } from '~/server/utils/receptionistUsage'
import { announceHandover, heldBackBeforeSending, noteInConversation, PAST_TIME_REASON, sendAsReceptionist, tellHandedOver, replyChoices } from '~/server/utils/receptionistSend'
import { followUpChannel, scheduleNudgeAfterOffer } from '~/server/utils/receptionistFollowUps'
import { askWhyCancelledTool, bookingTool, cancellationReasonTool, cancelTool, giveVisitTool, offerTimesTool, stopEarlierTimeOffersTool, waitlistTool, writeBackTool, type BookingContext } from '~/server/utils/receptionistBooking'
import { recentImages, withImages } from '~/server/utils/receptionistImages'
import { transcribeVoiceNotes } from '~/server/utils/voiceNoteTranscripts'
import { historyLine, standingClockTimes, withDayMarks, withoutStaleCorrection } from '~/utils/receptionistHistory'
import { clinicDateOf } from '~/utils/clinicClock'
import { autoReplyHeldBack, sentBySystem, isSharedPost, personsConversation, isNoReply, isNoReplyMessage, personActiveUntil, PERSON_ACTIVE_MINUTES, replyActed, vendorPitch } from '~/utils/receptionistAutoReply'
import { recordReply, type ReplyOutcome } from '~/server/utils/receptionistTrace'
import { questionsFirst } from '~/utils/receptionistQuestionsFirst'
import { buildSystemPrompt, unmarkedPastVisits, loadBookedVisits, loadRepeatChanges, loadUsualPartOfDay, loadClinicDetails, loadOfferedTypes, loadTeamNames, loadSeparateWork, loadPackagePrices, loadPatientCalendar, loadPatientPractitioners, loadTutorChildren, toConfig, uniqueTypes, type LeadOrigin } from '~/server/utils/receptionist'
import { AWAY_ORIGIN } from '~/utils/receptionistAwayMessage'
import { onlineBookingMeanwhile } from '~/server/utils/receptionistOnlineBooking'
import { asksAboutBonos } from '~/utils/receptionistHabits'
import { freeTimesLookup, promptFreeTimes, receptionistFallbackModel, receptionistModelName, runReceptionistModel, type ReceptionistRun } from '~/server/utils/receptionistModel'
import { acceptOfferedTime, alreadyBookedNote, choseAutoOfferedTime, heldChoiceNote, keepOffer } from '~/server/utils/receptionistOffers'
import { takenBackTap } from '~/utils/receptionistOffers'
import { answersLeadOnItsOwn, cameFromAd, leadFormAnswers, oldInjuryHandOverRefusal } from '~/utils/receptionistLeadOrigin'
import { leadNameIsTheirs, movesWithAnyone, typesForAudience, typesAfterFirstVisit, typesForMinor, typesForReferral, typesForSomeoneTheyBring, type ReceptionistAudience } from '~/utils/receptionistTypes'
import { policyFor } from '~/utils/receptionistPolicy'
import { internalNotes } from '~/utils/receptionistGuard'
import { bodyImageReply, bodyImageSent, BODY_IMAGE_REASON, conditionNotTreated, chosenOfferedTime, chosenTimeNote, isUnheardVoiceNote, saysNothing, REFUSED_REASON, sendFailedReason, VOICE_NOTE_REASON, voiceNoteReply } from '~/utils/receptionistFollowThrough'
import { theirLanguage } from '~/utils/receptionistLanguageCheck'

/** stop_follow_ups, for a lead: there is nothing of theirs to stop. */
async function leadHasNoFollowUps(): Promise<{ content: string; isError: boolean }> {
  return { content: 'They are not one of the clinic\'s patients yet, so they have no follow-ups to stop. Do not call it again: just answer them.', isError: true }
}

// Writing a receptionist reply for one lead.
//
// Extracted so the two callers cannot drift: the button in the Inbox
// (/api/growth/leads/:id/draft-reply) and the tick that drafts without being
// asked (/api/automations/receptionist-draft-cron). They must produce the
// same sentence for the same conversation -- an owner who presses the button
// and gets something different from what the tick would have written has no
// reason to trust either.
//
// Nothing here sends anything. It writes leads.ai_draft_body and returns.

// Sonnet, not Opus.
//
// This writes a short WhatsApp reply to a lead, in Spanish, from a persona
// and a handful of knowledge cards -- the kind of constrained, well-briefed
// writing Sonnet does as well as Opus, and a member of staff reads every
// word before it is sent, so the failure mode is a worse first draft rather
// than a bad message reaching a patient.
//
// It is also the only part of Growth with a per-use cost. Growth is a 39
// euro add-on and a busy clinic can draft well over a thousand replies a
// month, so the model choice is what decides whether the add-on is
// profitable at all. The support assistant has run on Sonnet since it
// shipped for the same reason. Which model is receptionistModelName's.
//
// 2048 output tokens, thinking included: Haiku thinks more than Sonnet and
// was cut off at 1024 in 2 of 90 eval replies (21 Nov 2026); only what is
// written is paid for, and Sonnet never came near it.
const MAX_TOKENS = 2048

/**
 * How much conversation the model is given.
 *
 * Enough to follow what has been asked and answered, not the whole history:
 * a lead thread is a WhatsApp conversation, and the last dozen turns are what
 * a receptionist picking it up would read before replying.
 */
const HISTORY_TURNS = 24

/**
 * Where the receptionist may answer a lead on its own. WhatsApp through the
 * Inbox's own send; the website chat and Messenger through theirs
 * (sendAsReceptionist), and Instagram through its own since 5 Dec 2026: it
 * used to stay a draft for a person, and two leads who asked for a visit had
 * a correct draft each that nobody sent all day.
 */
const AUTO_SEND_CHANNELS = ['whatsapp', 'webchat', 'messenger', 'instagram', 'sms']

/**
 * Channels a lead writes on without the clinic learning their number. An
 * Instagram DM carries none either: answered by itself, the receptionist has
 * to ask for it before booking, as on Messenger.
 */
const NUMBERLESS_CHANNELS = ['webchat', 'messenger', 'instagram']

export type DraftOutcome =
  /** Written to ai_draft_body. */
  | { status: 'drafted'; draft: string }
  /** Sent to the lead by the receptionist itself (`send`); nothing stored. */
  | { status: 'sent'; text: string; handedOver: boolean }
  /** No model key on this deployment -- a normal state, not a failure. */
  | { status: 'unavailable' }
  /** The model declined. An answer, not an error. */
  | { status: 'refused' }
  /** The receptionist is switched off for this account. */
  | { status: 'disabled' }
  /** This lead is not one the receptionist answers. */
  | { status: 'blocked' }
  /** The lead has said nothing new to reply to. */
  | { status: 'nothing_to_answer' }
  /** The lead is gone or not this account's. */
  | { status: 'not_found' }
  /** The clinic's monthly ceiling is reached (receptionist_config.monthly_reply_limit). */
  | { status: 'limit_reached' }
  /** A trial that has bought nothing has used its allowance (RECEPTIONIST_TRIAL_REPLIES). */
  | { status: 'trial_limit_reached' }

/**
 * Drafts a reply and stores it, or says why it did not.
 *
 * Returns rather than throws: the cron needs to skip a lead and carry on,
 * and the HTTP route needs to turn the same outcomes into status codes. A
 * shared function that threw would force the cron to catch strings.
 *
 * `calendarClient` reads the free times and must be the service role (see
 * loadReceptionistCalendar): the Inbox button passes one alongside the
 * member's own client, the cron's is already that.
 */
export async function draftLeadReply(
  supabase: any,
  accountId: string,
  leadId: string,
  calendarClient: any = supabase,
  // From the tick, when the clinic's hours switches say the receptionist
  // answers now (utils/receptionistAutoReply.ts): the reply is sent rather
  // than stored -- unless a person is in the conversation, the day's limit is
  // reached, or it is not a WhatsApp conversation, when it drafts as before.
  // `fromTick`: asked by the draft tick rather than by a person in Growth.
  opts: { send?: { event: H3Event }; fromTick?: boolean } = {},
): Promise<DraftOutcome> {
  // What everything below is read as of: anything the team does after this,
  // in the conversation or the diary, holds a sent reply back (heldBackBeforeSending).
  const readAt = new Date().toISOString()
  const startedAt = Date.now()
  const { data: lead } = await supabase
    .from('leads')
    // Where they came from, so a reply that depends on it (an ad-only price)
    // is given without asking a question the record already answers.
    .select('id, full_name, email, phone, ai_state, patient_id, channel, source, external_source, ai_draft_body, lead_attribution(campaign, ad)')
    .eq('id', leadId)
    .eq('account_id', accountId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!lead) return { status: 'not_found' }

  // 'blocked' is the one state that means "this person does not get answered
  // by us". Honoured here rather than only in the UI: a drafted reply is one
  // click from being sent, so the decision has to hold server-side too.
  if (lead.ai_state === 'blocked') return { status: 'blocked' }

  const { data: configRow } = await supabase
    .from('receptionist_config')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()
  const config = toConfig(configRow)

  // Checked before the model key: "you turned this off" is something the
  // clinic chose and can undo; "this deployment has no key" is neither.
  if (!config.enabled) return { status: 'disabled' }

  const { data: messages } = await supabase
    .from('whatsapp_messages')
    .select('id, direction, body_preview, created_at, sent_by_ai, channel, template_name, rule_id, automation_action_id, origin, media_type, media_storage_path, media_mime_type, media_filename, transcript')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
    .limit(HISTORY_TURNS)

  // Without the phone's own "estamos cerrados", which is nobody's answer.
  const ordered = [...(messages ?? [])].reverse().filter((m: { origin?: string | null }) => m.origin !== AWAY_ORIGIN)
  // Voice notes as what they said, where they can be transcribed; the rest
  // still read as "[Voice note]". The service role writes the transcript, as
  // it reads the images below.
  await transcribeVoiceNotes(calendarClient, ordered, useRuntimeConfig().mistralApiKey)
  // A US clinic: every time read on a 24-hour clock, as all the code below
  // does, and told back in theirs when it is sent (utils/receptionistUsClinic.ts).
  const us = (await accountRegionOf(supabase, accountId)) === 'us'
  if (us) {
    for (const m of ordered as { body_preview: string | null; transcript?: string | null }[]) {
      if (m.body_preview) m.body_preview = fromUsClock(m.body_preview)
      if (m.transcript) m.transcript = fromUsClock(m.transcript)
    }
  }
  const shown = (text: string) => (us ? toUsWords(text) : text)
  // As the model reads each one: reminders marked as the system's, a voice
  // note or a photo as what it is rather than dropped (historyLine).
  const lineOf = (m: { direction: string; body_preview: string | null; sent_by_ai?: boolean | null; template_name?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null; media_type?: string | null; media_filename?: string | null; transcript?: string | null }) =>
    historyLine({ direction: m.direction, body: m.body_preview, automated: sentBySystem(m), sentByAi: m.sent_by_ai === true, templateName: m.template_name, mediaType: m.media_type, mediaFilename: m.media_filename, transcript: m.transcript })
  const dated = ordered
    .map((m: Parameters<typeof lineOf>[0] & { created_at: string }) => ({ role: m.direction === 'inbound' ? ('user' as const) : ('assistant' as const), content: lineOf(m), at: m.created_at }))
    .filter((m: { content: string }) => m.content.length > 0)
  const history = dated.map(({ role, content }: { role: 'user' | 'assistant'; content: string }) => ({ role, content }))

  // Nothing to answer. Better than drafting a greeting nobody asked for and
  // presenting it as a reply to something.
  // The newest inbound message this draft answers. Recorded with the draft so
  // the tick knows it has already read this far, and does not write another
  // one the moment somebody discards this.
  const newestInboundAt = [...ordered].reverse().find((m: { direction: string }) => m.direction === 'inbound')?.created_at ?? null

  if (history.length === 0 || history[history.length - 1]!.role !== 'user') {
    // Someone answered after them, so nothing to answer -- recorded, or the
    // tick sends this lead here again every minute while their message is in
    // WhatsApp's 24-hour window (as patientReplyDraft.ts did until 15 Dec
    // 2026). Only the mark moves: a draft already waiting stays.
    if (newestInboundAt) await supabase.from('leads').update({ ai_drafted_through_at: newestInboundAt }).eq('id', leadId).eq('account_id', accountId)
    return { status: 'nothing_to_answer' }
  }

  // Read as answered, with nothing sent or drafted: the tick moves past it.
  const leaveAlone = async (): Promise<DraftOutcome> => {
    if (newestInboundAt) await supabase.from('leads').update({ ai_draft_body: null, ai_drafted_through_at: newestInboundAt }).eq('id', leadId).eq('account_id', accountId)
    return { status: 'nothing_to_answer' }
  }

  // "Gracias", "Ok", "👍" since the clinic last wrote: the clinic's own list
  // of messages that want no answer, checked before any model is asked.
  const lastOutbound = ordered.map((m: { direction: string }) => m.direction).lastIndexOf('outbound')
  const sinceOurs = ordered.slice(lastOutbound + 1).map(lineOf)
  const ours = lastOutbound >= 0 ? ordered[lastOutbound] : null
  // STOP, START and HELP are dealt with as they arrive (api/sms/webhook.post.ts).
  const newest = ordered[ordered.length - 1] as { channel?: string | null; body_preview: string | null }
  if (newest.channel === 'sms' && smsKeyword(newest.body_preview)) return leaveAlone()
  const ourLast = ours ? { body: ours.body_preview ?? '', automated: sentBySystem(ours) } : null
  if (isNoReplyMessage(sinceOurs, config.noReplyPhrases, ourLast)) return leaveAlone()
  // Somebody selling to the clinic (vendorPitch): the owner's, and no draft
  // or task -- a "colaboración" is not a lead.
  if (vendorPitch(ordered.filter((m: { direction: string }) => m.direction === 'inbound').map(lineOf))) return leaveAlone()
  // Only reels or posts shared (24 Dec 2026: twelve in a night, and a draft
  // asking what they needed): nothing to answer.
  if (sinceOurs.length > 0 && sinceOurs.every(isSharedPost)) return leaveAlone()

  const apiKey = useRuntimeConfig().anthropicApiKey
  if (!apiKey) return { status: 'unavailable' }

  // One-to-one on lead_id, so PostgREST embeds an object -- read as either
  // shape, because an array here would otherwise read as "no attribution".
  const attribution = Array.isArray(lead.lead_attribution) ? lead.lead_attribution[0] : lead.lead_attribution
  const leadOrigin: LeadOrigin = {
    channel: lead.channel ?? null,
    source: lead.source ?? null,
    externalSource: lead.external_source ?? null,
    campaign: attribution?.campaign ?? null,
    ad: attribution?.ad ?? null,
  }

  // "Solo leads de anuncios" (ad_leads_only): the tick answers only somebody
  // who came from an ad. A stranger writing to the number is the team's, read
  // in the Inbox; a person pressing "Draft a reply" in Growth still gets one.
  if (opts.fromTick && !answersLeadOnItsOwn(config.adLeadsOnly, leadOrigin)) return leaveAlone()

  // Which appointment this person is after: a first visit -- the ad's offer
  // when they came from the ad -- unless the lead is somebody who has been
  // to the clinic before, who is never offered a first visit again.
  // Came, for the referral rules: a completed visit. Had a visit, for who
  // they are: a completed one, or at a clinic that does not mark them, one
  // whose time is over (unmarkedPastVisits).
  const cameBefore = await hasBeenBefore(supabase, accountId, lead.patient_id)
  const audience: ReceptionistAudience = cameBefore || (await unmarkedPastVisits(supabase, accountId, lead.patient_id)) > 0
    ? 'existing'
    : cameFromAd(leadOrigin)
      ? 'new_from_ad'
      : 'new'

  // Read now, not when the receptionist was configured: a type archived or
  // withheld since then is gone from this reply.
  const offered = await loadOfferedTypes(supabase, accountId, config)
  const { types, adOnly, regular } = typesForAudience(offered, audience)
  // Or for their child (minorsSection): what a child may have, and the
  // children already on file with them as tutor, once they are a patient.
  const minors = { forNewChild: typesForMinor(offered, false), forReturningChild: typesForMinor(offered, true), children: await loadTutorChildren(supabase, accountId, lead.patient_id ?? null) }
  // Or for someone new they bring, referred by them (someoneTheyBringSection);
  // and someone new may have the referral visit themselves, once they name
  // the patient who referred them (referralSection).
  // Only someone who has been to the clinic refers the person they bring.
  const bringsSomeone = { types: typesForSomeoneTheyBring(offered, cameBefore), referred: cameBefore }
  // What comes after a first visit, for "¿y luego cuánto?" -- from the types
  // and the clinic's bonos, not from a card kept in step by hand.
  const laterPrices = { sessions: typesAfterFirstVisit(offered), packages: await loadPackagePrices(supabase, accountId) }
  // What they wrote in the clinic's form, as their own words: a worsening
  // symptom described only there is still an escalation (leadFormSection).
  const { data: formEvent } = await supabase
    .from('lead_events')
    .select('body')
    .eq('lead_id', leadId)
    .eq('account_id', accountId)
    .eq('kind', 'qualification')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const leadForm = leadFormAnswers(formEvent?.body ?? null)
  // Where the clinic is and when it sees patients, from its settings.
  const clinicDetails = await loadClinicDetails(supabase, accountId, config)
  // Who sees patients, by name: the prompt reads their gender from it, and a
  // reply calls them by first name (teamSection, fixStyle).
  const [team, separate] = await Promise.all([loadTeamNames(supabase, accountId), loadSeparateWork(supabase, accountId)])
  const referralTypes = audience === 'existing' ? [] : typesForReferral(offered)
  const referral = referralTypes.length ? { types: referralTypes } : undefined
  // A lead who has booked their first visit and wants to move it is offered
  // times for that same visit, offer price and all.
  const booked = await loadBookedVisits(supabase, accountId, lead.patient_id)
  // The child's first visit too, so its free times are in the list.
  const bookable = uniqueTypes(types, adOnly, booked.types, minors.forNewChild, bringsSomeone.types, referralTypes)
  // And the calendar as it is now, so the times offered are ones that are
  // free rather than ones the model made up.
  // A first visit is with whoever is free; somebody who has been before is
  // seen by their own practitioner.
  // When their own has no free time at all (on leave, say), the times are
  // the rest of the team's, and practitionerIds is what they are really with.
  // Moving a visit already booked keeps it with its practitioner, except a
  // first visit, which moves to whoever is free first (movesWithAnyone).
  const keptWith = [...new Set(booked.appointments.filter((a) => !movesWithAnyone(booked.types.find((t) => t.id === a.typeId))).map((a) => a.practitionerId).filter((id): id is string => Boolean(id)))]
  const own = audience === 'existing' ? await loadPatientPractitioners(supabase, accountId, lead.patient_id, booked.practitionerIds) : keptWith.length ? keptWith : null
  const { calendar, practitionerIds } = await loadPatientCalendar(calendarClient, accountId, config, bookable, own, `lead:${leadId}`)
  // Changed twice already without coming: the next change is a person's
  // (repeatChangeSection).
  const { count: changesWithoutComing, changedToday, limits: changeLimits } = await loadRepeatChanges(calendarClient as never, accountId, lead.patient_id ?? null, calendar.timeZone)
  // Mornings or afternoons, as nearly all their visits are (usualPartOfDaySection).
  const usualPart = await loadUsualPartOfDay(calendarClient as never, accountId, lead.patient_id ?? null, calendar.timeZone)
  // Everything they wrote here: naming the chiropractor of a first visit
  // being moved is what keeps its move with her (namedByThem).
  const allTheirWords = ordered.filter((m: { direction: string }) => m.direction === 'inbound').map((m: { body_preview: string | null }) => m.body_preview ?? '')
  const findFreeTimes = calendar.availability ? freeTimesLookup(calendarClient, accountId, config, bookable, calendar.timeZone, practitionerIds, null, `lead:${leadId}`, booked, allTheirWords) : null

  // Sent rather than drafted: asked for, a conversation on a channel it can
  // send on by itself (AUTO_SEND_CHANNELS), and nothing holding it back in
  // the conversation itself.
  const lastInbound = [...ordered].reverse().find((m: { direction: string }) => m.direction === 'inbound') as { channel?: string | null } | undefined
  const replyChannel = lastInbound?.channel ?? 'whatsapp'
  const asTurns = ordered.map((m: { direction: string; body_preview?: string | null; sent_by_ai?: boolean | null; created_at: string; template_name?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null }) => ({ direction: m.direction, sentByAi: m.sent_by_ai === true, automated: sentBySystem(m), createdAt: m.created_at, body: m.body_preview ?? '' }))
  const mayAutoSend = Boolean(opts.send) && AUTO_SEND_CHANNELS.includes(replyChannel)
  // Why it would not send although it may: somebody from the clinic is in
  // the conversation, or the day's limit is reached.
  const hold = mayAutoSend ? autoReplyHeldBack(asTurns, new Date()) : null
  const sends = mayAutoSend && hold === null
  // A person has it: the tick answers only a time tapped from the offer the
  // receptionist sent last, booked in code through the handover, as for a
  // patient (leadsWhoChoseThroughHandover). Anything else is the colleague's,
  // and stays unread for when they hand it back.
  // What the code may book a time from, with no model asked (plainUsAnswer).
  const sinceTheirs = () => {
    const words = ordered.slice(lastOutbound + 1).filter((m: { direction: string }) => m.direction === 'inbound').map((m: { body_preview: string | null }) => m.body_preview ?? '')
    return us ? plainUsAnswer(words) : words
  }
  const handedOverAlready = Boolean(opts.fromTick) && lead.ai_state === 'needs_human'
  if (handedOverAlready) {
    const tapped = sends && await choseAutoOfferedTime({
      service: calendarClient,
      accountId,
      conversationKey: `lead:${leadId}`,
      ours: ours ? { createdAt: ours.created_at, sentByAi: ours.sent_by_ai === true, automated: Boolean(ourLast?.automated) } : null,
      inbound: sinceTheirs(),
      teamNames: team,
    })
    if (!tapped) return { status: 'nothing_to_answer' }
  }
  // What goes to a person whatever the model thinks of it (policyFor): a
  // warning sign, in a message or only in the clinic's form, a complaint, a
  // refund. Not behind a draft, which a person reads anyway, and not again
  // for a conversation a person already has.
  const policy = sends && !handedOverAlready ? policyFor({ theirs: sinceTheirs(), form: { answers: leadForm, turns: asTurns } }) : null
  // Its record (receptionist_reply_traces), at whichever exit it leaves by.
  const record = (outcome: ReplyOutcome, run: ReceptionistRun | null, extra: { handedOver?: boolean; heldUntil?: Date | null } = {}) =>
    recordReply(calendarClient, { accountId, conversationKey: `lead:${leadId}`, kind: 'lead', mode: mayAutoSend ? 'send' : 'draft', outcome, answersThrough: newestInboundAt, run, model: receptionistModelName(), startedAt, ...extra })

  // Where it only drafts, a person who has just written in the conversation,
  // or whose conversation it is, gets no draft beside theirs; unanswered in an
  // hour, it is their task (resumeHeldReplies). Asked for in Growth, it is
  // still theirs to have.
  if (opts.fromTick && !mayAutoSend) {
    const heldFor = autoReplyHeldBack(asTurns, new Date()) === 'person' ? personActiveUntil(asTurns) : null
    if (heldFor || personsConversation(asTurns)) {
      await record('held_person', null, { heldUntil: heldFor ?? new Date(Date.now() + PERSON_ACTIVE_MINUTES * 60_000) })
      return leaveAlone()
    }
  }

  // A voice note since the clinic last wrote that could not be transcribed:
  // always a person's, decided here rather than by the model
  // (utils/receptionistFollowThrough.ts). A transcribed one goes on to the
  // model, which reads what it said.
  // The language they write in, for the fixed words below (theirLanguage):
  // Spanish unless their own messages are clearly English.
  // At a US clinic, English unless they are clearly Spanish.
  const theirs = theirLanguage(ordered.filter((m: { direction: string }) => m.direction === 'inbound').map((m: { body_preview: string | null }) => m.body_preview ?? '')) ?? (us ? 'en' as const : null)
  if (ordered.slice(lastOutbound + 1).some((m: { direction: string; media_type?: string | null; transcript?: string | null; body_preview?: string | null }) => m.direction === 'inbound' && isUnheardVoiceNote(m.media_type, m.transcript, m.body_preview))) {
    const voiceNoteText = voiceNoteReply(theirs)
    // A draft already waiting is a person's to finish and stays as it is; the
    // voice note becomes a task beside it. Before, such a lead was not read
    // at all, and a voice note left nothing (6 Dec 2026).
    if (lead.ai_draft_body && opts.fromTick) {
      if (newestInboundAt) await supabase.from('leads').update({ ai_drafted_through_at: newestInboundAt }).eq('id', leadId).eq('account_id', accountId)
      await record('voice_note', null, { handedOver: true })
      await announceHandover(supabase, accountId, { kind: 'lead', leadId, channel: replyChannel }, lead.full_name ?? 'Lead', VOICE_NOTE_REASON)
      return { status: 'drafted', draft: lead.ai_draft_body }
    }
    await supabase.from('leads').update({ ai_draft_body: voiceNoteText, ai_draft_created_at: new Date().toISOString(), ...(newestInboundAt ? { ai_drafted_through_at: newestInboundAt } : {}) }).eq('id', leadId).eq('account_id', accountId)
    if (!sends || !opts.send) {
      await record('voice_note', null)
      return { status: 'drafted', draft: voiceNoteText }
    }
    const target = { kind: 'lead' as const, leadId, channel: replyChannel }
    const name = lead.full_name ?? 'Lead'
    await record('voice_note', null, { handedOver: true })
    await handToPerson(supabase, accountId, leadId)
    try {
      await sendAsReceptionist(opts.send.event, supabase, accountId, target, withTeamBackOn(voiceNoteText, calendar.teamBackOn ?? null, theirs === 'en' ? 'en' : 'es'))
    } catch (err) {
      console.error(`[receptionist] could not send to lead ${leadId}:`, (err as Error)?.message ?? err)
      await announceHandover(supabase, accountId, target, name, `${VOICE_NOTE_REASON} ${sendFailedReason(err)}`)
      return { status: 'drafted', draft: voiceNoteText }
    }
    await supabase.from('leads').update({ ai_draft_body: null }).eq('id', leadId).eq('account_id', accountId)
    await announceHandover(supabase, accountId, target, name, VOICE_NOTE_REASON)
    return { status: 'sent', text: voiceNoteText, handedOver: true }
  }

  // A picture of their body or of a medical test: never commented on. It goes
  // to the chiropractor, in words written here (bodyImageSent): "por lo que
  // describes..." with a price and times went to a lead who had sent one
  // (7 Dec 2026).
  if (bodyImageSent(ordered.map((m: { direction: string; body_preview: string | null; media_type?: string | null; sent_by_ai?: boolean | null; created_at: string; template_name?: string | null; rule_id?: string | null; automation_action_id?: string | null; origin?: string | null }) => ({ direction: m.direction, body: m.body_preview, mediaType: m.media_type, sentByAi: m.sent_by_ai === true, automated: sentBySystem(m), createdAt: m.created_at })))) {
    const imageText = bodyImageReply(theirs)
    await supabase.from('leads').update({ ai_draft_body: imageText, ai_draft_created_at: new Date().toISOString(), ...(newestInboundAt ? { ai_drafted_through_at: newestInboundAt } : {}) }).eq('id', leadId).eq('account_id', accountId)
    if (!sends || !opts.send) {
      await record('drafted', null)
      return { status: 'drafted', draft: imageText }
    }
    const target = { kind: 'lead' as const, leadId, channel: replyChannel }
    const name = lead.full_name ?? 'Lead'
    await record('sent', null, { handedOver: true })
    await handToPerson(supabase, accountId, leadId)
    try {
      await sendAsReceptionist(opts.send.event, supabase, accountId, target, withTeamBackOn(imageText, calendar.teamBackOn ?? null, theirs === 'en' ? 'en' : 'es'))
    } catch (err) {
      console.error(`[receptionist] could not send to lead ${leadId}:`, (err as Error)?.message ?? err)
      await announceHandover(supabase, accountId, target, name, `${BODY_IMAGE_REASON} ${sendFailedReason(err)}`)
      return { status: 'drafted', draft: imageText }
    }
    await supabase.from('leads').update({ ai_draft_body: null }).eq('id', leadId).eq('account_id', accountId)
    await announceHandover(supabase, accountId, target, name, BODY_IMAGE_REASON)
    return { status: 'sent', text: imageText, handedOver: true }
  }

  // A clinic offering earlier times for first visits (earlierVisitOffers.ts):
  // a lead who books one far ahead is told, and may say they would rather not.
  const { data: earlierAccount } = await calendarClient.from('accounts').select('earlier_first_visit_offers').eq('id', accountId).maybeSingle()
  const earlierOn = Boolean((earlierAccount as { earlier_first_visit_offers?: boolean } | null)?.earlier_first_visit_offers)

  // Booking on its own only when it is also answering on its own, and from a
  // calendar it could read: never behind a draft nobody has read yet.
  const actions: BookingContext | null =
    sends && opts.send && calendar.availability
      ? {
          event: opts.send.event,
          service: calendarClient,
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
          person: { kind: 'lead', leadId, patientId: lead.patient_id ?? null },
          minors,
          bringsSomeone,
          referral,
          onBooked: (summary) => noteInConversation(calendarClient, accountId, { kind: 'lead', leadId }, summary),
          conversation: { key: `lead:${leadId}`, channel: followUpChannel(replyChannel) },
          earlierTimeOffers: earlierOn,
          theirWords: ordered.slice(lastOutbound + 1).filter((m: { direction: string }) => m.direction === 'inbound').map((m: { body_preview: string | null }) => m.body_preview ?? ''),
          clinicLastWords: (ours as { body_preview?: string | null } | null)?.body_preview ?? null,
          // Someone new naming a condition the clinic does not list (conditionNotTreated).
          untreatedCondition: audience === 'existing' ? null : conditionNotTreated(config.knowledge ?? [], config.escalationRules ?? [], [...allTheirWords, ...leadForm.map((a) => a.answer)]),
        }
      : null
  const book = actions ? bookingTool(actions) : null
  const waitlist = actions ? waitlistTool(actions) : null
  const cancel = actions ? cancelTool(actions) : null
  // As for a patient (patientReplyDraft.ts): a lead whose first visit was
  // booked here can cancel it here too, and is asked why.
  if (actions) actions.asksWhyCancelled = true
  const askWhyCancelled = actions ? askWhyCancelledTool(actions) : null
  const cancellationReason = actions ? cancellationReasonTool(actions) : null
  const give = actions ? giveVisitTool(actions) : null
  // Times to tap under the reply, and the day it agrees to write on
  // (utils/receptionistConversion.ts).
  const offerTimes = actions ? (onOffered: Parameters<typeof offerTimesTool>[1]) => offerTimesTool(actions, onOffered) : null
  const writeBack = actions ? writeBackTool(actions) : null
  const stopEarlier = actions && earlierOn ? stopEarlierTimeOffersTool(actions) : null
  // A lead has no follow-ups of a patient's to stop, but is offered the tool
  // all the same, refused, so that its tools are a patient's and the two
  // share one cached prompt (utils/receptionistPrompt.ts); its prompt says
  // not to call it.
  const stopFollowUps = actions ? leadHasNoFollowUps : null
  // What they sent since the clinic last wrote, pictures included.
  const images = await recentImages(calendarClient, ordered.slice(lastOutbound + 1))

  // Their answer can only be one of the times it just offered: said so in the
  // prompt, so it books rather than asking "¿te confirmo?" again (5 Nov 2026).
  // A colleague's offer as much as its own: accepted, either is booked.
  const offer = ours && ours.direction === 'outbound' && !ourLast?.automated ? ours.body_preview ?? '' : ''
  const offeredBy = ours?.sent_by_ai === true ? 'you' as const : 'colleague' as const
  const answered = ordered.slice(lastOutbound + 1).filter((m: { direction: string }) => m.direction === 'inbound').map((m: { body_preview: string | null }) => m.body_preview ?? '')
  // Not one they tapped and then took back (takenBackTap).
  const chosen = offer && !takenBackTap(answered) ? chosenOfferedTime(offer, (us ? plainUsAnswer(answered) : answered).join(' ')) : null
  // Last in the prompt, after everything the clinics share: a US clinic's
  // language and clock, and what a text message can hold.
  const withPlace = <P extends { conversation: string }>(prompt: P): P => {
    const extra = [us ? usClinicSection() : '', replyChannel === 'sms' ? smsSection() : ''].filter(Boolean)
    return extra.length ? { ...prompt, conversation: [prompt.conversation, ...extra].join('\n\n') } : prompt
  }
  const withPolicy = <P extends { conversation: string }>(prompt: P): P => (policy ? { ...prompt, conversation: `${prompt.conversation}\n\n${policy.note}` } : prompt)
  const withChosenTime = <P extends { conversation: string }>(prompt: P): P => (chosen ? { ...prompt, conversation: `${prompt.conversation}\n\n${chosenTimeNote(chosen, Boolean(book), ours ? { sentOn: clinicDateOf(new Date(ours.created_at), calendar.timeZone), today: clinicDateOf(new Date(), calendar.timeZone) } : undefined, offeredBy)}` } : prompt)

  // The clinic's monthly ceiling, if it set one: checked before the model is
  // asked, because the model call is what the ceiling is there to stop.
  if (await overMonthlyLimit(supabase, accountId, config.monthlyReplyLimit)) return { status: 'limit_reached' }
  // And the trial's, for a trial that has bought nothing.
  // With the service client (calendarClient on the button path): a count that
  // RLS hid would fail open.
  if (await overTrialAllowance(calendarClient, accountId)) return { status: 'trial_limit_reached' }

  // One of the times it offered, accepted: booked here, from the offer as it
  // was kept, and confirmed in words written from the booking -- no model is
  // asked (acceptOfferedTime). Someone not yet a patient only when the record
  // already has what a booking needs; otherwise the model asks for it.
  const known = { name: leadNameIsTheirs(lead.channel) && Boolean(lead.full_name?.trim()), email: Boolean(lead.email?.trim()), phone: Boolean(lead.phone) }
  // Not with a policy: what they wrote beside it needs the reply to say more.
  const accepted = actions && !policy
    ? await acceptOfferedTime({
        service: calendarClient,
        accountId,
        conversationKey: `lead:${leadId}`,
        actions,
        ours: ours ? { createdAt: ours.created_at, sentByAi: ours.sent_by_ai === true, automated: Boolean(ourLast?.automated) } : null,
        inbound: sinceTheirs(),
        language: theirs ?? 'es',
        newPersonReady: Boolean(lead.patient_id) || (known.name && known.email && known.phone),
        teamNames: team,
      })
    : null
  // Theirs to a person already, and not booked in code -- a detail missing,
  // the time gone: nothing is asked of them here, since their answer would
  // reach nobody. The colleague is told which time they accepted
  // (handOverAcceptedUnbooked).
  if (handedOverAlready && accepted?.kind !== 'reply' && accepted?.kind !== 'booked') return leaveAlone()
  // Booked in code, with a confirmation that is the model's to word: told so
  // instead of which time they chose.
  // A time they chose earlier and is still held, on every later turn (heldChoiceNote).
  const stillHeld = accepted ? '' : await heldChoiceNote(calendarClient, accountId, `lead:${leadId}`, calendar.timeZone)
  const withHeld = <P extends { conversation: string }>(prompt: P): P => (stillHeld ? { ...prompt, conversation: `${prompt.conversation}\n\n${stillHeld}` } : prompt)
  const withAccepted = <P extends { conversation: string }>(prompt: P): P => (accepted?.kind === 'booked' ? { ...prompt, conversation: `${prompt.conversation}\n\n${alreadyBookedNote(accepted.note)}` } : accepted?.kind === 'held' ? { ...prompt, conversation: `${prompt.conversation}\n\n${accepted.note}` } : withHeld(withChosenTime(prompt)))

  // What this clinic asks someone new before any price or time.
  const first = questionsFirst(config, audience, dated, leadOrigin)
  const run = accepted?.kind === 'reply' ? accepted.run : await runReceptionistModel(await createAnthropicClient(apiKey, { feature: 'receptionist_lead', accountId }), {
    model: receptionistModelName(),
    fallbackModel: receptionistFallbackModel(),
    alreadyBooked: accepted?.kind === 'booked' ? { input: accepted.input, details: accepted.details } : null,
    heldTime: accepted?.kind === 'held' ? accepted.slot : null,
    maxTokens: MAX_TOKENS,
    usClock: us,
    ...(us && theirs ? { language: theirs } : {}),
    system: withPlace(withPolicy(withAccepted(buildSystemPrompt(config, { testMode: false, offeredTypes: types, adOnlyTypes: adOnly, regularFirstVisit: regular, audience, calendar, leadOrigin, leadForm, searchTool: Boolean(findFreeTimes), bookedVisits: booked.visits, changesWithoutComing, changeLimits, draft: { personName: lead.full_name ?? null }, knownDetails: { name: leadNameIsTheirs(lead.channel) && Boolean(lead.full_name?.trim()), email: Boolean(lead.email?.trim()), phone: !(NUMBERLESS_CHANNELS.includes(lead.channel) && !lead.phone) }, sendsItself: sends, canBook: Boolean(book), canWaitlist: Boolean(waitlist), minors, bringsSomeone: { ...bringsSomeone, canGive: Boolean(give) }, referral, laterPrices: { ...laterPrices, bonosAsked: asksAboutBonos(allTheirWords) }, usualPartOfDay: usualPart, clinicDetails, team, separate, questionsFirst: first })))),
    // With the day each message was sent (withDayMarks): "mañana jueves" in
    // yesterday's offer is today, not a week from now.
    messages: withImages(withDayMarks(dated, calendar.timeZone).map(({ role, content }: { role: 'user' | 'assistant'; content: string }) => ({ role, content })), images),
    findFreeTimes,
    freeTimes: promptFreeTimes(calendar, config.bookingWindowDays),
    handOver: sends,
    policy,
    // Someone new hurt in an old accident is booked, not handed over (oldInjuryHandOverRefusal).
    refuseHandOver: audience !== 'existing' && book ? (reason: string) => oldInjuryHandOverRefusal(reason, [...allTheirWords, ...leadForm.map((a) => a.answer)]) : null,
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
    questionsFirst: Boolean(first?.ask.length),
    internalNotes: internalNotes(config),
    teamNames: team,
    logLabel: `lead ${leadId}`,
    teamBackOn: calendar.teamBackOn ?? null,
    style: { typeNames: bookable.map((type) => type.name), knowledge: JSON.stringify(config.knowledge ?? []), personaName: config.personaName },
  })
  const { refused, handedOver, toolUses } = run
  // A "correction" of a reply from another day is not one (withoutStaleCorrection).
  let draft = run.text ? withoutStaleCorrection(run.text, ordered.filter((m: { direction: string; sent_by_ai?: boolean | null }) => m.direction === 'outbound' && m.sent_by_ai === true).map((m: { created_at: string }) => m.created_at), new Date(), calendar.timeZone) : run.text
  if (draft !== run.text) run.checks.push('stale_correction_dropped')
  // They booked on the web while this was being written: a lead was offered
  // two times, later than her own, a minute after booking (15 Dec 2026).
  const bookedMeanwhile = !refused && draft && run.choices === 'times' && newestInboundAt ? await onlineBookingMeanwhile(calendarClient, accountId, { patientId: lead.patient_id ?? null, phone: lead.phone ?? null }, newestInboundAt, calendar.timeZone, theirs ?? 'es') : null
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
  if (!refused && draft && !run.inCode) await recordReceptionistReply(supabase, accountId, `lead:${leadId}`, sends && opts.send ? 'sent' : 'draft')

  // A refusal is the model declining to write this, which is a real answer
  // and not an error -- reported as such rather than dressed up as a failed
  // request or, worse, saved as a reply.
  if (sends && opts.send) {
    const target = { kind: 'lead' as const, leadId, channel: replyChannel }
    const name = lead.full_name ?? 'Lead'
    // Nothing to send: the lead still has a question nobody answers, so it
    // goes to a person now rather than waiting for the next tick to fail too.
    if (refused || !draft) {
      await record('refused', run, { handedOver: true })
      await handToPerson(supabase, accountId, leadId)
      // And they are told so, unless a person is already writing to them:
      // handed over in silence, a lead who proposed a time at 19:49 heard
      // nothing until 9:27 the next morning (11 Nov 2026).
      const told = await tellHandedOver(opts.send.event, supabase, accountId, target, { patientId: lead.patient_id ?? null, leadId }, readAt, calendar.timeZone, calendar.teamBackOn ?? null, theirs)
      await announceHandover(supabase, accountId, target, name, told ? REFUSED_REASON : 'La recepcionista no ha podido responder a su último mensaje.')
      return { status: 'refused' }
    }
    // Recorded BEFORE it is sent: answered up to here, with the words kept as
    // a draft. Cut off after the send but before the record, the next tick
    // used to answer the same message again; now the worst a cut-off can do
    // is leave this draft for a person to send -- never a second reply.
    const { error: recordError } = await supabase.from('leads').update({ ai_draft_body: shown(draft), ai_draft_created_at: new Date().toISOString(), ...(newestInboundAt ? { ai_drafted_through_at: newestInboundAt } : {}) }).eq('id', leadId).eq('account_id', accountId)
    // Not recorded, not sent: a reply it could not mark would be sent again.
    if (recordError) throw new Error(`could not record the reply before sending: ${recordError.message}`)
    // Read again now: written from a diary or a conversation that has moved
    // on, it stays the draft recorded above rather than going out.
    const holdsBack = await heldBackBeforeSending(calendarClient, accountId, { patientId: lead.patient_id ?? null, leadId }, readAt, draft, calendar.timeZone, replyActed(toolUses) ? null : newestInboundAt)
    const heldBack = holdsBack === 'diary' && bookedMeanwhile ? null : holdsBack
    // They wrote again meanwhile: answered whole on the next tick, which sees
    // a message newer than ai_drafted_through_at and no draft in the way.
    if (heldBack === 'newer_message') {
      await record('superseded', run)
      await supabase.from('leads').update({ ai_draft_body: null }).eq('id', leadId).eq('account_id', accountId)
      return { status: 'nothing_to_answer' }
    }
    if (heldBack === 'past_time') {
      await record('held_past_time', run, { handedOver: true })
      await handToPerson(supabase, accountId, leadId)
      await announceHandover(supabase, accountId, target, name, PAST_TIME_REASON)
    }
    // A person is on it ('person', 'diary'): a draft for them, picked up again
    // once the hold ends if nobody has answered by then (resumeHeldReplies).
    if (heldBack === 'person' || heldBack === 'diary') {
      await record(heldBack === 'person' ? 'held_person' : 'held_diary', run, { heldUntil: new Date(Date.now() + PERSON_ACTIVE_MINUTES * 60_000) })
    }
    if (heldBack) return { status: 'drafted', draft: shown(draft) }
    try {
      await sendAsReceptionist(opts.send.event, supabase, accountId, target, draft, replyChoices(run, null, draft))
    } catch (err) {
      // Refused by WhatsApp (the window closed, a bad number): it stays a
      // draft, so a person still sees what it would have said.
      console.error(`[receptionist] could not send to lead ${leadId}:`, (err as Error)?.message ?? err)
      await record('send_failed', run, { handedOver: true })
      // And a person is told, rather than finding the draft by chance.
      await handToPerson(supabase, accountId, leadId)
      await announceHandover(supabase, accountId, target, name, sendFailedReason(err))
      return { status: 'drafted', draft: shown(draft) }
    }
    // Sent: no draft waiting any more.
    await record('sent', run)
    // The times it offered, kept as data: one accepted is booked from here.
    if (run.choices === 'times') await keepOffer(calendarClient, accountId, `lead:${leadId}`, run.offer)
    // Times offered and nothing booked: asked about once, the next morning,
    // if they have not answered by then.
    await scheduleNudgeAfterOffer(calendarClient, accountId, `lead:${leadId}`, replyChannel, { text: draft, offeredTimes: run.choices === 'times', changedDiary: replyActed(toolUses) }, calendar.timeZone)
    await supabase.from('leads').update({ ai_draft_body: null }).eq('id', leadId).eq('account_id', accountId)
    // It answers leads on 'none' too (the ones in the Inbox before it was
    // switched on), but only 'handling' wears the "AI handling" chip -- so
    // half the conversations it was answering looked like nobody's. Once it
    // has written to them, they are its.
    await supabase.from('leads').update({ ai_state: 'handling' }).eq('id', leadId).eq('account_id', accountId).eq('ai_state', 'none')
    if (handedOver) {
      await handToPerson(supabase, accountId, leadId)
      await announceHandover(supabase, accountId, target, name, handedOver)
    }
    return { status: 'sent', text: draft, handedOver: Boolean(handedOver) }
  }

  if (refused || !draft) {
    await record('refused', run)
    return { status: 'refused' }
  }

  await supabase
    .from('leads')
    .update({
      ai_draft_body: shown(draft),
      ai_draft_created_at: new Date().toISOString(),
      // Marked even when a person asked for this draft: they have an answer
      // to this message now, and the tick should not write a second one.
      ...(newestInboundAt ? { ai_drafted_through_at: newestInboundAt } : {}),
    })
    .eq('id', leadId)
    .eq('account_id', accountId)

  // Held back although it may send on its own: a person is in the
  // conversation (picked up again once the hold ends), or the day's limit.
  if (hold === 'person') await record('held_person', run, { heldUntil: personActiveUntil(asTurns) })
  else if (hold === 'limit') await record('held_limit', run)
  else await record('drafted', run)
  return { status: 'drafted', draft: shown(draft) }
}

/**
 * Whether the lead's patient has had a visit. A lead is linked to a patient
 * once converted, which is usually when they book their first visit -- so
 * "linked" alone is not "been before"; a completed visit is.
 */
async function hasBeenBefore(supabase: any, accountId: string, patientId: string | null): Promise<boolean> {
  if (!patientId) return false
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('patient_id', patientId)
    .eq('status', 'completed')
    .is('deleted_at', null)
  return (count ?? 0) > 0
}

/**
 * The lead is a person's now: 'needs_human', which the tick never answers.
 * Only from the states the receptionist answers in, so somebody who took it
 * over meanwhile keeps it.
 */
async function handToPerson(supabase: any, accountId: string, leadId: string) {
  await supabase.from('leads').update({ ai_state: 'needs_human' }).eq('id', leadId).eq('account_id', accountId).in('ai_state', ['handling', 'none'])
}
