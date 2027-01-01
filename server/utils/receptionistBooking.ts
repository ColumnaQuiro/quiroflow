import { ON_DUTY_OFFER_NOTE } from '~/utils/receptionistSlots'
import type Anthropic from '@anthropic-ai/sdk'
import type { H3Event } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { randomUUID } from 'node:crypto'
import { findChiropractor, loadReceptionistCalendar, type BookedAppointment, type FamilyAdult, type OfferedType, type ReceptionistConfig, type TutorChild } from '~/server/utils/receptionist'
import { claimConvertedLead, createPatientFromLead, findLikelyExistingPatients } from '~/server/utils/leadConversion'
import { resolveWindow, saveAppointmentIfFree } from '~/server/utils/publicApiAppointments'
import { automationEvent } from '~/server/utils/automationEngine'
import { fireBookedWithoutStaff } from '~/server/utils/automationTriggers'
import { afterUnattendedCancellation } from '~/server/utils/unattendedCancellation'
import { pushAppointmentEvent } from '~/server/utils/staffPush'
import { claimAutomaticConfirmation, sendAppointmentConfirmation } from '~/server/utils/appointmentNotifications'
import { receptionistServiceClient } from '~/server/utils/receptionistAudit'
import { applyPatientLeft } from '~/server/utils/recallReplies'
import { earlierVisitEnrolled, stopEarlierVisitOffers } from '~/server/utils/earlierVisitOffers'
import { clinicDateOf, clinicStamp, startOfLocalDate, wallClockToUtc } from '~/utils/clinicClock'
import { CANCELLATION_REASONS, isCancellationReason, type CancellationReason } from '~/utils/cancellationReason'
import { asksWhyCancelledStage, deferFirstVisit, findLastCancelledVisit, isFirstVisitStage, recordCancellationReason } from '~/server/utils/cancellationReasons'
import { leadPhoneAsContactNumber, phoneMatches, toE164Loose, whatsappDigits } from '~/utils/phone'
import { inverseRelation, type FamilyRelation } from '~/utils/familyRelations'
import { MAX_SLOTS_TO_TAP, SLOT_HOLD_MINUTES, agreedDayOutsideWindow, agreedDueAt, cleanSlots, changeNoticeNote, changeNoticeStaffNote, isNoticeWorthStating, noticeHours, priorChangeNotices, LATE_NOTICE_WINDOW_DAYS, type LateChangeRow, type OfferedSlot } from '~/utils/receptionistConversion'
import { BROUGHT_RELATIONS, MINOR_AGE, changeLimits, type ChangeLimits, repeatChangeRefusal, countWithChangeToday, repeatChangeAfterCancelNote, repeatChangeOfferRefusal, accentBlindPrefix, findTypeByExactName, findTypeByName, matchChild, matchReferrer, movesWithAnyone, newPatientDetails, pastVisitMoveRefusal, typePrice, visitHasStarted } from '~/utils/receptionistTypes'
import { offeredTypeAt } from '~/utils/receptionistFollowThrough'
import { offeredAtClinic } from '~/utils/typeClinics'
import { atAnotherTeamsClinic, clinicForCall, configAtClinic, typeForItsClinic, visitElsewhereRefusal } from '~/server/utils/receptionistClinics'
import { waitlistTimeFromReceptionist } from '~/utils/waitlistOffer'
import { relativeVisitMentioned, relativeVisitRefusal } from '~/utils/receptionistRelativeVisit'
import { depositBookedLine, depositConsentRefusal, depositLinkText, depositNeedsConsent, depositOfferLine } from '~/utils/depositRelease'
import { markLinkSent, requestDeposit } from '~/server/utils/depositRelease'
import { takenBackRefusal, tookBack, type BookedDetails, type StoredOffer, type StoredOfferSlot } from '~/utils/receptionistOffers'
import { ILL_OR_EMERGENCY_NOTE, askedPairs, askedTimes, daysNamed, endsBeforeWork, illOrEmergency, keepsOtherVisit, pairLabel, startsWorkAt } from '~/utils/receptionistAskedTimes'
import { asksPartOfDay, bookedWeekDroppedNote, bookedWeekRefusal, partOfDayOf, partOfDayRefusal, visitInWeekOf, visitToKeep, visitsInOtherWeeks, weekStartOf } from '~/utils/receptionistHabits'
import { LATE_OFFER_DAYS, earlierTimesSkipped, firstDayOf, lateOfferRefusal, saysWhen } from '~/utils/receptionistLateOffer'
import type { PartOfDay } from '~/utils/receptionistFullClaims'
import { fitsAsked, saysTheyMissedIt, weekdaysAsked } from '~/utils/receptionistReplyChecks'

// The AI receptionist booking a visit, or moving one, on its own -- only when
// it is answering on its own (utils/receptionistAutoReply.ts): a draft a
// person reads must not have written to the calendar before they read it.
//
// It books what it could have offered and nothing else:
// - a type it may offer this person (typesForAudience), or for a move, the
//   visit's own type;
// - a start that is free right now in the same slot computation the prompt's
//   list and find_free_times use, narrowed the same way (a returning
//   patient's own practitioner);
// - written through save_appointment_if_free, the check and the write in one
//   transaction under the practitioner's lock -- the booking page's and the
//   API's path, so a time taken a second ago is refused, not double-booked;
// - followed by what an API booking gets (the patient's confirmation) and a
//   push to the practitioner saying the receptionist booked it.
// A lead is made a patient first, exactly as the Convert button does it
// (leadConversion.ts) -- unless they may already be one, which is a person's
// call, never a guess.
//
// Everything it writes goes through receptionistServiceClient, so the audit
// trail records each change -- the visit, its time, the patient record -- as
// "Recepcionista IA" with what changed; and each booking or move leaves a
// note in the conversation saying what it did (`onBooked`). If it gets one
// wrong, both say exactly what to put right.
//
// One booking or move per reply. A second call in the same reply is refused:
// a model that books twice for one "yes" is a model to stop.
//
// Cancelling a visit (cancel_appointment) is its own on the same terms. It
// used to be a person's, by escalation rule: the patient was told "mi
// compañera se encarga" and the visit stayed booked until somebody at the
// desk got to it -- or, when the receptionist merely took note of "voy el
// jueves y la otra ya la coordinamos", stayed booked for good: a slot lost
// and a reminder they had not asked for. It cancels the way the reminder's
// own "Cancelar" button does (server/api/whatsapp/webhook.post.ts): the row
// kept as cancelled, no fee -- a fee is a person's call, made from
// components/calendar/CancelStep.vue.

type Supa = SupabaseClient<Database>

export const BOOK_APPOINTMENT: Anthropic.Tool = {
  name: 'book_appointment',
  description:
    'Books a visit in the clinic calendar, or moves one they already have, at a time you offered from the Booking list or find_free_times. Call it only when there is no doubt which exact day and time they want: they named both, or their answer can only be one of the times you just offered (offered one time on Wednesday, "miércoles" is that time). If it could be more than one time, ask them to confirm first. Only after it confirms may you tell them it is booked; it tells you who it is with.',
  input_schema: {
    type: 'object',
    properties: {
      appointment_type: { type: 'string', description: 'The type, by its exact name from "What you can offer". Leave out to move a visit: it keeps its type.' },
      date: { type: 'string', description: 'The day, as YYYY-MM-DD.' },
      time: { type: 'string', description: "The start time on the clinic's clock, as HH:MM, exactly as listed." },
      move_visit_on: { type: 'string', description: 'To move a visit they already have instead of booking a new one: that visit\'s current day and time, as "YYYY-MM-DD HH:MM".' },
      full_name: { type: 'string', description: 'For someone not yet a patient: their first name and surname(s) exactly as they wrote them in the conversation. Leave out if they have not given it.' },
      email: { type: 'string', description: 'For someone not yet a patient: the email address they wrote in the conversation. Leave out if they have not given one.' },
      phone: { type: 'string', description: 'For someone not yet a patient who wrote from the website chat or Messenger: the mobile number they gave you. Leave out otherwise.' },
      child_name: { type: 'string', description: 'When the visit is for their child, not for them: the child\'s first name and surname(s) exactly as given. The visit is then booked in the child\'s name, with the person writing as tutor.' },
      child_age: { type: 'number', description: 'With child_name: the child\'s age in years, as they said it.' },
      family_member_name: { type: 'string', description: 'When the visit is for an adult in their family listed under "Appointments for an adult in their family", not for them: that person\'s first name (and surname, if given). The visit is then booked in that person\'s name.' },
      other_person_name: { type: 'string', description: 'When the visit is for someone new they bring (see "Someone new they bring"), not for them: that person\'s first name and surname(s) exactly as given. The visit is then booked in that person\'s own name, referred by the person writing.' },
      other_person_phone: { type: 'string', description: 'With other_person_name: that person\'s own mobile number, as given.' },
      other_person_relation: { type: 'string', enum: [...BROUGHT_RELATIONS], description: 'With other_person_name, if they said it: what that person is to them.' },
      referred_by: { type: 'string', description: 'When booking someone new as referred by a patient (see "Referred by a patient"): the first name and surname of the patient who referred them, exactly as they gave it.' },
      note_for_chiropractor: { type: 'string', description: 'For someone coming for the first time who told you what hurts or why they are coming: that, in a few words in Spanish, for the chiropractor -- it goes on the visit ("lumbalgia fuerte desde ayer, va a peor"). Leave out when they said nothing about it.' },
      any_chiropractor: { type: 'boolean', description: 'true when the time is one find_free_times gave with any_chiropractor: a new visit for the person writing with whoever of the team is free, because they are in a hurry and their own chiropractor has nothing. Never to move a visit.' },
      chiropractor: { type: 'string', description: 'When they asked for one chiropractor by name, or you offered the time as with one by name: that name. The visit is then booked only with that chiropractor; when the time is not free with them it is not booked with anyone else. Leave out otherwise.' },
      clinic: { type: 'string', description: 'Only when the clinic has several locations: the name of the one the time was offered at, as the Booking list writes it. Leave out to move a visit: it stays at its clinic.' },
    },
    required: ['date', 'time'],
    additionalProperties: false,
  },
}

export const GIVE_VISIT_TO: Anthropic.Tool = {
  name: 'give_visit_to',
  description:
    'Puts a first visit they booked for themselves in the name of someone new they bring, when they say it was really for that person ("la cita es para mi pareja"). Same day, time and practitioner: that person becomes a new patient referred by them, and gets the confirmation on their own phone. Only after it confirms may you tell them it is changed.',
  input_schema: {
    type: 'object',
    properties: {
      visit_on: { type: 'string', description: 'That visit\'s current day and time, as "YYYY-MM-DD HH:MM".' },
      person_name: { type: 'string', description: 'The other person\'s first name and surname(s), exactly as given.' },
      person_phone: { type: 'string', description: 'The other person\'s own mobile number, as given.' },
      person_relation: { type: 'string', enum: [...BROUGHT_RELATIONS], description: 'If they said it: what that person is to them.' },
    },
    required: ['visit_on', 'person_name', 'person_phone'],
    additionalProperties: false,
  },
}

export const ADD_TO_WAITLIST: Anthropic.Tool = {
  name: 'add_to_waitlist',
  description:
    "Puts them on the clinic's waiting list, so a colleague can offer them a time that frees up. Call it only when no free time suits them and they have said when they could come, and they agree to be on the list. Afterwards tell them the clinic will let them know if a time that suits them frees up -- never promise one.",
  input_schema: {
    type: 'object',
    properties: {
      appointment_type: { type: 'string', description: 'The type they want, by its exact name from "What you can offer". Leave out if there is only one.' },
      preference: { type: 'string', description: 'When they can come, in a few words in the clinic\'s language, for your colleagues: "solo viernes por la tarde", "lunes o martes a partir de las 18:00".' },
      time_from: {
        type: 'string',
        description:
          'Only when they gave hours: the earliest time a visit may start, "HH:MM" on a 24-hour clock. "A partir de las 11" -> "11:00" (leave time_to out). "De 11 a 1" -> "11:00" with time_to "13:00". "Solo a las 11" -> "11:00" with time_to "11:00" too. Leave out for a day or a part of the day without hours ("por las mañanas").',
      },
      time_to: {
        type: 'string',
        description:
          'Only when they gave hours: the time the visit must be over by, "HH:MM" on a 24-hour clock. "Antes de la 1" or "hasta las 13" -> "13:00" (leave time_from out). The same as time_from when they can come only at that exact time.',
      },
      full_name: { type: 'string', description: 'For someone not yet a patient: their first name and surname(s) exactly as they wrote them. Leave out if they have not given it.' },
      email: { type: 'string', description: 'For someone not yet a patient: the email address they wrote. Leave out if they have not given one.' },
      phone: { type: 'string', description: 'For someone not yet a patient who wrote from the website chat or Messenger: the mobile number they gave you. Leave out otherwise.' },
    },
    required: ['preference'],
    additionalProperties: false,
  },
}

export const CANCEL_APPOINTMENT: Anthropic.Tool = {
  name: 'cancel_appointment',
  description:
    'Cancels a visit they already have, from the list under "Moving a visit they already have". Call it only when there is no doubt which visit, and that they want it cancelled rather than moved: they asked to cancel it, or said they will not come to it and do not want another time now. If they want it on another day or time -- a date they name, "next week", "whenever you have a gap" -- do NOT cancel it: offer free times, and once they choose one move it with book_appointment and move_visit_on. While they are choosing, the visit stays booked; cancelled first, they are left with nothing when the new time cannot be booked. But once someone who asked to change a visit says they will not choose a new time now ("todavía no lo tengo claro", "ya os escribo", "hasta enero"), cancel it, reason another_time: they are not coming to it, and the time goes back to the diary. If they have several visits and did not say which, ask first. It cancels one visit: to cancel several, call it once for each, and tell them cancelled only the ones it confirmed. Only after it confirms may you tell them it is cancelled. Stopping or pausing their treatment, or cancelling a package, is not this: hand those over to a colleague.',
  input_schema: {
    type: 'object',
    properties: {
      visit_on: { type: 'string', description: 'That visit\'s current day and time, as "YYYY-MM-DD HH:MM".' },
      reason: {
        type: 'string',
        enum: [...CANCELLATION_REASONS],
        description: 'Why, only when they said so: another_time (wants another day or time later), later (will book again later on), feeling_better, unforeseen (they NAMED what came up: work, illness, another appointment, a trip), price, other. "No puedo ir", "no podré asistir" or "cancélala" alone give no reason: leave it out.',
      },
    },
    required: ['visit_on'],
    additionalProperties: false,
  },
}

export const ASK_WHY_CANCELLED: Anthropic.Tool = {
  name: 'ask_why_cancelled',
  description:
    'Sends your reply with a list of reasons to tap ("Prefiero otro día u hora", "Reservaré más adelante", "Ya me encuentro mejor", "Un imprevisto", "Por el precio", "Otro motivo"). Call it right after cancelling their FIRST visit, or their REPORT visit (the one after it, where the plan is explained), when they did not say why. Then write the reply: that it is cancelled, with the day and time, and one short friendly question asking why -- do not write the reasons out, they go with it. Never for any other visit, and never when they already said why.',
  input_schema: { type: 'object', properties: {}, additionalProperties: false },
}

export const RECORD_CANCELLATION_REASON: Anthropic.Tool = {
  name: 'record_cancellation_reason',
  description:
    'Records why they cancelled the visit they cancelled most recently, when they tell you after it was cancelled (often by tapping one of the reasons you sent). Then answer as the reason asks: another_time -- offer free times for a new visit; later -- tell them the clinic will write to them in a few weeks to find a time, and do not offer times now; feeling_better -- be glad for them, and say they can write whenever they need; unforeseen, price, other -- thank them, briefly.',
  input_schema: {
    type: 'object',
    properties: {
      reason: { type: 'string', enum: [...CANCELLATION_REASONS], description: 'What they said, as one of the reasons.' },
    },
    required: ['reason'],
    additionalProperties: false,
  },
}

export const OFFER_TIMES: Anthropic.Tool = {
  name: 'offer_times',
  description:
    `Puts the times you are offering under your reply as buttons to tap, with "another day" after them, so they choose with one tap instead of typing. Call it every time you offer specific free times for a visit -- a new one, one being moved, or after cancelling one -- with exactly the times you name in the reply, taken from the Booking list or find_free_times. Still write the times in words in the reply and ask which they prefer. Not when you only state the time of a visit they already have, and not in the reply that books or moves one.`,
  input_schema: {
    type: 'object',
    properties: {
      times: {
        type: 'array',
        description: 'The times you offer in this reply, in the order you name them.',
        items: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'The day, as YYYY-MM-DD.' },
            time: { type: 'string', description: "The start time on the clinic's clock, as HH:MM, exactly as listed." },
            clinic: { type: 'string', description: 'Only when the clinic has several locations: the name of the one this time is at, as the Booking list writes it.' },
          },
          required: ['date', 'time'],
          additionalProperties: false,
        },
      },
      appointment_type: { type: 'string', description: 'The type the times are for, by its exact name. Leave out when moving or replacing a visit they have: it keeps its type.' },
      move_visit_on: { type: 'string', description: 'When the times are to move a visit they already have: that visit\'s current day and time, as "YYYY-MM-DD HH:MM". Leave out for a new visit.' },
      for_name: { type: 'string', description: 'When the times are for their child or for someone else rather than for the person writing: that person\'s name. Leave out otherwise.' },
    },
    required: ['times'],
    additionalProperties: false,
  },
}

export const WRITE_BACK_ON: Anthropic.Tool = {
  name: 'write_back_on',
  description:
    'Has the clinic write to them first on a day you have agreed, to find their visit. Call it only when they ask you to write to them, or give the day they are back or free without saying they will write themselves ("vuelvo el 2 de diciembre" -> the 2nd, "escríbeme el lunes"). Never when they say they will write ("ya te aviso", "mañana te digo", "te confirmo el lunes"): then say that is fine, and do not propose writing. After it confirms, tell them in one sentence that you will write to them that day. Never promise to write without it.',
  input_schema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'The day to write to them, as YYYY-MM-DD: after today, and a day the clinic sees patients when you can.' },
      part_of_day: { type: 'string', enum: ['morning', 'afternoon'], description: 'afternoon when they said they will only know later that day ("hasta mañana por la tarde no lo sé", "te digo por la tarde"); morning otherwise.' },
    },
    required: ['date'],
    additionalProperties: false,
  },
}

export const STOP_FOLLOW_UPS: Anthropic.Tool = {
  name: 'stop_follow_ups',
  description:
    'Takes this patient off the clinic\'s follow-up and recall messages, for good. Call it only when they say they have moved away, that they now see another chiropractor or go to another clinic, or that they will not be coming back to the clinic at all. Never for "más adelante", a holiday, a trip, a busy few weeks or "not now": those are a later, not a goodbye. After it confirms, say goodbye in one short sentence, without offering times. It does not cancel any visit they still have.',
  input_schema: {
    type: 'object',
    properties: {
      what_they_said: { type: 'string', description: 'Their words that say they are leaving, quoted briefly.' },
    },
    required: ['what_they_said'],
    additionalProperties: false,
  },
}

export const STOP_EARLIER_TIME_OFFERS: Anthropic.Tool = {
  name: 'stop_earlier_time_offers',
  description:
    'Stops the clinic writing to them when an earlier time frees up for their first visit. Call it only when they say they do not want that ("no hace falta", "me va bien la que tengo", "no me escribáis para adelantarla"). It does not change or cancel their visit.',
  input_schema: {
    type: 'object',
    properties: {
      what_they_said: { type: 'string', description: 'Their words, quoted briefly.' },
    },
    required: ['what_they_said'],
    additionalProperties: false,
  },
}

/** stop_earlier_time_offers: the person writing, and the children they book for. */
export function stopEarlierTimeOffersTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  return async () => {
    let patientIds: string[] = []
    if (ctx.person.kind === 'patient') patientIds = [ctx.person.patientId]
    else if (ctx.person.patientId) patientIds = [ctx.person.patientId]
    else {
      // A lead booked in this conversation is a patient now; the lead row says which.
      const { data: lead } = await ctx.service.from('leads').select('patient_id').eq('id', ctx.person.leadId).maybeSingle()
      if ((lead as { patient_id: string | null } | null)?.patient_id) patientIds = [(lead as { patient_id: string }).patient_id]
    }
    patientIds = [...patientIds, ...(ctx.minors?.children ?? []).map((c) => c.id)]
    const stopped = await stopEarlierVisitOffers(ctx.service, ctx.accountId, patientIds)
    return stopped
      ? { content: 'Done: the clinic will not write to them about an earlier time. Their visit stays as it is. Tell them so in one short sentence.', isError: false }
      : { content: 'There was nothing to stop: no earlier time will be offered to them anyway. Tell them their visit stays as it is.', isError: false }
  }
}

/** stop_follow_ups for one patient in one reply (applyPatientLeft). */
export function stopFollowUpsTool(ctx: { event: H3Event; accountId: string; patientId: string }): (input: unknown) => Promise<ToolResult> {
  let used = false
  return async (input) => {
    if (used) return { content: 'Already done in this reply.', isError: false }
    const said = String((input as { what_they_said?: unknown })?.what_they_said ?? '').trim()
    used = true
    const done = await applyPatientLeft(receptionistServiceClient(ctx.event), ctx.accountId, ctx.patientId, said)
    if (!done) {
      used = false
      return { content: 'It could not be done. Call hand_over_to_colleague saying they have left, so a colleague takes them off the follow-ups.', isError: true }
    }
    return { content: 'Done: they will get no more follow-up or recall messages. Now say goodbye in one short sentence, without offering times.', isError: false }
  }
}

export interface BookingContext {
  event: H3Event
  /** Reads (the calendar, the lead, the patient). Writes use receptionistServiceClient. */
  service: Supa
  accountId: string
  config: ReceptionistConfig
  timeZone: string
  /** What this person may be offered for a new booking. */
  types: OfferedType[]
  /** Their booked visits, and those visits' types (which a move keeps). */
  booked: { appointments: BookedAppointment[]; types: OfferedType[] }
  /**
   * Times their own visit was changed without them coming
   * (loadRepeatChanges). From changeLimits on, book_appointment refuses a
   * visit of their own, moved or new: it is a person's.
   */
  changesWithoutComing?: number
  /** From how many, for a move and for a new visit. The receptionist's own when not given. */
  changeLimits?: ChangeLimits
  /**
   * One of those changes was today already, so another today is not a new
   * one (changes are counted by day). Kept current within the reply: a
   * cancellation made in it counts at once (countWithChangeToday).
   */
  changedToday?: boolean
  /** A returning patient's own practitioner(s); null for anyone. */
  practitionerIds: string[] | null
  /**
   * The part of the day nearly all their visits are in (usualPartOfDay), or
   * null. offer_times turns down, once a reply, times all in the other part.
   */
  usualPartOfDay?: PartOfDay | null
  /** offer_times has already turned down times for the other part of the day in this reply. */
  partOfDayRefused?: boolean
  person: { kind: 'lead'; leadId: string; patientId: string | null } | { kind: 'patient'; patientId: string }
  /** Told what was booked or moved, in words, to note it in the conversation. */
  onBooked: (summary: string) => Promise<void>
  /** The Inbox's key for this conversation and the channel they write on: what a follow-up or a held time is filed under. */
  conversation?: { key: string; channel: 'whatsapp' | 'app' | 'webchat' | 'messenger' | 'instagram' | 'sms' }
  /** The clinic offers earlier times for first visits (accounts.earlier_first_visit_offers): stop_earlier_time_offers is on. */
  earlierTimeOffers?: boolean
  /**
   * Booking for a child of the person writing (typesForMinor): what a new
   * and a returning child may have, and their children already on file.
   * Absent: book_appointment refuses child_name.
   */
  minors?: { forNewChild: OfferedType[]; forReturningChild: OfferedType[]; children: TutorChild[] }
  /**
   * Booking for an adult linked to the person writing as family
   * (loadFamilyAdults): what a new and a returning one may have, and who
   * they are. Absent: book_appointment refuses family_member_name.
   */
  family?: { forNew: OfferedType[]; forReturning: OfferedType[]; members: FamilyAdult[] }
  /**
   * Booking for someone new the person writing brings, not on file
   * (typesForSomeoneTheyBring), and give_visit_to. Absent: both refused.
   */
  bringsSomeone?: { types: OfferedType[]; referred: boolean }
  /**
   * Their own first visit as someone a patient referred (typesForReferral):
   * for someone new only. Booked only with referred_by naming that patient.
   */
  referral?: { types: OfferedType[] }
  /**
   * The visit cancel_appointment cancelled in this reply, for
   * ask_why_cancelled and record_cancellation_reason to find without asking
   * the database which one it was.
   */
  cancelledInThisReply?: { id: string; firstVisit: boolean; asksWhy?: boolean; keeps?: string | null }
  /**
   * What they wrote since the clinic last wrote, one entry per message: read
   * by book_appointment so their own visit is never moved or booked while
   * their words are about a relative's (utils/receptionistRelativeVisit.ts).
   */
  theirWords?: string[]
  /** offer_times was refused once because they keep another visit that week: a second call is theirs to make. */
  offerAfterKeptRefused?: boolean
  /** offer_times was refused once because they missed a visit and have the next one booked: the second call stands. */
  missedVisitRefused?: boolean
  /** offer_times was refused once for times on other weekdays, or in the other part of the day, than they asked for. */
  weekdaysRefused?: boolean
  /** offer_times was refused once for leaving out a free time they asked for: the second call stands. */
  askedTimeRefused?: boolean
  /** offer_times was refused once for skipping earlier free times nobody had turned down: the second call stands. */
  lateOfferRefused?: boolean
  /** ask_why_cancelled is offered in this reply, so a cancelled first visit's reason is asked with it. */
  asksWhyCancelled?: boolean
  /**
   * The clinic's last message in the conversation: book_appointment reads
   * whether it already told them a deposit is owed (utils/depositRelease.ts)
   * before booking a type that asks for one.
   */
  clinicLastWords?: string | null
  /**
   * The name they gave for themselves when it is not the record's
   * (introducedAsSomeoneElse): nothing is booked or moved in this record for
   * them. "Soy <name> <surname>" from another patient's phone was booked in
   * the phone owner's record (10 Dec 2026).
   */
  writerIsSomeoneElse?: string | null
  /**
   * For someone new: a condition they name that the clinic's own list of what
   * it treats does not include (conditionNotTreated). Their first visit is
   * not booked; it goes to the chiropractor (9 Dec 2026).
   */
  untreatedCondition?: string | null
}

type ToolResult = { content: string; isError: boolean }
/** book_appointment's result: with what it booked, when it did (utils/receptionistOffers.ts). */
type BookingResult = ToolResult & { booked?: BookedDetails }

/** An offer as offer_times resolved it, before it is sent and kept (receptionist_offers). */
export type OfferDraft = Omit<StoredOffer, 'id' | 'createdAt'>

/**
 * What the model looked up before offering, in the same reply: whose times
 * they were (find_free_times' any_chiropractor, chiropractor and for_name),
 * so the offer is checked against the same diary and not told a second time.
 */
export interface OfferHints {
  anyChiropractor?: boolean
  chiropractor?: string | null
  forName?: string | null
}

/** How far ahead a weekday they asked for is looked for. */
const ASKED_WEEKDAYS_AHEAD = 31
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * book_appointment, once per person in one reply: a parent booking two
 * children, or a visit for themselves and one for their partner, is several
 * people, each booked once.
 */
/** book_appointment's answer when the person writing said they are someone else (writerIsSomeoneElse). */
export function someoneElseRefusal(name: string): string {
  return `Not booked: they said they are ${name}, and this phone is on another person's record, so nothing can be booked or moved in this record for them. Ask in one short question whether the visit is for ${name} or for the person this phone belongs to. If it is for ${name}, call hand_over_to_colleague with ${name}'s full name and the day and time they want, and tell them your colleague will book it in their own record; do not say it is booked.`
}

/** book_appointment's answer for a condition the clinic does not list among what it treats (untreatedCondition). */
export function untreatedConditionRefusal(condition: string): string {
  return `Not booked: they asked about ${condition}, which is not on the clinic's own list of what it treats, and the clinic's rule is that the chiropractor answers that first. Do not say whether the clinic treats it, do not describe what they told you as something else, and do not offer times. Call hand_over_to_colleague saying they ask whether ${condition} can be treated, and tell them the chiropractor will write to them.`
}

/** Whether the next change of their own visit -- a move, or a new visit -- is a person's (changeLimits). */
function pastChangeLimit(ctx: BookingContext, what: keyof ChangeLimits): boolean {
  return (ctx.changesWithoutComing ?? 0) >= (ctx.changeLimits ?? changeLimits(null))[what]
}

export function bookingTool(ctx: BookingContext): (input: unknown) => Promise<BookingResult> {
  const used = new Set<string>()
  return async (input) => {
    const value = (input ?? {}) as { appointment_type?: unknown; date?: unknown; time?: unknown; move_visit_on?: unknown; full_name?: unknown; email?: unknown; phone?: unknown; child_name?: unknown; child_age?: unknown; family_member_name?: unknown; other_person_name?: unknown; other_person_phone?: unknown; other_person_relation?: unknown; referred_by?: unknown; any_chiropractor?: unknown; chiropractor?: unknown; note_for_chiropractor?: unknown; clinic?: unknown }
    const date = typeof value.date === 'string' ? value.date.trim() : ''
    // A time listed as "10:00*" (next to a visit, receptionistSlots.ts) is 10:00.
    const time = typeof value.time === 'string' ? value.time.trim().replace(/\*+$/, '') : ''
    if (!DAY.test(date) || !HH_MM.test(time)) return { content: 'date must be YYYY-MM-DD and time HH:MM, exactly as listed.', isError: true }

    const start = new Date(wallClockToUtc(date, time, ctx.timeZone))
    if (Number.isNaN(start.getTime()) || start.getTime() <= Date.now()) return { content: 'That time has already passed. Offer another.', isError: true }

    // Tapped, and taken back in the message after it ("Otro día").
    const back = tookBack({ date, time }, ctx.theirWords ?? [])
    if (back) return { content: takenBackRefusal(back), isError: true }

    // For their child rather than for them: a minor, booked in the child's
    // own name with the person writing as tutor (typesForMinor). The child
    // is found among those already on file with them, or made one.
    const childName = typeof value.child_name === 'string' ? value.child_name.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    let child: { existing: TutorChild | null; name: string } | null = null
    if (childName) {
      if (!ctx.minors) return { content: 'You cannot book for their child here. Call hand_over_to_colleague saying who it is for and the day and time they accepted.', isError: true }
      if (typeof value.move_visit_on === 'string' && value.move_visit_on.trim()) return { content: "Moving a child's visit is your colleague's. Call hand_over_to_colleague saying which visit and the new time they want.", isError: true }
      const age = typeof value.child_age === 'number' ? value.child_age : Number(value.child_age)
      if (!Number.isFinite(age) || age < 0) return { content: "Ask the child's age first, then book with child_age.", isError: true }
      if (age >= MINOR_AGE) return { content: `At ${age} they are an adult, not a child. If they are listed as family, book with family_member_name instead; otherwise call hand_over_to_colleague with their full name and the day and time accepted. Do not tell them that person has to write to the clinic.`, isError: true }
      const existing = matchChild(ctx.minors.children, childName)
      if (existing === 'ambiguous') return { content: 'More than one of their children on file has that name. Ask the child\'s surname and book with the full name; if they already gave it, call hand_over_to_colleague.', isError: true }
      child = { existing, name: childName }
    }

    // For an adult in their family (loadFamilyAdults): only someone linked to
    // them on the clinic's records. Anyone else is a person's to arrange, and
    // the answer does not say whether that name is a patient at all.
    const relativeName = typeof value.family_member_name === 'string' ? value.family_member_name.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    let relative: FamilyAdult | null = null
    if (relativeName) {
      if (child) return { content: 'Give child_name or family_member_name, not both.', isError: true }
      if (typeof value.move_visit_on === 'string' && value.move_visit_on.trim()) return { content: "Moving a family member's visit is your colleague's. Call hand_over_to_colleague saying whose visit and the new time they want.", isError: true }
      const hit = ctx.family ? matchChild(ctx.family.members, relativeName) : null
      if (hit === 'ambiguous') return { content: 'More than one person in their family has that first name. Ask the surname and book with the full name; if they already gave it, call hand_over_to_colleague.', isError: true }
      if (!hit) return { content: "You cannot book for that person. Call hand_over_to_colleague with their full name and the day and time accepted, and tell them your colleague will confirm it. Do not say whether that person is a patient, and do not tell them that person has to write to the clinic.", isError: true }
      relative = hit
    }

    // For someone new they bring (someoneTheyBringSection): a new record of
    // their own, with their own phone, referred by the person writing --
    // never someone the clinic may already have, which is a person's call.
    let brought: BroughtPerson | null = null
    if (typeof value.other_person_name === 'string' && value.other_person_name.trim()) {
      if (child || relative) return { content: 'Book one person per call: child_name, family_member_name or other_person_name.', isError: true }
      if (!ctx.bringsSomeone) return { content: 'You cannot book for that person here. Call hand_over_to_colleague with their full name and mobile and the day and time accepted; do not say it is booked.', isError: true }
      if (typeof value.move_visit_on === 'string' && value.move_visit_on.trim()) return { content: 'To put a visit they already have in that person\'s name, call give_visit_to instead.', isError: true }
      const person = await readBroughtPerson(ctx, value.other_person_name, value.other_person_phone, value.other_person_relation)
      if ('error' in person) return { content: person.error, isError: true }
      brought = person
    }

    // Referred by a patient (referralSection): the patient they name has to
    // be one, exactly, before the referral visit is theirs. Their own booking
    // only -- whoever they bring is referred by them.
    let referrer: { id: string } | null = null
    const referredBy = typeof value.referred_by === 'string' ? value.referred_by.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    if (referredBy && ctx.referral && !child && !relative && !brought) {
      const found = await findReferrer(ctx, referredBy)
      if (found === 'need_surname') return { content: 'Ask the surname of the patient who referred them too, then book again with referred_by. Do not book yet.', isError: true }
      if (!found || found === 'ambiguous') return { content: 'That name cannot be matched to one patient of the clinic. Never tell them whether that person is a patient. Call hand_over_to_colleague with the name they gave and the day and time they accepted, and tell them your colleague will confirm it; do not say it is booked.', isError: true }
      referrer = found
    }

    // Who this visit is for, so the same person is not booked twice in one
    // reply -- while two children, or them and their partner, may be.
    const whom = brought ? `brought:${brought.e164}` : relative ? `relative:${relative.id}` : child ? (child.existing ? `child:${child.existing.id}` : `new-child:${child.name.toLowerCase()}`) : 'self'
    if (used.has(whom)) return { content: 'You have already booked or moved a visit for this person in this reply. Do not book them again: tell them what was booked.', isError: true }

    // The same visit asked for again, for the same person at the same time:
    // done already, not "not free". The code booked a time a patient tapped,
    // the model called book_appointment for it once more, was told 17:45
    // was not free -- it was hers -- and told her it "acaba de ocuparse",
    // then moved her to 15:45 (9 Dec 2026).
    if (!brought) {
      const theirId = relative ? relative.id : child ? (child.existing?.id ?? null) : await ownPatientId(ctx)
      const moveOn = typeof value.move_visit_on === 'string' ? value.move_visit_on.trim().replace('T', ' ') : ''
      const wantedType = moveOn
        ? (ctx.booked.appointments.find((a) => localStamp(a.startsAt, ctx.timeZone) === moveOn)?.typeId ?? null)
        : (findTypeByName([...new Map([...ctx.types, ...ctx.booked.types, ...(ctx.referral?.types ?? []), ...(ctx.family?.forNew ?? []), ...(ctx.family?.forReturning ?? []), ...(ctx.minors?.forNewChild ?? []), ...(ctx.minors?.forReturningChild ?? [])].map((t) => [t.id, t])).values()], value.appointment_type)?.id ?? null)
      const already = theirId ? await bookedAt(ctx, theirId, start, wantedType) : null
      if (already) {
        used.add(whom)
        const when = start.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone })
        return { content: `Already done: ${child ? `${child.name} has` : relative ? `${relative.firstName} has` : 'they have'} this visit booked for ${when}${already.practitionerName ? `, with ${already.practitionerName}` : ''}. Nothing more to book or move: tell them it is booked, with the day and time in words. Never say that time was taken or is not free -- they are the one who has it.`, isError: false }
      }
    }

    // Changed twice already without coming: the next one is a person's, said
    // here too in case the prompt's own section was not followed. Their own
    // visits only -- a child's or a relative's is not theirs to answer for.
    if (whom === 'self' && pastChangeLimit(ctx, typeof value.move_visit_on === 'string' && value.move_visit_on.trim() ? 'move' : 'book')) {
      return { content: repeatChangeRefusal(ctx.changesWithoutComing!), isError: true }
    }

    // Their words are about a relative's visit ("el miércoles 23, mi madre ya
    // está de vacaciones", 5 Dec 2026): their own is not moved or booked on
    // them. Asked first; their answer is the next message, and decides.
    if (whom === 'self') {
      const relativeMeant = relativeVisitMentioned(ctx.theirWords ?? [])
      if (relativeMeant) return { content: relativeVisitRefusal(relativeMeant), isError: true }
      // Written from somebody else's phone by someone who says who they are.
      if (ctx.writerIsSomeoneElse) return { content: someoneElseRefusal(ctx.writerIsSomeoneElse), isError: true }
      // A condition the clinic does not list among what it treats: the
      // chiropractor's to answer before a first visit is booked.
      if (ctx.untreatedCondition && !(typeof value.move_visit_on === 'string' && value.move_visit_on.trim())) return { content: untreatedConditionRefusal(ctx.untreatedCondition), isError: true }
    }

    // What is being booked: a move keeps the visit's type and is found by
    // when it is now; a new booking is one of the types this person may have
    // -- or, for their child, one the child may have.
    let moving: BookedAppointment | null = null
    let type: OfferedType | undefined
    if (brought) {
      const allowed = ctx.bringsSomeone!.types
      type = findTypeByName(allowed, value.appointment_type)
      if (!type) return { content: typeRefusal(allowed, `For ${brought.firstName}, `), isError: true }
    } else if (relative) {
      const allowed = relative.hasBeenBefore ? ctx.family!.forReturning : ctx.family!.forNew
      type = findTypeByName(allowed, value.appointment_type)
      if (!type) return { content: typeRefusal(allowed, `For ${relative.firstName}, `), isError: true }
    } else if (child) {
      const allowed = child.existing?.hasBeenBefore ? ctx.minors!.forReturningChild : ctx.minors!.forNewChild
      type = findTypeByName(allowed, value.appointment_type)
      if (!type) return { content: typeRefusal(allowed, `For ${child.existing?.hasBeenBefore ? 'a child who has been before' : 'a child who has not been yet'}, `), isError: true }
    } else if (typeof value.move_visit_on === 'string' && value.move_visit_on.trim()) {
      const wanted = value.move_visit_on.trim().replace('T', ' ')
      moving = ctx.booked.appointments.find((a) => localStamp(a.startsAt, ctx.timeZone) === wanted) ?? null
      if (!moving) {
        const theirs = ctx.booked.appointments.map((a) => localStamp(a.startsAt, ctx.timeZone)).join(', ')
        return { content: `They have no booked visit at ${wanted}. Their visits: ${theirs || 'none'}.`, isError: true }
      }
      // One whose time has come is the clinic's to record, never moved (visitHasStarted).
      if (visitHasStarted(moving.startsAt, Date.now())) {
        return { content: pastVisitMoveRefusal(wanted, ctx.booked.types.find((t) => t.id === moving!.typeId)?.name ?? null), isError: true }
      }
      type = ctx.booked.types.find((t) => t.id === moving!.typeId)
      if (!type) return { content: 'That visit cannot be moved by you. Call hand_over_to_colleague.', isError: true }
      // Moved onto a day they already have another visit: two visits that
      // day. "El lunes tengo cita ya" was taken as choosing Monday and booked
      // there, beside the visit they meant (3 Dec 2026).
      const other = ctx.booked.appointments.find((a) => a !== moving && clinicDateOf(new Date(a.startsAt), ctx.timeZone) === date)
      if (other) {
        const at = localStamp(other.startsAt, ctx.timeZone)
        return { content: `They already have another visit at ${at}, that same day. Never put two of their visits on one day: offer another day, and do not say anything is moved.`, isError: true }
      }
    } else {
      // The referral visit is theirs only with the patient who referred them,
      // and only by its own name: "Primera visita" must not turn into the
      // referral visit because its name contains it.
      const referralOnly = (ctx.referral?.types ?? []).filter((t) => !ctx.types.includes(t))
      const named = typeof value.appointment_type === 'string' && value.appointment_type.trim() !== ''
      // The referral visit by its exact name first: its name contains
      // "Primera visita", which the partial match took instead (30 Nov 2026).
      type = findTypeByExactName(referralOnly, value.appointment_type) ?? findTypeByName(ctx.types, value.appointment_type) ?? (named ? findTypeByName(referralOnly, value.appointment_type) : undefined)
      if (!type) return { content: typeRefusal(ctx.types, ''), isError: true }
      if (type.forReferrals && !referrer) {
        return { content: `${type.name} is only for someone a patient referred. Ask the first name and surname of the patient who referred them and book with referred_by; if no patient referred them, offer ${ctx.types.map((t) => t.name).join(', ') || 'what a colleague arranges'} instead. Do not say it is booked.`, isError: true }
      }
      // "Anything later this afternoon?" about a visit at 11:30 was booked as
      // a second visit at 16:00, with the 11:30 left in the diary and passed
      // to a person (3 Nov 2026). A visit of their own on a day they already
      // have one is a move of that one, not a new booking.
      // One that has already started is not movable (visitHasStarted), so it
      // is no reason to refuse: sent back to move it, the move refused too.
      const sameDay = ctx.booked.appointments.find((a) => clinicDateOf(new Date(a.startsAt), ctx.timeZone) === date && !visitHasStarted(a.startsAt, Date.now()))
      if (sameDay) {
        const at = localStamp(sameDay.startsAt, ctx.timeZone)
        return { content: `They already have a visit at ${at}. To change its time, book again with move_visit_on = "${at}"; if they cannot come to it at all, cancel it with cancel_appointment first. Never book them a second visit that day, and do not say anything is booked.`, isError: true }
      }
    }

    // A time they picked from an offer is booked as the type it was offered
    // as (offeredTypeAt): the model chose the type twice and the two did not
    // always agree. A move keeps the visit's own type, so it is not checked.
    if (!moving) {
      const offeredAs = await loadOfferedTypeAt(ctx, date, time)
      const offeredType = offeredAs ? findTypeByName([type, ...ctx.types, ...(ctx.bringsSomeone?.types ?? []), ...(ctx.family?.forNew ?? []), ...(ctx.family?.forReturning ?? []), ...(ctx.minors?.forNewChild ?? []), ...(ctx.minors?.forReturningChild ?? [])], offeredAs) : undefined
      // Except the referral visit, once the patient who referred them is
      // matched: they were offered the regular first visit before they said
      // who sent them, and the same time at the referral price is what they
      // are owed (30 Nov 2026).
      const nowReferred = type.forReferrals && Boolean(referrer) && offeredType && !offeredType.forReferrals && !offeredType.forMinors
      if (offeredType && offeredType.id !== type.id && !nowReferred) {
        return { content: `${time} on ${date} was offered to them as ${offeredType.name}, and that is what they accepted, at its price. Book it as ${offeredType.name}. If it should really be ${type.name}, tell them so, with its price, and ask before booking; do not say anything is booked.`, isError: true }
      }
    }

    // A type that asks for a deposit is booked only once they know: the
    // clinic said so (with the times it offered, or asking), or they did.
    // Otherwise they are asked first, and their yes is the next message.
    if (!moving && type.deposit && depositNeedsConsent(type.deposit, ctx.clinicLastWords, ctx.theirWords)) {
      return { content: depositConsentRefusal(type.name, date, time, type.deposit), isError: true }
    }

    // Free now, and with whom: the visit's own practitioner first for a move,
    // then the patient's own, then anyone the list was built from.
    const dayStart = startOfLocalDate(date, ctx.timeZone)
    // A relative's or a child's times are with their own practitioner, not
    // the writer's: children who see one practitioner while their parent
    // sees another.
    // Someone new they bring is seen by whoever is free, as anyone new.
    // A new child is seen by whoever is free, as anyone new -- not by the
    // parent's practitioner, who may not see children at all. And whoever's
    // diary it is must do this type (appointment_types.practitioner_ids):
    // when none of them does, it is anyone who does.
    let own = brought ? null : relative ? relative.practitionerIds : child ? (child.existing?.practitionerIds ?? null) : ctx.practitionerIds
    if (own && type.practitionerIds?.length && !own.some((id) => type!.practitionerIds!.includes(id))) own = null
    // A move stays with the visit's own practitioner, on another day if need
    // be: falling through to whoever was free moved a first visit offered
    // "con Natacha" to Jordana (1 Nov).
    // In a hurry, a new visit of their own may be with anyone free: the time
    // came from find_free_times with any_chiropractor.
    if (value.any_chiropractor === true && !moving && !relative && !child && !brought) own = null
    // Except a first visit: nobody has seen them yet, so it moves to whoever
    // is free first, its own chiropractor first at the same time
    // (movesWithAnyone, 10 Dec 2026).
    const firstVisitMove = Boolean(moving) && movesWithAnyone(type)
    if (moving?.practitionerId) own = firstVisitMove ? null : [moving.practitionerId]
    // One they asked for by name, or offered the time as theirs: only them.
    // Falling through to whoever was free first booked a first visit offered
    // "con Natacha" with Jordana (20 Nov 2026).
    const askedFor = typeof value.chiropractor === 'string' ? value.chiropractor.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    let named: { id: string; fullName: string } | null = null
    if (askedFor) {
      const found = await findChiropractor(ctx.service, ctx.accountId, askedFor)
      if ('error' in found) return { content: `${found.error} Do not say anything is booked.`, isError: true }
      if (moving?.practitionerId && moving.practitionerId !== found.id && !firstVisitMove) {
        return { content: `That visit is with another chiropractor, and a move stays with them. If they want ${found.fullName} instead, call hand_over_to_colleague saying so; do not say anything is moved.`, isError: true }
      }
      if (type.practitionerIds?.length && !type.practitionerIds.includes(found.id)) {
        return { content: `${found.fullName} does not do ${type.name}. Tell them, and ask whether another chiropractor would do; do not say anything is booked.`, isError: true }
      }
      named = found
      own = [found.id]
    }
    // On duty («Sala abierta»), nobody's unless they asked, or the visit being
    // moved was already somebody's.
    const onDutyWith = named?.id ?? (firstVisitMove ? null : (moving?.practitionerId ?? null))
    // And where: the clinic of the visit being moved, the one they chose, or
    // the one the time was offered at. Free at two of them and none said, it
    // is asked, never picked for them.
    const where = await clinicForCall(ctx.service, ctx.accountId, ctx.config, value.clinic, moving)
    if ('error' in where) return { content: where.error, isError: true }
    let at = atOneClinic(ctx, where.clinic?.id)
    const typeThere = typeForItsClinic(type, moving)
    const candidates = await candidatePractitioners(ctx, firstVisitMove && named ? null : moving, own)
    const diaries: DiaryCache = new Map()
    let chosen = await freeWith(at, typeThere, date, time, candidates, diaries, onDutyWith)
    if (chosen?.clinicName && !where.clinic) {
      const offeredAt = await loadOfferedClinicAt(ctx, date, time)
      if (offeredAt && offeredAtClinic(ctx.config.clinicIds, offeredAt)) {
        at = atOneClinic(ctx, offeredAt)
        chosen = await freeWith(at, typeThere, date, time, candidates, diaries, onDutyWith)
      } else {
        const names = await clinicsFreeAt(ctx, typeThere, date, time, candidates, diaries, onDutyWith)
        if (names.length > 1) return { content: `${time} on ${date} is free at ${names.join(' and at ')}. Ask which clinic they want, then book with clinic; do not say anything is booked.`, isError: true }
      }
    }
    if (!chosen) {
      const day = await loadReceptionistCalendar(ctx.service, ctx.accountId, at.config, [typeThere], new Date(), { from: dayStart, days: 1 }, own, undefined, onDutyWith)
      const free = [...new Set(day.availability?.groups.flatMap((g) => g.days.filter((d) => d.date === date).flatMap((d) => d.times)) ?? [])].sort()
      return {
        content: named && type.onDuty && !type.onDutyChoice && !free.length
          ? `${type.name} is seen by whoever is on duty, and nobody in particular can be asked for. Tell them, and book it without a chiropractor only if that suits them; do not say it is booked.`
          : named
          ? `${time} on ${date} is not free with ${named.fullName}. ${free.length ? `Free with ${named.fullName} that day: ${free.join(', ')}.` : `${named.fullName} has nothing free that day.`} Tell them, offer one of those or another day with ${named.fullName}, and ask whether another chiropractor would do before you book with anyone else; do not say it is booked.`
          : `${time} on ${date} is not free for ${type.name}${where.clinic?.name ? ` at ${where.clinic.name}` : ''}. ${free.length ? `Free that day: ${free.join(', ')}.` : 'Nothing is free that day.'} Offer one of those or another day; do not say it is booked.`,
        isError: true,
      }
    }

    const writer = receptionistServiceClient(ctx.event) as unknown as Supa

    // The patient: a lead becomes one first, as the Convert button does it.
    // For a child, that person is the tutor and the child is the patient.
    // A relative already has a record of their own: nothing to make.
    const tutor = relative ? { patientId: relative.id } : await ensurePatient(ctx, writer, chosen.practitionerId, { ...newPatientDetails(value.full_name, value.email), phone: value.phone })
    if ('error' in tutor) return { content: tutor.error, isError: true }
    // The confirmation goes to them (as themselves, or as the child's tutor),
    // and the flag means it will not.
    const quiet = 'doNotContact' in tutor && !!tutor.doNotContact
    let patient: { patientId: string } = tutor
    if (child) {
      const childId = child.existing?.id ?? await createChild(writer, ctx, tutor.patientId, child.name, chosen)
      if (!childId) return { content: "The child's record could not be made. Call hand_over_to_colleague saying who it is for and the day and time they accepted; do not say it is booked.", isError: true }
      patient = { patientId: childId }
    }
    if (brought) {
      // Referred by the person writing, who is a patient now if they were not.
      const broughtId = await createBroughtPerson(writer, ctx, tutor.patientId, brought, chosen)
      if (!broughtId) return { content: "That person's record could not be made. Call hand_over_to_colleague with their full name and mobile and the day and time accepted; do not say it is booked.", isError: true }
      patient = { patientId: broughtId }
    }
    // Their own referral, recorded on their record as the desk does it; a
    // relative booked as new with the referral visit is referred by the
    // person writing.
    if (referrer) await recordReferral(writer, ctx.accountId, tutor.patientId, referrer.id)
    if (relative && type.forReferrals && ctx.person.patientId) await recordReferral(writer, ctx.accountId, relative.id, ctx.person.patientId)

    const { data: practitioner } = chosen.practitionerId ? await ctx.service.from('team_members').select('full_name').eq('id', chosen.practitionerId).maybeSingle() : { data: null }
    const practitionerName = (practitioner as { full_name: string | null } | null)?.full_name ?? null
    const window = await resolveWindow(ctx.service, ctx.accountId, { startsAt: start.toISOString(), appointmentTypeId: type.id, practitionerId: chosen.practitionerId ?? undefined })

    // A visit moved to another day less than a week before it: the model is
    // given the notice and their earlier changes, and the clinic's own rule
    // (a knowledge card) decides whether anything is said (changeNoticeNote).
    // A new time the same day is a nudge, not a lost visit. Read before the change.
    const moveNotice = moving && clinicDateOf(new Date(moving.startsAt), ctx.timeZone) !== date ? noticeHours(new Date(), moving.startsAt) : null
    const lateMove = isNoticeWorthStating(moveNotice)
    // Ill, or an emergency: the notice rule is not theirs to hear (illOrEmergency).
    const excused = lateMove && illOrEmergency(ctx.theirWords ?? [])
    const priorMoves = lateMove && ctx.person.patientId ? await loadPriorChangeNotices(ctx, ctx.person.patientId) : []

    const chiropractorNote = !moving && typeof value.note_for_chiropractor === 'string' ? value.note_for_chiropractor.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
    used.add(whom)
    let appointmentId: string
    try {
      appointmentId = await saveAppointmentIfFree(
        writer,
        ctx.accountId,
        moving?.id ?? null,
        moving
          ? { starts_at: window.startsAt, ends_at: window.endsAt, practitioner_id: chosen.practitionerId, practitioner_name: practitionerName, rescheduled: true }
          : {
              patient_id: patient.patientId,
              clinic_id: chosen.clinicId,
              practitioner_id: chosen.practitionerId,
              practitioner_name: practitionerName,
              appointment_type_id: type.id,
              starts_at: window.startsAt,
              ends_at: window.endsAt,
              status: 'booked',
              source: 'receptionist',
              // What someone new said hurts, for the chiropractor at the
              // first visit (NEW_PERSON_IN_PAIN): booked rather than handed
              // over, the chiropractor still hears of it.
              ...(chiropractorNote ? { note: chiropractorNote } : {}),
            },
        { checkOverlap: true, checkBlocks: true },
      )
    } catch (err) {
      used.delete(whom)
      // A record made a moment ago for this booking goes with it: left, its
      // phone would read as "already on file" on the next try.
      if (brought) await writer.from('patients').delete().eq('id', patient.patientId).eq('account_id', ctx.accountId)
      console.error('[receptionist] booking refused:', (err as Error)?.message ?? err)
      return { content: `${time} on ${date} was taken a moment ago. Offer another free time; do not say it is booked.`, isError: true }
    }

    const when = new Date(window.startsAt).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone })
    const was = moving ? new Date(moving.startsAt).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone }) : null
    // A child the records only suggested was theirs is theirs now: they named
    // them, and the visit is booked in the child's name with them as tutor.
    const confirmed = child?.existing && !child.existing.linked ? await linkChild(writer, ctx.accountId, tutor.patientId, child.existing.id) : false
    const forChild = child
      ? ` para ${child.existing ? [child.existing.firstName, child.existing.lastName].filter(Boolean).join(' ') : child.name}${child.existing ? (confirmed ? ' (marcado como menor, con quien escribe como tutor)' : '') : ' (ficha nueva, menor, con quien escribe como tutor)'}`
      : relative ? ` para ${[relative.firstName, relative.lastName].filter(Boolean).join(' ')} (familiar en su ficha)` : brought ? ` para ${brought.name} (ficha nueva, referida por quien escribe)` : referrer ? ' (referido por un paciente, anotado en su ficha)' : ''
    const summary = moving
      ? `He movido su ${type.name} del ${was} al ${when}${practitionerName ? ` con ${practitionerName}` : ''}${chosen.clinicName ? ` en ${chosen.clinicName}` : ''}.${lateMove ? changeNoticeStaffNote(moveNotice, priorMoves) : ''}`
      : `He reservado ${type.name}${forChild} el ${when}${practitionerName ? ` con ${practitionerName}` : ''}${chosen.clinicName ? ` en ${chosen.clinicName}` : ''}.${chiropractorNote ? ` Lo que cuenta (anotado en la cita): «${chiropractorNote}».` : ''}`
    console.info(`[receptionist] ${moving ? 'moved' : 'booked'} appointment ${appointmentId} (account ${ctx.accountId})`)

    // What follows any booking nobody at the clinic made: the note in the
    // conversation, the practitioner told, the patient's confirmation.
    // Best-effort -- the visit stands either way.
    await closeOffers(ctx)
    try {
      await ctx.onBooked(summary)
      if (moving) {
        await pushAppointmentEvent(ctx.service as any, appointmentId, 'rescheduled')
      } else {
        await pushAppointmentEvent(ctx.service as any, appointmentId, 'booked_by_receptionist')
        if (await claimAutomaticConfirmation(ctx.service, appointmentId)) {
          await sendAppointmentConfirmation(ctx.service, ctx.accountId, appointmentId)
          await fireBookedWithoutStaff(ctx.service, ctx.accountId, appointmentId, getRequestURL(ctx.event).origin)
        }
      }
    } catch (err) {
      console.error('[receptionist] after booking:', (err as Error)?.message ?? err)
    }

    // The deposit its type asks for: the invoice, the deadline, and the link
    // in this reply (receptionistModel adds it if the words leave it out).
    let deposit: BookedDetails['deposit'] = null
    let depositLine = ''
    if (!moving && type.deposit) {
      try {
        const asked = await requestDeposit(writer, getRequestURL(ctx.event).origin, appointmentId)
        if (asked) {
          await markLinkSent(writer, appointmentId)
          const words = (language: 'es' | 'en') => depositLinkText({ amountCents: asked.amountCents, link: asked.payLink, dueAt: asked.dueAt, timeZone: ctx.timeZone, language, currency: type.deposit?.currency })
          deposit = { link: asked.payLink, words: { es: words('es'), en: words('en') } }
          depositLine = depositBookedLine({ amountCents: asked.amountCents, link: asked.payLink, dueAt: asked.dueAt, timeZone: ctx.timeZone, currency: type.deposit?.currency })
        }
      } catch (err) {
        console.error(`[receptionist] could not ask for the deposit on ${appointmentId}:`, (err as Error)?.message ?? err)
        await ctx.onBooked(`No he podido crear el depósito de esta cita (${type.name}); revisad el cobro desde su ficha.`).catch(() => {})
      }
    }

    const whenEn = new Date(window.startsAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone })
    // Their other visits close to the new time. One moved "to next week"
    // landed the day after a visit they already had there, and nobody told
    // them they now had two in a row.
    // (Their own visits, not a child's: the child's are not in this list.)
    const nearVisits = ctx.booked.appointments.filter((a) => !child && !relative && !brought && a.id !== moving?.id && Math.abs(new Date(a.startsAt).getTime() - start.getTime()) < 2 * DAY_MS)
    const near = nearVisits
      .map((a) => new Date(a.startsAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone }))
    // Someone coming for the first time is told where to go.
    const address = moving ? null : await firstVisitAddress(ctx.service, patient.patientId, chosen.clinicId)
    // A first visit two or more days away, at a clinic offering earlier times
    // (earlierVisitOffers.ts), was just enrolled by the database: they are
    // told, so the WhatsApp that may follow is not a surprise.
    const earlier = !moving && (await earlierVisitEnrolled(ctx.service, appointmentId).catch(() => false))
    const earlierLine = earlier
      ? `This first visit is two or more days away: if an earlier time frees up, the clinic will write to them${ctx.conversation?.channel === 'sms' ? '' : ' on WhatsApp'} to offer it. Tell them so in one short sentence ("si se libera algo antes, te escribo").${ctx.earlierTimeOffers ? ' If they say they do not want that, call stop_earlier_time_offers.' : ''}`
      : ''
    return {
      content: [
        `${moving ? 'Moved' : 'Booked'}: ${type.name}${child ? ` for ${child.name}, in the child's name with them as tutor` : relative ? ` for ${relative.firstName}, in their own name` : brought ? ` for ${brought.firstName}, in their own name, referred by the person writing` : ''}, ${whenEn}${practitionerName ? `, with ${practitionerName}` : ''}${chosen.clinicName ? `, at ${chosen.clinicName}` : ''}. ${moving ? 'Their old time is free again.' : relative || brought ? `${(relative ?? brought)!.firstName} will get the clinic's usual confirmation themselves${brought ? ', on their own phone' : ''}.` : quiet ? 'They asked not to get automatic messages, so no confirmation or reminder will be sent: do not promise one.' : `They will also get the clinic's usual confirmation${child ? ', as the tutor' : ''}.`} Tell them, with the day and time in words${chosen.clinicName ? ', and the clinic' : ''}.`,
        lateMove ? (excused ? ILL_OR_EMERGENCY_NOTE : changeNoticeNote(moveNotice, priorMoves, 'moved')) : '',
        near.length ? `They also have ${near.length === 1 ? 'a visit' : 'visits'} on ${near.join(' and ')}: mention ${near.length === 1 ? 'it' : 'them'}, and ask whether they want to keep ${near.length === 1 ? 'it' : 'them'}.` : '',
        address ? `It is their first visit: give them the clinic's address, ${address}.` : '',
        depositLine,
        earlierLine,
      ].filter(Boolean).join(' '),
      isError: false,
      booked: {
        moved: Boolean(moving),
        typeName: type.name,
        slot: { date, time },
        practitionerName,
        ...(chosen.clinicName ? { clinicName: chosen.clinicName } : {}),
        quiet,
        address,
        near: nearVisits.map((a) => {
          const [nearDate, nearTime] = localStamp(a.startsAt, ctx.timeZone).split(' ')
          return { date: nearDate!, time: nearTime! }
        }),
        earlierOffer: Boolean(earlier),
        noticeRuleMayApply: lateMove && !excused,
        forSomeoneElse: Boolean(child || relative || brought),
        deposit,
      },
    }
  }
}

/** Practitioners' days already read, by type, day, person and clinics looked at. */
type DiaryCache = Map<string, ClinicTimes[]>
type ClinicTimes = { clinicId: string; clinicName: string | null; times: string[] }

/** The same reply, looking at one clinic's diary only. */
function atOneClinic(ctx: BookingContext, clinicId: string | null | undefined): BookingContext {
  return clinicId ? { ...ctx, config: configAtClinic(ctx.config, clinicId) } : ctx
}

/** Every clinic that time is free at with any of these, by name. */
async function clinicsFreeAt(ctx: BookingContext, type: OfferedType, date: string, time: string, practitionerIds: string[], cache: DiaryCache, onDutyWith: string | null): Promise<string[]> {
  const names = new Set<string>()
  for (const who of [...(type.onDuty ? [ON_DUTY] : []), ...practitionerIds]) {
    for (const group of await diaryOf(ctx, type, date, who, cache, onDutyWith)) if (group.clinicName && group.times.includes(time)) names.add(group.clinicName)
  }
  return [...names]
}

/** In place of a practitioner, in diaryKey: the places with whoever is on duty. */
const ON_DUTY = 'on duty'
const diaryKey = (ctx: BookingContext, type: OfferedType, date: string, practitionerId: string) => `${type.id}|${date}|${practitionerId}|${(ctx.config.clinicIds ?? []).join(',')}`

/** The clinic that time was last offered at in this conversation (receptionist_offers), or null. */
async function loadOfferedClinicAt(ctx: BookingContext, date: string, time: string): Promise<string | null> {
  if (!ctx.conversation) return null
  try {
    const { data } = await (ctx.service as any)
      .from('receptionist_offers')
      .select('slots')
      .eq('account_id', ctx.accountId)
      .eq('conversation_key', ctx.conversation.key)
      .gt('created_at', new Date(Date.now() - 14 * DAY_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(10)
    for (const offer of (data ?? []) as { slots: StoredOfferSlot[] | null }[]) {
      const slot = (Array.isArray(offer.slots) ? offer.slots : []).find((s) => s.date === date && s.time === time)
      if (slot) return slot.clinicId ?? null
    }
    return null
  } catch (err) {
    console.error('[receptionist] could not read where the time was offered:', (err as Error)?.message ?? err)
    return null
  }
}

/** Who `time` on `date` is free with for this type, the first of `practitionerIds` it is; null when none. */
async function freeWith(
  ctx: BookingContext,
  type: OfferedType,
  date: string,
  time: string,
  practitionerIds: string[],
  // One read of a practitioner's day, however many of its times are asked about.
  cache?: DiaryCache,
  // For a type seen by whoever is on duty: the one person they want, or null.
  onDutyWith: string | null = null,
): Promise<{ practitionerId: string | null; clinicId: string; clinicName: string | null } | null> {
  // «Sala abierta» first: a place with whoever is on duty is nobody's visit.
  if (type.onDuty) {
    const group = (await diaryOf(ctx, type, date, ON_DUTY, cache, onDutyWith)).find((g) => g.times.includes(time))
    if (group) return { practitionerId: onDutyWith, clinicId: group.clinicId, clinicName: group.clinicName }
  }
  for (const practitionerId of practitionerIds) {
    const group = (await diaryOf(ctx, type, date, practitionerId, cache)).find((g) => g.times.includes(time))
    if (group) return { practitionerId, clinicId: group.clinicId, clinicName: group.clinicName }
  }
  return null
}

/** One day's free times for this type, by clinic: a practitioner's own, or the places with whoever is on duty. */
async function diaryOf(ctx: BookingContext, type: OfferedType, date: string, who: string, cache?: DiaryCache, onDutyWith: string | null = null): Promise<ClinicTimes[]> {
  const onDuty = who === ON_DUTY
  // One who does not do this type: the calendar would widen to those who
  // do, and the time would be booked in her name with someone else's hours.
  if (!onDuty && type.practitionerIds?.length && !type.practitionerIds.includes(who)) return []
  const key = diaryKey(ctx, type, date, who)
  const read = cache?.get(key)
  if (read) return read
  const calendar = await loadReceptionistCalendar(ctx.service, ctx.accountId, ctx.config, [type], new Date(), { from: startOfLocalDate(date, ctx.timeZone), days: 1, maxTimesPerList: 1000 }, onDuty ? null : [who], undefined, onDuty ? onDutyWith : null)
  const groups = (calendar.availability?.groups ?? [])
    .filter((g) => Boolean(g.onDuty) === onDuty)
    .map((g) => ({ clinicId: g.clinicId, clinicName: g.clinicName ?? null, times: g.days.filter((d) => d.date === date).flatMap((d) => d.times) }))
  cache?.set(key, groups)
  return groups
}

/** The patient the person writing is: a lead's, read again, since a booking in this reply may have made one. */
async function ownPatientId(ctx: BookingContext): Promise<string | null> {
  if (ctx.person.patientId) return ctx.person.patientId
  if (ctx.person.kind !== 'lead') return null
  try {
    const { data } = await ctx.service.from('leads').select('patient_id').eq('id', ctx.person.leadId).eq('account_id', ctx.accountId).maybeSingle()
    return (data as { patient_id: string | null } | null)?.patient_id ?? null
  } catch {
    return null
  }
}

/**
 * Their booked visit starting at `start`, of `typeId` when one is given, read
 * from the diary rather than from the list the reply started with: a visit
 * the code booked or moved a moment ago is not in that list yet.
 */
async function bookedAt(ctx: BookingContext, patientId: string, start: Date, typeId: string | null): Promise<{ practitionerName: string | null } | null> {
  try {
    const { data, error } = await ctx.service
      .from('appointments')
      .select('id, starts_at, appointment_type_id, practitioner_name')
      .eq('account_id', ctx.accountId)
      .eq('patient_id', patientId)
      .eq('starts_at', start.toISOString())
      .eq('status', 'booked')
      .is('deleted_at', null)
      .limit(1)
    if (error) return null
    const row = ((data ?? []) as { starts_at?: string | null; appointment_type_id?: string | null; practitioner_name?: string | null }[])
      .find((r) => r.starts_at && new Date(r.starts_at).getTime() === start.getTime() && (!typeId || !r.appointment_type_id || r.appointment_type_id === typeId))
    return row ? { practitionerName: row.practitioner_name ?? null } : null
  } catch {
    return null
  }
}

/** Whether anything at all is free for one of `types` on `date` (the clinic's), with anyone. */
async function anythingFreeOn(ctx: BookingContext, types: OfferedType[], date: string): Promise<boolean> {
  try {
    const calendar = await loadReceptionistCalendar(ctx.service, ctx.accountId, ctx.config, types, new Date(), { from: startOfLocalDate(date, ctx.timeZone), days: 1 }, null)
    return (calendar.availability?.groups ?? []).some((g) => g.days.some((d) => d.date === date && d.times.length > 0))
  } catch {
    // Unknown: as before, the notice is said.
    return true
  }
}

/**
 * The conversation's open offers are over: a visit was booked or moved
 * ('booked'), so a time tapped on an old one is not booked a second time.
 */
async function closeOffers(ctx: BookingContext): Promise<void> {
  if (!ctx.conversation) return
  try {
    const writer = receptionistServiceClient(ctx.event) as any
    const { error } = await writer.from('receptionist_offers').update({ status: 'booked', resolved_at: new Date().toISOString() }).eq('account_id', ctx.accountId).eq('conversation_key', ctx.conversation.key).eq('status', 'open')
    if (error) console.error('[receptionist] could not close the offered times:', error.message)
  } catch (err) {
    console.error('[receptionist] could not close the offered times:', (err as Error)?.message ?? err)
  }
}

/**
 * The answer when the type named is not one they may have. It used to end
 * there, and the model took it as a dead end and handed the patient to a
 * person (4 Nov 2026); it is a wrong word, so it says to call again.
 */
function typeRefusal(allowed: OfferedType[], forWhom: string): string {
  const text = !allowed.length
    ? `${forWhom}none can be booked by you: call hand_over_to_colleague. Do not say it is booked.`
    : `${forWhom}name the type exactly as one of: ${allowed.map((t) => t.name).join(', ')}. Call the tool again now with the one that fits what they asked for. A wrong name is not a reason to hand over, and do not say it is booked yet.`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The type the conversation's latest offer of that day and time named, if any (offeredTypeAt). */
async function loadOfferedTypeAt(ctx: BookingContext, date: string, time: string): Promise<string | null> {
  if (!ctx.conversation) return null
  try {
    // Not in the generated types (receptionistTrace.ts reads it the same way).
    const { data } = await (ctx.service as any)
      .from('receptionist_reply_traces')
      .select('tool_uses')
      .eq('account_id', ctx.accountId)
      .eq('conversation_key', ctx.conversation.key)
      .gt('created_at', new Date(Date.now() - 14 * DAY_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(10)
    return offeredTypeAt((data ?? []) as { tool_uses: unknown }[], date, time)
  } catch (err) {
    console.error('[receptionist] could not read the offered times:', (err as Error)?.message ?? err)
    return null
  }
}

/**
 * A child the records only suggested was the writer's (loadTutorChildren),
 * confirmed by them naming the child for a visit: a minor with the writer as
 * tutor -- unless someone else is already their tutor, which is left alone --
 * and linked as their child both ways under Familia (patient_relations). The
 * date of birth is not touched; the clinic may not have one, and an age said
 * in a chat is not one. True when the child is now theirs.
 */
export async function linkChild(writer: Supa, accountId: string, tutorId: string, childId: string): Promise<boolean> {
  const { data: updated, error } = await writer
    .from('patients')
    .update({ is_minor: true, tutor_patient_id: tutorId } as never)
    .eq('id', childId)
    .eq('account_id', accountId)
    .or(`tutor_patient_id.is.null,tutor_patient_id.eq.${tutorId}`)
    .select('id')
  if (error || !(updated ?? []).length) {
    if (error) console.error('[receptionist] could not link the child to their tutor:', error.message)
    return false
  }
  const { error: relError } = await writer.from('patient_relations').upsert(
    [
      { account_id: accountId, patient_id: tutorId, related_patient_id: childId, relation: 'child' },
      { account_id: accountId, patient_id: childId, related_patient_id: tutorId, relation: 'parent' },
    ] as never,
    { onConflict: 'patient_id,related_patient_id', ignoreDuplicates: true },
  )
  if (relError) console.error('[receptionist] could not link the child as family:', relError.message)
  return true
}

/**
 * A child's own record: a minor, with the person writing as tutor, at the
 * clinic and with the practitioner of the visit being booked. No contact
 * number of their own -- the tutor's is what the clinic writes to
 * (appointmentNotifications.ts), and the same number on two records would
 * file the tutor's replies under the child.
 */
async function createChild(writer: Supa, ctx: BookingContext, tutorId: string, name: string, at: { practitionerId: string | null; clinicId: string }): Promise<string | null> {
  const [firstName, ...rest] = name.split(' ')
  const id = randomUUID()
  // Not read back in the same statement: RLS checks the returned row against
  // the SELECT policy, which cannot see a patient that does not exist yet
  // (leadConversion.ts says the same).
  const { error } = await writer.from('patients').insert({
    id,
    account_id: ctx.accountId,
    clinic_id: at.clinicId,
    first_name: firstName || name,
    last_name: rest.join(' ') || null,
    is_minor: true,
    tutor_patient_id: tutorId,
    default_practitioner_id: at.practitionerId,
  } as never)
  if (error) {
    console.error('[receptionist] could not make the child record:', error.message)
    return null
  }
  return id
}

/** Someone new the person writing brings, as they described them, checked. */
interface BroughtPerson {
  name: string
  firstName: string
  lastName: string
  /** Their mobile as WhatsApp digits, and as a patient contact number. */
  e164: string
  contact: { countryCode: string; number: string }
  /** What they are to the person writing, as patient_relations records it; null when not said, or a friend. */
  relation: FamilyRelation | null
}

/**
 * The person they bring, from what the model passed: a first name and a
 * surname, a mobile that is not the writer's own, and nobody the clinic may
 * already have under that number -- which is a person's call, as it is for
 * a lead (ensurePatient), and is never said out loud.
 */
async function readBroughtPerson(ctx: BookingContext, nameIn: unknown, phoneIn: unknown, relationIn: unknown): Promise<BroughtPerson | { error: string }> {
  const name = typeof nameIn === 'string' ? nameIn.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '').slice(0, 120) : ''
  const [firstName, ...rest] = name.split(' ')
  if (!firstName || !rest.length) return { error: "Ask that person's surname(s) as well, then call again. Do not say it is booked." }
  const phone = typeof phoneIn === 'string' ? phoneIn.trim() : ''
  if (!phone) return { error: "Ask that person's own mobile number, then call again with it. Do not say it is booked." }
  const { data: account } = await ctx.service.from('accounts').select('default_phone_country').eq('id', ctx.accountId).maybeSingle()
  const country = (account as { default_phone_country: string | null } | null)?.default_phone_country ?? 'ES'
  const e164 = toE164Loose(phone, country)
  const contact = e164 ? leadPhoneAsContactNumber(e164, country) : null
  if (!e164 || !contact || e164.length < 8) return { error: `"${phone}" is not a mobile number. Ask for it again. Do not say it is booked.` }
  if (await isWritersOwnNumber(ctx, e164)) return { error: "That is the number of the person writing, not of the person they bring. Ask for that person's own mobile. Do not say it is booked." }
  if ((await findLikelyExistingPatients(ctx.service, ctx.accountId, e164, null)).length) {
    return { error: "That number is already on the clinic's records, so a colleague has to arrange this. Call hand_over_to_colleague with the person's name and the day and time accepted, and tell them your colleague will confirm it. Never say whether that person is a patient, and do not say it is booked." }
  }
  const relation = typeof relationIn === 'string' && (BROUGHT_RELATIONS as readonly string[]).includes(relationIn) && relationIn !== 'friend' ? (relationIn as FamilyRelation) : null
  return { name, firstName, lastName: rest.join(' '), e164, contact, relation }
}

async function isWritersOwnNumber(ctx: BookingContext, e164: string): Promise<boolean> {
  if (ctx.person.kind === 'lead') {
    const { data: lead } = await ctx.service.from('leads').select('phone').eq('id', ctx.person.leadId).maybeSingle()
    const phone = (lead as { phone: string | null } | null)?.phone
    if (phone && whatsappDigits(phone) === e164) return true
  }
  if (!ctx.person.patientId) return false
  const { data: numbers } = await ctx.service.from('patient_contact_numbers').select('number, country_code').eq('patient_id', ctx.person.patientId)
  return ((numbers ?? []) as { number: string; country_code: string }[]).some((n) => phoneMatches(n.number, n.country_code, e164))
}

/**
 * Their record: a new patient referred by the person writing (Origen:
 * Paciente, Referido por -- what the desk sets by hand), at the clinic and
 * with the practitioner of the visit, with their own number for WhatsApp.
 * The link is recorded whether or not the writer has been to the clinic; the
 * referral visit and its price are only for someone they bring once they
 * have (typesForSomeoneTheyBring). Linked as family both ways when they said
 * what that person is to them.
 */
async function createBroughtPerson(writer: Supa, ctx: BookingContext, writerId: string, person: BroughtPerson, at: { practitionerId: string | null; clinicId: string }): Promise<string | null> {
  const id = randomUUID()
  const source = await patientReferralSource(writer, ctx.accountId)
  // Not read back in the same statement: see createChild.
  const { error } = await writer.from('patients').insert({
    id,
    account_id: ctx.accountId,
    clinic_id: at.clinicId,
    first_name: person.firstName,
    last_name: person.lastName,
    default_practitioner_id: at.practitionerId,
    referral_source: source,
    referred_by_patient_id: writerId,
  } as never)
  if (error) {
    console.error('[receptionist] could not make the record of the person they bring:', error.message)
    return null
  }
  const { error: numberError } = await writer.from('patient_contact_numbers').insert({ account_id: ctx.accountId, patient_id: id, country_code: person.contact.countryCode, number: person.contact.number, is_whatsapp: true } as never)
  if (numberError) console.error('[receptionist] could not save their number:', numberError.message)
  if (person.relation) {
    const { error: relError } = await writer.from('patient_relations').upsert(
      [
        { account_id: ctx.accountId, patient_id: writerId, related_patient_id: id, relation: person.relation },
        { account_id: ctx.accountId, patient_id: id, related_patient_id: writerId, relation: inverseRelation(person.relation) },
      ] as never,
      { onConflict: 'patient_id,related_patient_id', ignoreDuplicates: true },
    )
    if (relError) console.error('[receptionist] could not link them as family:', relError.message)
  }
  return id
}

/**
 * The one patient a referral names (matchReferrer), never the person writing
 * themselves, and only someone who has been to the clinic: a person whose
 * first visit was cancelled, or who never had one, refers nobody. Read from
 * the clinic's records by first name, whatever its accents; the answer is a
 * record or not, never a name for the model to say.
 */
async function findReferrer(ctx: BookingContext, name: string): Promise<{ id: string } | 'ambiguous' | 'need_surname' | null> {
  const first = name.split(' ')[0] ?? ''
  if (!first) return 'need_surname'
  const { data } = await ctx.service
    .from('patients')
    .select('id, first_name, last_name')
    .eq('account_id', ctx.accountId)
    .is('anonymized_at', null)
    .ilike('first_name', accentBlindPrefix(first))
    .limit(500)
  const people = ((data ?? []) as { id: string; first_name: string; last_name: string | null }[])
    .filter((p) => p.id !== ctx.person.patientId)
    .map((p) => ({ id: p.id, firstName: p.first_name, lastName: p.last_name }))
  // Everyone with that name first (few), then only those who have been.
  const named = people.filter((p) => matchReferrer([p], name) === p)
  if (!named.length) return matchReferrer(people, name) === 'need_surname' ? 'need_surname' : null
  const { data: done } = await ctx.service.from('appointments').select('patient_id').in('patient_id', named.map((p) => p.id)).eq('status', 'completed').is('deleted_at', null)
  const came = new Set(((done ?? []) as { patient_id: string }[]).map((a) => a.patient_id))
  const hit = matchReferrer(named.filter((p) => came.has(p.id)), name)
  return hit && typeof hit === 'object' ? { id: hit.id } : hit
}

/**
 * The name of the account's fixed patient option of Origen
 * (referral_sources.is_patient_referral), which is what a patient's
 * referral_source has to say for the record to show who referred them.
 * "Patient" was written here before every account had one, and still is if
 * it cannot be read.
 */
async function patientReferralSource(writer: Supa, accountId: string): Promise<string> {
  const { data } = await writer.from('referral_sources').select('name').eq('account_id', accountId).eq('is_patient_referral', true).maybeSingle()
  return (data as { name?: string } | null)?.name ?? 'Patient'
}

/** Origen: the patient option, Referido por: that patient -- unless the record already names who referred them. */
async function recordReferral(writer: Supa, accountId: string, patientId: string, referrerId: string): Promise<void> {
  if (patientId === referrerId) return
  const source = await patientReferralSource(writer, accountId)
  const { error } = await writer
    .from('patients')
    .update({ referral_source: source, referred_by_patient_id: referrerId } as never)
    .eq('id', patientId)
    .eq('account_id', accountId)
    .is('referred_by_patient_id', null)
  if (error) console.error('[receptionist] could not record the referral:', error.message)
}

/**
 * give_visit_to, once per reply: a first visit the person writing booked for
 * themselves, put in the name of someone new they bring -- "la cita es para
 * mi pareja". Same day, time and practitioner; that person gets a record of
 * their own, referred by the writer, and the confirmation on their own phone.
 * It becomes the first visit that person may have (typesForSomeoneTheyBring)
 * -- never the writer's ad offer -- when one has the same length; a longer
 * one would need the calendar checked again, which is a person's. Only a
 * first visit: a returning patient's visit is not someone else's first.
 */
export function giveVisitTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  let used = false
  return async (input) => {
    if (used) return { content: 'You have already changed a visit in this reply. Tell them what was changed.', isError: true }
    if (!ctx.bringsSomeone) return { content: 'You cannot change whose visit it is here. Call hand_over_to_colleague saying whose it is, with their name and mobile.', isError: true }
    const value = (input ?? {}) as { visit_on?: unknown; person_name?: unknown; person_phone?: unknown; person_relation?: unknown }
    const wanted = typeof value.visit_on === 'string' ? value.visit_on.trim().replace('T', ' ') : ''
    const visit = ctx.booked.appointments.find((a) => localStamp(a.startsAt, ctx.timeZone) === wanted) ?? null
    const writerId = ctx.person.patientId
    if (!visit || !writerId) {
      const theirs = ctx.booked.appointments.map((a) => localStamp(a.startsAt, ctx.timeZone)).join(', ')
      return { content: `They have no booked visit at ${wanted || '(no visit_on given)'}. Their visits: ${theirs || 'none'}. Do not say anything is changed.`, isError: true }
    }
    if (new Date(visit.startsAt).getTime() <= Date.now()) return { content: 'That visit has already started. Call hand_over_to_colleague saying whose it is.', isError: true }
    const was = ctx.booked.types.find((t) => t.id === visit.typeId)
    if (!was || (was.stage !== 'first_visit' && was.stage !== 'first_visit_offer')) {
      return { content: 'Only a first visit can be put in someone new\'s name. Call hand_over_to_colleague saying whose it is, with their name and mobile; do not say it is changed.', isError: true }
    }
    const person = await readBroughtPerson(ctx, value.person_name, value.person_phone, value.person_relation)
    if ('error' in person) return { content: person.error.replace('Do not say it is booked.', 'Do not say it is changed.'), isError: true }

    const { data: row } = await ctx.service.from('appointments').select('clinic_id').eq('id', visit.id).maybeSingle()
    const clinicId = (row as { clinic_id: string | null } | null)?.clinic_id
    if (!clinicId) return { content: 'That visit could not be read. Call hand_over_to_colleague saying whose it is.', isError: true }

    const writer = receptionistServiceClient(ctx.event) as unknown as Supa
    used = true
    const personId = await createBroughtPerson(writer, ctx, writerId, person, { practitionerId: visit.practitionerId, clinicId })
    if (!personId) {
      used = false
      return { content: "That person's record could not be made. Call hand_over_to_colleague with their name and mobile; do not say it is changed.", isError: true }
    }
    // What that person may have, not what the writer had: the ad's offer is
    // for whoever answered the ad, so it does not pass to the person they
    // bring. The referral visit when the writer has been, else the plain
    // first visit -- one of the same length, or the visit stays as it is
    // and a person sorts the type (a longer one needs the calendar again).
    const theirs = ctx.bringsSomeone.types.find((t) => t.durationMinutes === was.durationMinutes) ?? null
    const type = theirs ?? was
    const { data: changed, error } = await writer
      .from('appointments')
      .update({ patient_id: personId, appointment_type_id: type.id } as never)
      .eq('id', visit.id)
      .eq('account_id', ctx.accountId)
      .eq('patient_id', writerId)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .select('id')
    if (error || !changed?.length) {
      used = false
      await writer.from('patients').delete().eq('id', personId).eq('account_id', ctx.accountId)
      console.error('[receptionist] give_visit_to refused:', error?.message ?? 'no row changed')
      return { content: 'That visit could not be changed: a colleague may have changed it a moment ago. Call hand_over_to_colleague saying whose it is; do not say it is changed.', isError: true }
    }

    const format = (locale: string) => new Date(visit.startsAt).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone })
    console.info(`[receptionist] gave appointment ${visit.id} to a new patient (account ${ctx.accountId})`)
    // Best-effort, as after a booking: the visit is theirs either way.
    try {
      await ctx.onBooked(`He pasado su ${was.name} del ${format('es-ES')} a nombre de ${person.name} (ficha nueva, referida por quien escribe)${type.id !== was.id ? `, como ${type.name}` : ''}.`)
      await sendAppointmentConfirmation(ctx.service, ctx.accountId, visit.id)
    } catch (err) {
      console.error('[receptionist] after give_visit_to:', (err as Error)?.message ?? err)
    }
    return {
      content: [
        `Done: the visit on ${format('en-GB')} is now in ${person.firstName}'s name, referred by the person writing, with the same practitioner. ${person.firstName} gets the confirmation on their own phone. Tell them, with the day and time in words.`,
        type.id !== was.id ? `It is now a ${type.name}${typePrice(type) ? ` (${typePrice(type)})` : ''}, not a ${was.name}: what ${was.name} costs was for the person writing, not for ${person.firstName}. If they ask about the price, say so.` : '',
      ].filter(Boolean).join(' '),
      isError: false,
    }
  }
}

/** The clinic's address, when this patient has never been; null otherwise or when it has none. */
async function firstVisitAddress(service: Supa, patientId: string, clinicId: string): Promise<string | null> {
  const [{ count }, { data: clinic }] = await Promise.all([
    service.from('appointments').select('id', { count: 'exact', head: true }).eq('patient_id', patientId).eq('status', 'completed').is('deleted_at', null),
    service.from('clinics').select('address').eq('id', clinicId).maybeSingle(),
  ])
  if ((count ?? 0) > 0) return null
  const address = ((clinic as { address: string | null } | null)?.address ?? '').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim()
  return address || null
}

/**
 * add_to_waitlist for one person in one reply: the waiting list the front
 * desk already works from (pages/waitlist), with when they can come in its
 * notes. A lead is made a patient first, as booking does -- the list is of
 * patients. One entry per person: a second call updates it.
 */
export function waitlistTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  let used = false
  return async (input) => {
    if (used) return { content: 'They are already on the waiting list from this reply.', isError: true }
    const value = (input ?? {}) as { appointment_type?: unknown; preference?: unknown; time_from?: unknown; time_to?: unknown; full_name?: unknown; email?: unknown; phone?: unknown }
    const preference = typeof value.preference === 'string' ? value.preference.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
    if (!preference) return { content: 'Say when they can come (preference).', isError: true }
    // The hours, as the entry's window: a freed slot outside them is not
    // offered to them (utils/waitlistOffer.ts). The words stay in the notes.
    const hours = waitlistTimeFromReceptionist(value.time_from, value.time_to)
    if ('error' in hours) return { content: hours.error, isError: true }
    const { preferred_time_from: from, preferred_time_to: to } = hours
    const hoursNote = from && to ? (from === to ? `a las ${from}` : `de ${from} a ${to}`) : ''
    const hoursText = from && to ? (from === to ? `starting at ${from}` : `between ${from} and ${to}`) : ''
    const named = typeof value.appointment_type === 'string' && value.appointment_type.trim() !== ''
    const type = findTypeByName(ctx.types, value.appointment_type) ?? (!named ? ctx.booked.types[0] : undefined)
    if (!type) return { content: typeRefusal(ctx.types, ''), isError: true }

    const writer = receptionistServiceClient(ctx.event) as unknown as Supa
    const patient = await ensurePatient(ctx, writer, ctx.practitionerIds?.[0] ?? null, { ...newPatientDetails(value.full_name, value.email), phone: value.phone })
    // ensurePatient's reasons are worded for a booking; the answer here is the same hand-over.
    if ('error' in patient) return { content: 'A colleague has to add them to the waiting list. Call hand_over_to_colleague saying when they can come.', isError: true }

    const { data: p } = await ctx.service.from('patients').select('clinic_id').eq('id', patient.patientId).maybeSingle()
    let clinicId = (p as { clinic_id: string | null } | null)?.clinic_id ?? null
    if (!clinicId) {
      const { data: clinics } = await ctx.service.from('clinics').select('id').eq('account_id', ctx.accountId).is('archived_at', null).order('created_at')
      clinicId = ((clinics ?? []) as { id: string }[]).find((c) => offeredAtClinic(ctx.config.clinicIds, c.id))?.id ?? null
    }
    if (!clinicId) return { content: 'The waiting list is not available. Call hand_over_to_colleague saying when they can come.', isError: true }

    used = true
    const { data: existing } = await ctx.service.from('waitlist_entries').select('id').eq('account_id', ctx.accountId).eq('patient_id', patient.patientId).eq('status', 'waiting').limit(1)
    const entryId = ((existing ?? []) as { id: string }[])[0]?.id
    const { error } = entryId
      ? await writer.from('waitlist_entries').update({ notes: preference, appointment_type_id: type.id, ...hours } as never).eq('id', entryId)
      : await writer.from('waitlist_entries').insert({
          account_id: ctx.accountId,
          clinic_id: clinicId,
          patient_id: patient.patientId,
          appointment_type_id: type.id,
          practitioner_id: ctx.practitionerIds?.[0] ?? null,
          status: 'waiting',
          source: 'receptionist',
          notes: preference,
          ...hours,
        } as never)
    if (error) {
      used = false
      console.error('[receptionist] waitlist refused:', error.message)
      return { content: 'They could not be added to the waiting list. Call hand_over_to_colleague saying when they can come.', isError: true }
    }
    try {
      await ctx.onBooked(`He apuntado a la lista de espera para ${type.name}: ${preference}${hoursNote ? ` (solo se le ofrecen huecos ${hoursNote})` : ''}.`)
    } catch (err) {
      console.error('[receptionist] after waitlist:', (err as Error)?.message ?? err)
    }
    return { content: `On the waiting list for ${type.name} (${preference})${hoursText ? `; only a time ${hoursText} will be offered to them` : ''}. Tell them the clinic will let them know if a time that suits them frees up; do not promise one.`, isError: false }
  }
}

/**
 * cancel_appointment for one person in one reply: one of the visits the
 * prompt listed, named by when it is now (as a move names one), set to
 * cancelled. Only a visit still booked, and only when the row really changes
 * -- a colleague cancelling it a moment earlier must not run the clinic's
 * cancellation automations a second time (CancelStep.vue has the same
 * guard). A visit that has already started is not its to cancel either: the
 * prompt lists today's visits from midnight, so a patient writing at 18:00
 * about their 17:30 can name one, and what to do about a missed visit is a
 * person's call. What follows is what follows the reminder's "Cancelar"
 * button (afterUnattendedCancellation). Never a fee.
 *
 * Several visits in one reply, one call each: "quítalas también" about the
 * two visits left was answered with the first cancelled and the second
 * refused as "already cancelled a visit in this reply", handed over, and
 * left booked by the colleague who closed the handover (10 Dec 2026). The
 * same visit twice is still refused, as is one a call still running is
 * cancelling.
 */
export function cancelTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  const cancelling = new Set<string>()
  return async (input) => {
    const value = (input ?? {}) as { visit_on?: unknown; reason?: unknown }
    const wanted = typeof value.visit_on === 'string' ? value.visit_on.trim().replace('T', ' ') : ''
    const reason = isCancellationReason(value.reason) ? value.reason : null
    if (wanted && cancelling.has(wanted)) return { content: `The visit on ${wanted} is already cancelled in this reply. Tell them what was cancelled.`, isError: true }
    const visit = ctx.booked.appointments.find((a) => localStamp(a.startsAt, ctx.timeZone) === wanted) ?? null
    const patientId = ctx.person.patientId
    if (!visit || !patientId) {
      const theirs = ctx.booked.appointments.map((a) => localStamp(a.startsAt, ctx.timeZone)).join(', ')
      return { content: `They have no booked visit at ${wanted || '(no visit_on given)'}. Their visits: ${theirs || 'none'}. Do not say anything is cancelled.`, isError: true }
    }
    if (new Date(visit.startsAt).getTime() <= Date.now()) {
      return { content: 'That visit has already started, so it is not yours to cancel. Call hand_over_to_colleague saying which visit they mean; do not say it is cancelled.', isError: true }
    }
    if (atAnotherTeamsClinic(ctx.config, visit)) return { content: visitElsewhereRefusal(visit), isError: true }

    const writer = receptionistServiceClient(ctx.event) as unknown as Supa
    // Read before the change, so this one is not among the earlier ones.
    const notice = noticeHours(new Date(), visit.startsAt)
    const late = isNoticeWorthStating(notice)
    const priorLate = late ? await loadPriorChangeNotices(ctx, patientId) : []
    if (cancelling.has(wanted)) return { content: `The visit on ${wanted} is already cancelled in this reply. Tell them what was cancelled.`, isError: true }
    cancelling.add(wanted)
    const { data: changed, error } = await writer
      .from('appointments')
      .update({ status: 'cancelled', ...(reason ? { cancellation_reason: reason } : {}) } as never)
      .eq('id', visit.id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .select('id')
    if (error || !changed?.length) {
      cancelling.delete(wanted)
      console.error('[receptionist] cancellation refused:', error?.message ?? 'no row changed')
      return { content: 'That visit could not be cancelled: it may already have been cancelled or changed by a colleague. Do not say it is cancelled: call hand_over_to_colleague saying which visit they want cancelled.', isError: true }
    }

    const type = ctx.booked.types.find((t) => t.id === visit.typeId) ?? null
    const typeName = type?.name ?? null
    const firstVisit = isFirstVisitStage(type?.stage)
    // Another visit of theirs within a week of this one stands in for it:
    // "el lunes no puedo, me quedo con el jueves que ya tengo" was answered
    // with the Monday cancelled and two more times offered (28 Nov 2026).
    // So does one in the week after: asked whether they would rather keep
    // next week's than move this one (a move stays in its own week), the
    // yes is a cancellation with that one standing, whatever the gap.
    const cancelledAt = new Date(visit.startsAt).getTime()
    const nextWeek = weekStartOf(clinicDateOf(new Date(cancelledAt + KEPT_VISIT_WINDOW_MS), ctx.timeZone))
    const kept = ctx.booked.appointments
      .filter((a) => a.id !== visit.id && new Date(a.startsAt).getTime() > Date.now() && (Math.abs(new Date(a.startsAt).getTime() - cancelledAt) <= KEPT_VISIT_WINDOW_MS || weekStartOf(clinicDateOf(new Date(a.startsAt), ctx.timeZone)) === nextWeek))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0]
    const keeps = kept ? new Date(kept.startsAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone }) : null
    const keepsEs = kept && !firstVisit ? new Date(kept.startsAt).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone }) : null
    const asksWhy = asksWhyCancelledStage(type?.stage)
    ctx.cancelledInThisReply = { id: visit.id, firstVisit, asksWhy, keeps }
    // A change of theirs from now on: book_appointment and offer_times read
    // the count again in this same reply.
    ctx.changesWithoutComing = countWithChangeToday(ctx.changesWithoutComing ?? 0, ctx.changedToday === true)
    ctx.changedToday = true
    const atLimit = pastChangeLimit(ctx, 'book')
    const format = (locale: string) => new Date(visit.startsAt).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone })
    console.info(`[receptionist] cancelled appointment ${visit.id} (account ${ctx.accountId})`)
    if (reason === 'later' && firstVisit) await deferFirstVisit(writer, ctx.accountId, patientId)

    // Best-effort, as after a booking: the visit is cancelled either way.
    try {
      await ctx.onBooked(`He cancelado su ${typeName ?? 'cita'} del ${format('es-ES')}.${keepsEs ? ` Se queda con su cita del ${keepsEs}.` : ''}${late ? changeNoticeStaffNote(notice, priorLate) : ''}`)
    } catch (err) {
      console.error('[receptionist] after cancelling:', (err as Error)?.message ?? err)
    }
    await afterUnattendedCancellation(ctx.service, getRequestURL(ctx.event).origin, ctx.accountId, visit.id, patientId)

    // Gone from their visits for the rest of this reply too, so a new time
    // the same day can be booked once the one they cannot make is cancelled.
    ctx.booked.appointments = ctx.booked.appointments.filter((a) => a.id !== visit.id)
    const remaining = ctx.booked.appointments
      .map((a) => new Date(a.startsAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone }))
    return {
      content: [
        `Cancelled: ${typeName ?? 'their visit'}, ${format('en-GB')}. The time is free again. Tell them it is cancelled, with the day and time in words.`,
        // Before what to offer next, which the model otherwise lets crowd it out.
        // Ill, or an emergency: the rule is not said to them (2 Dec 2026, a
        // patient cancelling after a night of vomiting was told the session
        // would come out of her bono). The desk's note still has the notice.
        late ? (illOrEmergency(ctx.theirWords ?? []) ? ILL_OR_EMERGENCY_NOTE : changeNoticeNote(notice, priorLate, 'cancelled')) : '',
        keeps && !firstVisit
          ? keptVisitNote(keeps)
          : atLimit
            ? repeatChangeAfterCancelNote(ctx.changesWithoutComing)
            : afterCancellingNote(firstVisit ? 'first' : asksWhy ? 'report' : null, reason, Boolean(ctx.asksWhyCancelled), { today: clinicDateOf(new Date(visit.startsAt), ctx.timeZone) === clinicDateOf(new Date(), ctx.timeZone), canWriteBack: Boolean(ctx.conversation) }),
        remaining.length ? `They still have ${remaining.length === 1 ? 'a visit' : 'visits'} on ${remaining.join(' and ')}, which ${remaining.length === 1 ? 'stands' : 'stand'}.` : '',
      ].filter(Boolean).join(' '),
      isError: false,
    }
  }
}

/** How close another visit has to be to the cancelled one to stand in for it. */
const KEPT_VISIT_WINDOW_MS = 7 * 86400_000

/** What the model is told once a visit is cancelled while another, close to it, stands. */
export function keptVisitNote(keeps: string): string {
  return `Their visit on ${keeps} stands and is their next one, in place of this. Do not offer new times: tell them this one is cancelled and the ${keeps.split(',')[0]} one stays. Offer another time only if they asked for one as well. If they asked to cancel that one too, it does not stay: cancel it as well with cancel_appointment.`
}

/**
 * What the model is told to say once a visit is cancelled. A first visit
 * cancelled is a new patient lost unless something brings them back: of 14
 * the receptionist cancelled by 15 Nov 2026, one had booked again, and
 * nearly every reply ended "escríbenos cuando quieras" -- which nobody did.
 */
function afterCancellingNote(stage: 'first' | 'report' | null, reason: CancellationReason | null, asksWhy: boolean, opts: { today: boolean; canWriteBack: boolean }): string {
  const firstVisit = stage !== null
  const which = stage === 'report' ? 'REPORT visit (where the chiropractor explains the results and the plan)' : 'FIRST visit'
  // What a cancellation is answered with unless they have said they want no
  // time now: two real times in the same message. "Escríbenos cuando quieras"
  // was the answer to 34 of 48, and 5 of those people booked again.
  const offer = `In this same reply offer two free times for a new visit of the same type -- from that type's own list under Booking, or find_free_times -- on ${opts.today ? 'another day (never today again)' : 'another day than the one cancelled'}, one this week or next and one the week after when there are, at about the same time of day as the one cancelled, and call offer_times with them. Never end with "escríbenos cuando quieras" or "cuando sepas qué día".`
  const later = opts.canWriteBack
    ? 'If they have said they are away, ill or busy with no date to come back to, do not offer times: ask which day you should write to them to find a new one ("¿Te escribo yo el lunes 30 y lo vemos?"), and once a day is settled call write_back_on -- unless they have said they will write themselves: then say that is fine.'
    : 'If they have said they are away, ill or busy with no date to come back to, do not offer times: ask them roughly when they expect to be able to come.'
  if (!firstVisit) {
    if (reason === 'feeling_better' || reason === 'price') return 'Thank them briefly, and say they can write whenever they want to come.'
    if (reason === 'later') return later.replace('If they have said they are away, ill or busy with no date to come back to, do not offer times: ', 'They will book later, so do not offer times now: ')
    return `${offer} ${later}`
  }
  if (!reason && !asksWhy) return `This was their ${which} and they did not say why: ask them, in one short friendly sentence, why they cannot come. Do not offer times yet, and never close with "escríbenos cuando quieras".`
  if (!reason) return `This was their ${which} and they did not say why: call ask_why_cancelled now, then write the reply -- cancelled, with the day and time, and one short friendly question asking why. Do not list reasons yourself and do not offer times yet.`
  if (reason === 'another_time' || reason === 'unforeseen' || reason === 'other') return `${offer} ${later}`
  if (reason === 'later') return 'They will book later: tell them the clinic will write to them in a few weeks to find a time. Do not offer times now.'
  return 'Thank them briefly, and say they can write whenever they want to come.'
}

/**
 * The visit of theirs cancelled most recently -- in this reply, or by anyone
 * in the last fortnight (lastCancelledVisit, cancellationReasons.ts).
 */
async function lastCancelledVisit(ctx: BookingContext): Promise<{ id: string; firstVisit: boolean; asksWhy?: boolean } | null> {
  if (ctx.cancelledInThisReply) return ctx.cancelledInThisReply
  return ctx.person.patientId ? findLastCancelledVisit(ctx.service, ctx.accountId, ctx.person.patientId) : null
}

/**
 * ask_why_cancelled: only after a first visit of theirs was cancelled. What
 * it changes is how the reply is sent: runReceptionistModel marks the run
 * when this succeeds, and the caller sends the reasons with it.
 */
export function askWhyCancelledTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  return async () => {
    const last = await lastCancelledVisit(ctx)
    if (!last?.firstVisit && !last?.asksWhy) return { content: 'There is no cancelled first or report visit of theirs to ask about. Do not ask why; just answer them.', isError: true }
    return { content: 'The reasons will go with your reply as a list they can tap. Write the reply: that it is cancelled, with the day and time, and one short friendly question asking why. Do not write the reasons out.', isError: false }
  }
}

/** record_cancellation_reason: on the visit of theirs cancelled most recently. */
export function cancellationReasonTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  let used = false
  return async (input) => {
    if (used) return { content: 'Already recorded in this reply.', isError: false }
    const reason = (input as { reason?: unknown } | null)?.reason
    if (!isCancellationReason(reason)) return { content: `reason must be one of: ${CANCELLATION_REASONS.join(', ')}.`, isError: true }
    const patientId = ctx.person.patientId
    const last = await lastCancelledVisit(ctx)
    if (!last || !patientId) return { content: 'They have no recently cancelled visit to record a reason for. Just answer them.', isError: true }
    used = true
    await recordCancellationReason(receptionistServiceClient(ctx.event), ctx.accountId, patientId, last, reason)
    const next: Record<CancellationReason, string> = {
      another_time: last.firstVisit ? 'Recorded. Now offer two free times for a new first visit, calling offer_times with them.' : 'Recorded. Now offer two free times for a new visit, calling offer_times with them.',
      later: 'Recorded. Tell them the clinic will write to them in a few weeks to find a time. Do not offer times now.',
      feeling_better: 'Recorded. Say you are glad, and that they can write whenever they need.',
      unforeseen: 'Recorded. Thank them in a few words and, in this same reply, offer two free times for a new visit of the same type on another day, calling offer_times with them -- unless they said they do not know when they can come: then ask which day you should write to them.',
      price: 'Recorded. Thank them briefly. Do not argue about the price or offer a discount.',
      other: 'Recorded. Thank them in a few words and, in this same reply, offer two free times for a new visit of the same type on another day, calling offer_times with them -- unless they said they do not want another time now.',
    }
    return { content: next[reason], isError: false }
  }
}

/**
 * The notice of each earlier change of theirs under a week before the visit
 * (priorChangeNotices), from the audit trail -- theirs, whoever made the
 * change. Empty when it cannot be read: a rule said to someone it does not
 * apply to is worse than one not said.
 */
async function loadPriorChangeNotices(ctx: BookingContext, patientId: string): Promise<number[]> {
  try {
    const since = new Date(Date.now() - LATE_NOTICE_WINDOW_DAYS * DAY_MS).toISOString()
    const { data: logs, error } = await ctx.service
      .from('audit_logs')
      .select('entity_id, created_at, changes')
      .eq('account_id', ctx.accountId)
      .eq('entity_type', 'appointment')
      .eq('patient_id', patientId)
      .eq('action', 'updated')
      .gt('created_at', since)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw new Error(error.message)
    const rows = ((logs ?? []) as { entity_id: string; created_at: string; changes: LateChangeRow['changes'] }[]).filter((l) => l.changes?.starts_at || l.changes?.status?.to === 'cancelled')
    if (!rows.length) return []
    const { data: visits } = await ctx.service.from('appointments').select('id, starts_at').eq('account_id', ctx.accountId).in('id', [...new Set(rows.map((r) => r.entity_id))])
    const startOf = new Map(((visits ?? []) as { id: string; starts_at: string }[]).map((v) => [v.id, v.starts_at]))
    return priorChangeNotices(rows.map((r) => ({ at: r.created_at, changes: r.changes, startsAt: startOf.get(r.entity_id) ?? null })), ctx.timeZone)
  } catch (err) {
    console.error('[receptionist] could not read earlier short-notice changes:', (err as Error)?.message ?? err)
    return []
  }
}

/**
 * offer_times: the times of this reply, to go under it as buttons, held for
 * a few minutes so the same minute is not offered to somebody else while
 * this person decides -- and resolved into an offer the code can book from
 * (OfferDraft): what the times are for, and who each is free with now.
 *
 * An offer to the person writing, for a type named or a visit named to move,
 * is checked against the diary here, by the same reading book_appointment
 * uses. A time that is not free is not offered; the model is told which, and
 * who each of the rest is with, so its words say what will be booked. On 23
 * Nov 2026 a move was offered as "with another chiropractor" from a
 * whole-team lookup and booked with the patient's own, because offering and
 * booking each worked out whose diary it was.
 *
 * Anything else -- for a child, with no type and no visit named -- goes out
 * as before and is the model's to book (`auto: false`).
 */
export function offerTimesTool(ctx: BookingContext, onOffered: (slots: OfferedSlot[], offer: OfferDraft | null) => void): (input: unknown, hints?: OfferHints) => Promise<ToolResult> {
  return async (input, hints = {}) => {
    const value = (input ?? {}) as { times?: unknown; appointment_type?: unknown; move_visit_on?: unknown; for_name?: unknown }
    const today = clinicDateOf(new Date(), ctx.timeZone)
    let asked = cleanSlots(value.times, Math.min(MAX_SLOTS_TO_TAP, Math.max(1, ctx.config.slotsPerReply))).filter((slot) => slot.date >= today && wallClockToUtc(slot.date, slot.time, ctx.timeZone) > Date.now())
    if (!asked.length) return { content: 'No valid times were given: each needs date as YYYY-MM-DD and time as HH:MM, in the future. Offer the times in words only, or call it again.', isError: true }
    // Cancelled one visit and keeping another that week: nothing to offer,
    // unless they asked for another time too -- then the second call goes.
    const keeps = ctx.cancelledInThisReply?.keeps
    if (keeps && !ctx.cancelledInThisReply?.firstVisit && !ctx.offerAfterKeptRefused) {
      ctx.offerAfterKeptRefused = true
      return { content: `Not offered: their visit on ${keeps} stands in place of the one cancelled. Tell them it is cancelled and that one stays, and offer nothing. Only if they asked in so many words for another time as well, call offer_times again.`, isError: true }
    }

    const forOther = (typeof value.for_name === 'string' && value.for_name.trim() !== '') || Boolean(hints.forName)
    const moveOn = typeof value.move_visit_on === 'string' ? value.move_visit_on.trim().replace('T', ' ') : ''
    const theirWords = ctx.theirWords ?? []
    // They pressed «Cambiar cita» and wrote that they will go to another
    // visit they already have: cancel, offer nothing -- as cancel_appointment
    // already says when no button was pressed (keptVisitNote). Offered two
    // more times instead (2 Dec 2026). Once: a second call is theirs to make.
    const ownStamps = ctx.booked.appointments.map((a) => localStamp(a.startsAt, ctx.timeZone))
    const keepsInstead = !forOther && !ctx.offerAfterKeptRefused ? keepsOtherVisit(theirWords, ownStamps.map((stamp) => ({ stamp })), moveOn || null) : null
    if (keepsInstead) {
      ctx.offerAfterKeptRefused = true
      return { content: `Not offered: they wrote that they will keep their visit on ${keepsInstead}. ${moveOn ? `Cancel the one on ${moveOn} with cancel_appointment` : 'Cancel the visit they cannot come to with cancel_appointment'} and offer nothing: tell them it is cancelled and the one on ${keepsInstead} stays. Only if they asked in so many words for another time as well, call offer_times again.`, isError: true }
    }
    // Their own visit, changed too often without them coming: no times to
    // tap, since book_appointment would refuse whichever they chose.
    if (!forOther && pastChangeLimit(ctx, moveOn ? 'move' : 'book')) {
      // Only for a day that can be booked. Asked for the 26th or 27th, both
      // closed, a patient was told her visit had been changed twice and her
      // place could not be guaranteed, and answered that "la IA se ha
      // rallado" (2 Dec 2026). The days they named come first.
      const theirDays = [...new Set(theirWords.flatMap((words) => daysNamed(words, today)))].filter((date) => date >= today).slice(0, 3)
      if (theirDays.length) {
        const movingType = moveOn ? ctx.booked.types.find((t) => t.id === ctx.booked.appointments.find((a) => localStamp(a.startsAt, ctx.timeZone) === moveOn)?.typeId) : undefined
        const forTypes = movingType ? [movingType] : ctx.types.length ? ctx.types : ctx.booked.types
        const open = forTypes.length ? (await Promise.all(theirDays.map((date) => anythingFreeOn(ctx, forTypes, date)))).some(Boolean) : true
        if (!open) {
          const days = theirDays.map((date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })).join(' or ')
          return { content: `Not offered. Nothing can be booked on ${days}, the day${theirDays.length === 1 ? '' : 's'} they asked for: the clinic is closed or full. Tell them so in one short sentence and ask which other day would suit them. Say nothing yet about their visit having been changed before: that is only for when they ask for a day that can be booked.`, isError: true }
        }
      }
      return { content: repeatChangeOfferRefusal(ctx.changesWithoutComing!), isError: true }
    }
    const typeNamed = typeof value.appointment_type === 'string' && value.appointment_type.trim() !== ''
    let moving: BookedAppointment | null = null
    if (moveOn && !forOther) {
      moving = ctx.booked.appointments.find((a) => localStamp(a.startsAt, ctx.timeZone) === moveOn) ?? null
      if (!moving) {
        const theirs = ctx.booked.appointments.map((a) => localStamp(a.startsAt, ctx.timeZone)).join(', ')
        return { content: `They have no booked visit at ${moveOn}. Their visits: ${theirs || 'none'}. Call it again with the right move_visit_on, or without it for a new visit.`, isError: true }
      }
      if (visitHasStarted(moving.startsAt, Date.now())) {
        return { content: pastVisitMoveRefusal(moveOn, ctx.booked.types.find((t) => t.id === moving!.typeId)?.name ?? null), isError: true }
      }
    }
    // Where each time is: the visit's own clinic for a move, else the one
    // named beside it.
    const clinicOf = new Map<string, { id: string; name: string | null }>()
    const namedClinics = clinicsNamed(value.times)
    for (const slot of asked) {
      const where = await clinicForCall(ctx.service, ctx.accountId, ctx.config, moving ? null : namedClinics.get(`${slot.date} ${slot.time}`), moving)
      if ('error' in where) return { content: where.error, isError: true }
      if (where.clinic) clinicOf.set(`${slot.date} ${slot.time}`, where.clinic)
    }
    // As long as the longest visit these could be: the type named, else
    // the visit they have, else the longest it may book.
    const named = findTypeByName([...ctx.types, ...ctx.booked.types], value.appointment_type)
    const type = moving ? ctx.booked.types.find((t) => t.id === moving!.typeId) : typeNamed ? findTypeByName(ctx.types, value.appointment_type) : undefined

    // Never on a day they already have another visit of their own. Offered
    // Monday 14 to move a visit, a patient already had another that Monday at
    // 17:45 (8 Dec 2026). book_appointment refuses those days anyway.
    let ownDayDropped: OfferedSlot[] = []
    if (!forOther) {
      const otherDays = new Set(ctx.booked.appointments.filter((a) => a !== moving).map((a) => clinicDateOf(new Date(a.startsAt), ctx.timeZone)))
      ownDayDropped = asked.filter((slot) => otherDays.has(slot.date))
      asked = asked.filter((slot) => !otherDays.has(slot.date))
      if (!asked.length) {
        return { content: `Not offered: they already have a visit of their own on ${ownDayDropped.map((slot) => slot.date).join(', ')}, and two of their visits never go on one day. Offer times on other days.`, isError: true }
      }
    }
    // A move stays in its own week. With a visit this Wednesday and the next,
    // someone who could not make this one and turned down Thursday was
    // offered next week -- two visits in that week and none in this one --
    // where the clinic would ask whether they keep next week's instead
    // (19 Dec 2026). A day they named themselves is theirs to have.
    let weekDropped: OfferedSlot[] = []
    if (moveOn && !forOther) {
      const others = visitsInOtherWeeks(ctx.booked.appointments.map((a) => localStamp(a.startsAt, ctx.timeZone)), moveOn)
      const named = new Set(theirWords.flatMap((words) => daysNamed(words, today)))
      const inBookedWeek = (slot: OfferedSlot) => !named.has(slot.date) && visitInWeekOf(slot.date, others) !== null
      weekDropped = asked.filter(inBookedWeek)
      asked = asked.filter((slot) => !inBookedWeek(slot))
      if (!asked.length) {
        const keep = visitToKeep(moveOn, weekDropped.map((slot) => visitInWeekOf(slot.date, others)!))!
        return { content: bookedWeekRefusal(moveOn, keep), isError: true }
      }
    }
    // They missed a visit and have another ahead: that one is said first
    // (24 Dec 2026). Once: a second call is because they want to come sooner.
    if (!moveOn && !forOther && !ctx.missedVisitRefused && saysTheyMissedIt(theirWords)) {
      const ahead = ownStamps.filter((stamp) => stamp > localStamp(new Date().toISOString(), ctx.timeZone)).sort()[0]
      if (ahead) {
        ctx.missedVisitRefused = true
        return { content: `Not offered: they missed a visit, and they already have the next one on ${pairLabel({ date: ahead.slice(0, 10), time: ahead.slice(11, 16) })}. Tell them that one first, with its day and time, and offer nothing else yet: ask at most whether they would rather come sooner. Only if they have already asked to come sooner, call offer_times again.`, isError: true }
      }
    }
    // The part of the day they nearly always come, unless they asked for a
    // time or a part of the day themselves. Once a reply: with nothing in
    // their part, the second call goes, and they are told so.
    const usualPart = forOther ? null : ctx.usualPartOfDay ?? null
    if (usualPart && !ctx.partOfDayRefused && !asksPartOfDay(theirWords) && !askedTimes(theirWords, today).length && asked.every((slot) => partOfDayOf(slot.time) !== usualPart)) {
      ctx.partOfDayRefused = true
      return { content: partOfDayRefusal(usualPart), isError: true }
    }
    // Over before they start work: "trabajo a partir de las 13" is a
    // morning, and was offered an afternoon (4 Dec 2026); someone who starts
    // at 14:00 was offered 13:30 (11 Dec).
    const workAt = forOther ? null : startsWorkAt(theirWords)
    let workDropped: OfferedSlot[] = []
    if (workAt) {
      const minutes = named?.durationMinutes ?? type?.durationMinutes ?? 30
      workDropped = asked.filter((slot) => !endsBeforeWork(slot.time, minutes, workAt))
      asked = asked.filter((slot) => endsBeforeWork(slot.time, minutes, workAt))
      if (!asked.length) {
        return { content: `Not offered: they start work at ${workAt}, so only a visit over well before then suits them -- a morning time, ending by half an hour before ${workAt}. None of these is. Look for times like that and offer those.`, isError: true }
      }
    }

    const asGiven: StoredOfferSlot[] = asked.map((slot) => {
      const clinic = clinicOf.get(`${slot.date} ${slot.time}`)
      return clinic?.name ? { ...slot, clinicId: clinic.id, clinicName: clinic.name } : slot
    })
    let slots: StoredOfferSlot[] = asGiven
    let offer: OfferDraft = { slots: asGiven, typeName: named?.name ?? null, moveVisitOn: null, pinned: false, anyChiropractor: false, auto: false }
    let dropped: OfferedSlot[] = []
    // What they asked for in so many words, said first (askedTimeLine).
    let askedLine = ''
    if (type && !forOther) {
      try {
        // Whose diary, exactly as book_appointment works it out.
        let own = ctx.practitionerIds
        if (own && type.practitionerIds?.length && !own.some((id) => type.practitionerIds!.includes(id))) own = null
        const anyone = hints.anyChiropractor === true && !moving
        if (anyone) own = null
        // A first visit moves to whoever is free first, its own chiropractor
        // first at the same time (movesWithAnyone).
        const firstVisitMove = Boolean(moving) && movesWithAnyone(type)
        if (moving?.practitionerId) own = firstVisitMove ? null : [moving.practitionerId]
        let pinned = anyone
        // Whose place, for a type seen by whoever is on duty (freeWith).
        let onDutyWith = firstVisitMove ? null : (moving?.practitionerId ?? null)
        const askedFor = (!moving || firstVisitMove) && typeof hints.chiropractor === 'string' ? hints.chiropractor.trim() : ''
        if (askedFor) {
          const found = await findChiropractor(ctx.service, ctx.accountId, askedFor)
          // The first visit's own chiropractor is already first in line:
          // pinning to her is what kept the move from anyone else.
          if (!('error' in found) && !(firstVisitMove && found.id === moving?.practitionerId)) {
            own = [found.id]
            pinned = true
            onDutyWith = found.id
          }
        }
        // Pinned to another chiropractor, a first visit's own is not put first.
        const candidates = await candidatePractitioners(ctx, firstVisitMove && pinned ? null : moving, own)
        const cache: DiaryCache = new Map()
        const typeThere = typeForItsClinic(type, moving)
        const unclear: string[] = []
        const free: StoredOfferSlot[] = []
        for (const slot of asked) {
          const clinic = clinicOf.get(`${slot.date} ${slot.time}`)
          const with_ = await freeWith(atOneClinic(ctx, clinic?.id), typeThere, slot.date, slot.time, candidates, cache, onDutyWith)
          // Several clinics and none said: free at more than one, it has to be.
          if (with_?.clinicName && !clinic) {
            const names = await clinicsFreeAt(ctx, typeThere, slot.date, slot.time, candidates, cache, onDutyWith)
            if (names.length > 1) unclear.push(`${slot.date} ${slot.time} (${names.join(', ')})`)
          }
          if (with_) free.push({ ...slot, practitionerId: with_.practitionerId, ...(with_.clinicName ? { clinicId: with_.clinicId, clinicName: with_.clinicName } : {}) })
          else dropped.push(slot)
        }
        if (unclear.length) {
          return { content: `Not offered: free at more than one clinic: ${unclear.join('; ')}. Call offer_times again with clinic on each time -- the one they want; if they have not said, ask which clinic suits them instead of offering.`, isError: true }
        }
        if (!free.length) {
          return { content: `None of those times is free${moving && !firstVisitMove ? ' with the chiropractor of the visit being moved, and a move stays with them' : ''} for ${type.name}. Do not offer them: look at the Booking list or call find_free_times again, and offer times that are listed.`, isError: true }
        }
        // An exact day and time they asked for: whether it is free comes
        // first, and a free one is offered. Asked for Friday 11 at 18:30 or
        // 19:00, a lead was offered the 15th and the 17th without a word
        // about the 11th, and the desk gave them the 11th at 19:00, which was
        // free (4 Dec 2026); "a las 18h" was answered with 18:30 and 19:00
        // and nothing about 18:00 (6 Dec).
        const pairs = askedPairs(askedTimes(theirWords, today, { sameTimeAs: moveOn ? moveOn.slice(11, 16) : null }), free.map((slot) => slot.date))
          .filter((pair) => wallClockToUtc(pair.date, pair.time, ctx.timeZone) > Date.now() && (!workAt || endsBeforeWork(pair.time, type.durationMinutes || 30, workAt)))
        if (pairs.length) {
          // Asked about the clinic these are at, when they are all at one.
          const at = new Set(free.map((slot) => slot.clinicId ?? null))
          const onlyClinic = at.size === 1 ? [...at][0] : null
          const isOffered = (pair: { date: string; time: string }) => free.some((slot) => slot.date === pair.date && slot.time === pair.time)
          const freeAsked: { date: string; time: string }[] = []
          const takenAsked: { date: string; time: string }[] = []
          for (const pair of pairs.filter((p) => !isOffered(p))) {
            if (await freeWith(atOneClinic(ctx, onlyClinic), typeThere, pair.date, pair.time, candidates, cache, onDutyWith)) freeAsked.push(pair)
            else takenAsked.push(pair)
          }
          if (freeAsked.length && !ctx.askedTimeRefused) {
            ctx.askedTimeRefused = true
            return { content: `Not offered: they asked for ${freeAsked.map(pairLabel).join(' or ')}, and ${freeAsked.length === 1 ? 'it is' : 'those are'} free. Call offer_times again with ${freeAsked.length === 1 ? 'that time' : 'those times'} first, and begin the reply by saying so ("el viernes 11 a las 19:00 lo tengo libre").`, isError: true }
          }
          const inOffer = pairs.filter(isOffered)
          if (inOffer.length) askedLine += ` They asked for ${inOffer.map(pairLabel).join(' or ')}: free, and among these -- say that first.`
          if (takenAsked.length) askedLine += ` They asked for ${takenAsked.map(pairLabel).join(' or ')}: not free. Begin the reply by saying so in a few words, then offer these.`
        }
        // "Lunes o viernes por la mañana", offered an afternoon and a
        // Wednesday after looking as far as that Friday (20 Dec 2026); "un
        // martes a partir del mediodía", offered two at 11:30 (23 Dec). The
        // weeks ahead are looked at here for what they asked.
        const weekdays = ctx.weekdaysRefused ? [] : weekdaysAsked(theirWords)
        if (weekdays.length) {
          const part = asksPartOfDay(theirWords)
          const wanted = Math.min(2, asked.length)
          if (free.filter((slot) => fitsAsked(slot, weekdays, part)).length < wanted) {
            const place = free.every((slot) => slot.clinicId === free[0]!.clinicId) ? free[0]!.clinicId : null
            const ahead = await loadReceptionistCalendar(ctx.service, ctx.accountId, configAtClinic(ctx.config, place ?? undefined), [typeThere], new Date(), { from: new Date(), days: ASKED_WEEKDAYS_AHEAD, maxTimesPerList: 400 }, candidates.length ? candidates : own, ctx.conversation?.key ?? null, onDutyWith)
            const fitting = (ahead.availability?.groups ?? []).flatMap((group) => group.days.flatMap((day) => day.times.map((time) => ({ date: day.date, time: time.replace(/\*+$/, '') })))).filter((slot) => fitsAsked(slot, weekdays, part))
              // A move stays out of the weeks that have a visit of theirs, as above.
              .filter((slot) => !moveOn || !visitInWeekOf(slot.date, visitsInOtherWeeks(ownStamps, moveOn)))
            // One a day, so that two are two days to choose from.
            const oneADay = [...new Map(fitting.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).map((slot) => [slot.date, slot])).values()].reverse().slice(0, 4)
            if (oneADay.length) {
              ctx.weekdaysRefused = true
              return { content: `Not offered: they asked for ${weekdays.map((d) => WEEKDAY_NAMES[d]).join(' or ')}${part ? ` in the ${part}` : ''}, and there is something free that fits: ${oneADay.map((slot) => `${slot.date} ${slot.time}`).join(', ')}. Call offer_times again with the earliest of those that suit them, even if they are some weeks away, and say in a few words why if they are. Offer another day only if they prefer to come sooner.`, isError: true }
            }
            askedLine += ` They asked for ${weekdays.map((d) => WEEKDAY_NAMES[d]).join(' or ')}${part ? ` in the ${part}` : ''}: nothing fits in the next ${ASKED_WEEKDAYS_AHEAD} days. Say so first, then offer these.`
          }
        }
        // A new visit, with nothing said about when: the first free times.
        // "Para pedir una cita" was offered the 12th and 13th of January
        // with three times free in the week of the 4th (30 Dec 2026). Not
        // for somebody with a visit ahead, whose next one goes after it.
        const oneClinic = free.every((slot) => slot.clinicId === free[0]!.clinicId)
        if (!moving && !ctx.lateOfferRefused && oneClinic && !ctx.booked.appointments.length && !saysWhen(theirWords, today)) {
          const daysBefore = Math.round((Date.parse(firstDayOf(free)) - Date.parse(today)) / 86_400_000)
          if (daysBefore > LATE_OFFER_DAYS) {
            const before = await loadReceptionistCalendar(ctx.service, ctx.accountId, configAtClinic(ctx.config, free[0]!.clinicId ?? undefined), [typeThere], new Date(), { from: new Date(), days: Math.min(daysBefore, ASKED_WEEKDAYS_AHEAD), maxTimesPerList: 400 }, candidates.length ? candidates : own, ctx.conversation?.key ?? null, onDutyWith)
            const earlier = (before.availability?.groups ?? []).flatMap((group) => group.days.flatMap((day) => day.times.map((time) => ({ date: day.date, time: time.replace(/\*+$/, '') }))))
            const skipped = earlierTimesSkipped(free, earlier, asksPartOfDay(theirWords) ?? usualPart)
            if (skipped.length) {
              ctx.lateOfferRefused = true
              return { content: lateOfferRefusal(skipped), isError: true }
            }
          }
        }
        const { data: team } = await ctx.service.from('team_members').select('id, full_name').in('id', [...new Set(free.map((slot) => slot.practitionerId).filter((id): id is string => Boolean(id)))])
        const nameOf = new Map(((team ?? []) as { id: string; full_name: string | null }[]).map((m) => [m.id, m.full_name]))
        slots = free.map((slot) => ({ ...slot, practitionerName: (slot.practitionerId && nameOf.get(slot.practitionerId)) || null }))
        offer = { slots, typeName: moving ? null : type.name, moveVisitOn: moving ? moveOn : null, pinned, anyChiropractor: anyone, auto: true }
      } catch (err) {
        // The diary could not be read: offered as the model gave them, and
        // the model's to book, as before any of this.
        console.error('[receptionist] could not check the offered times:', (err as Error)?.message ?? err)
        slots = asGiven
        dropped = []
        offer = { slots: asGiven, typeName: named?.name ?? null, moveVisitOn: null, pinned: false, anyChiropractor: false, auto: false }
      }
    }
    // A new visit of a type that asks for a deposit: said with the offer, so
    // accepting a time is accepting the deposit too (book_appointment asks
    // first otherwise). A move keeps the visit, and its deposit, as they are.
    const depositType = moving ? null : (type ?? named)
    if (depositType?.deposit) offer = { ...offer, deposit: depositType.deposit }
    onOffered(slots.map(({ date, time }) => ({ date, time })), offer)
    if (ctx.conversation) {
      const minutes = named?.durationMinutes ?? type?.durationMinutes ?? Math.max(30, ...[...ctx.booked.types, ...ctx.types].map((t) => t.durationMinutes || 0))
      const expires = new Date(Date.now() + SLOT_HOLD_MINUTES * 60_000).toISOString()
      const rows = slots.map((slot) => {
        const start = wallClockToUtc(slot.date, slot.time, ctx.timeZone)
        return { account_id: ctx.accountId, conversation_key: ctx.conversation!.key, starts_at: new Date(start).toISOString(), ends_at: new Date(start + minutes * 60_000).toISOString(), expires_at: expires }
      })
      try {
        const writer = receptionistServiceClient(ctx.event) as any
        await writer.from('receptionist_slot_holds').delete().eq('account_id', ctx.accountId).eq('conversation_key', ctx.conversation.key)
        const { error } = await writer.from('receptionist_slot_holds').insert(rows)
        if (error) console.error('[receptionist] could not hold the offered times:', error.message)
      } catch (err) {
        console.error('[receptionist] could not hold the offered times:', (err as Error)?.message ?? err)
      }
    }
    const nobodyNamed = !slots.some((slot) => slot.practitionerName)
    const theyAre = slots.some((slot) => slot.practitionerName || slot.clinicName) ? ` They are: ${slots.map((slot) => `${slot.date} ${slot.time}${slot.practitionerName ? ` with ${slot.practitionerName}` : ''}${slot.clinicName ? ` at ${slot.clinicName}` : ''}`).join('; ')}.${nobodyNamed ? '' : ' If you say who a time is with, say exactly that.'}${slots.some((slot) => slot.clinicName) ? ' Say which clinic each one is at.' : ''}` : ''
    const withWhom = `${theyAre}${nobodyNamed && (type ?? named)?.onDuty ? ON_DUTY_OFFER_NOTE : ''}`
    const notFree = dropped.length ? ` Not offered, because ${dropped.length === 1 ? 'it is' : 'they are'} not free: ${dropped.map((slot) => `${slot.date} ${slot.time}`).join(', ')}. Do not name ${dropped.length === 1 ? 'it' : 'them'}.` : ''
    const ownDay = ownDayDropped.length ? ` Not offered, because they already have a visit that day: ${ownDayDropped.map((slot) => `${slot.date} ${slot.time}`).join(', ')}. Do not name ${ownDayDropped.length === 1 ? 'it' : 'them'}.` : ''
    const beforeWork = workDropped.length ? ` Not offered, because they start work at ${workAt}: ${workDropped.map((slot) => `${slot.date} ${slot.time}`).join(', ')}. Do not name ${workDropped.length === 1 ? 'it' : 'them'}.` : ''
    const bookedWeek = bookedWeekDroppedNote(weekDropped)
    const depositLine = depositType?.deposit ? ` ${depositOfferLine(depositType.name, depositType.deposit)}` : ''
    return { content: `These ${slots.length === 1 ? 'time goes' : `${slots.length} times go`} under your reply as buttons to tap, with "another day" after them.${withWhom}${notFree}${ownDay}${bookedWeek}${beforeWork}${askedLine}${depositLine} Write the reply: name the same times in words, and ask which they prefer. Do not say there are buttons.`, isError: false }
  }
}

/**
 * write_back_on: the clinic writes first on the day agreed
 * (receptionist_follow_ups, 'agreed'; sent by the handover job).
 */
export function writeBackTool(ctx: BookingContext): (input: unknown) => Promise<ToolResult> {
  return async (input) => {
    if (!ctx.conversation) return { content: 'You cannot arrange that here. Tell them they can write whenever they know.', isError: true }
    const partOfDay = (input as { part_of_day?: unknown } | null)?.part_of_day === 'afternoon' ? 'afternoon' : 'morning'
    const due = agreedDueAt((input as { date?: unknown } | null)?.date, new Date(), ctx.timeZone, 120, partOfDay)
    if (!due) return { content: 'date must be a day after today, within the next four months, as YYYY-MM-DD. Agree a day with them first, then call it again; do not promise to write yet.', isError: true }
    // Past WhatsApp's window the receptionist cannot write that day itself: a
    // colleague does, with a template, from the task the day brings
    // (agreedDayOutsideWindow). So that is what they are told, and what the
    // desk is told now, rather than "te escribo" from a receptionist that
    // then cannot.
    const byAPerson = agreedDayOutsideWindow(due, new Date(), ctx.conversation.channel)
    const writer = receptionistServiceClient(ctx.event) as any
    const key = { account_id: ctx.accountId, conversation_key: ctx.conversation.key, kind: 'agreed' }
    // One agreed day per conversation: a new one replaces the old.
    await writer.from('receptionist_follow_ups').update({ done_at: new Date().toISOString(), outcome: 'dropped' }).match(key).is('done_at', null)
    const { error } = await writer.from('receptionist_follow_ups').insert({ ...key, channel: ctx.conversation.channel, due_at: due.toISOString() })
    if (error) {
      console.error('[receptionist] could not record the day to write back:', error.message)
      return { content: 'It could not be arranged. Do not promise to write: tell them they can write whenever they know, and call hand_over_to_colleague saying which day they asked to be written to.', isError: true }
    }
    const when = due.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: ctx.timeZone })
    try {
      const day = `${due.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: ctx.timeZone })} por la ${partOfDay === 'afternoon' ? 'tarde' : 'mañana'}`
      await ctx.onBooked(byAPerson
        ? `Hemos quedado en escribirle el ${day} para buscarle cita. Ese día ya habrán pasado las 24 h de WhatsApp: te saldrá una tarea para escribirle tú, con una plantilla.`
        : `Le escribiré el ${day} para buscarle cita, como hemos quedado.`)
    } catch (err) {
      console.error('[receptionist] after agreeing a day to write:', (err as Error)?.message ?? err)
    }
    if (byAPerson) return { content: `Done: a colleague will write to them on ${when}, in the ${partOfDay}. Tell them so in one sentence -- "mi compañera te escribirá el …", with the day in words, never "te escribo yo" -- and that they can also write before if they know sooner. Do not offer times now.`, isError: false }
    return { content: `Done: the clinic will write to them on ${when}, in the ${partOfDay}. Tell them so in one sentence, with the day in words, and that they can also write before if they know sooner. Do not offer times now.`, isError: false }
  }
}

/** The clinic named beside each time of an offer_times call, by "YYYY-MM-DD HH:MM". */
function clinicsNamed(times: unknown): Map<string, string> {
  const out = new Map<string, string>()
  if (!Array.isArray(times)) return out
  for (const raw of times as { clinic?: unknown }[]) {
    const [slot] = cleanSlots([raw])
    if (slot && typeof raw?.clinic === 'string' && raw.clinic.trim() && !out.has(`${slot.date} ${slot.time}`)) out.set(`${slot.date} ${slot.time}`, raw.clinic)
  }
  return out
}

/** "YYYY-MM-DD HH:MM" on the clinic's clock. */
const localStamp = clinicStamp

async function candidatePractitioners(ctx: BookingContext, moving: BookedAppointment | null, own: string[] | null = ctx.practitionerIds): Promise<string[]> {
  const preferred = [moving?.practitionerId, ...(own ?? [])].filter((id): id is string => Boolean(id))
  if (own) return [...new Set(preferred)]
  const { data } = await ctx.service
    .from('team_members')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('is_practitioner', true)
    .eq('online_booking_enabled', true)
    .is('deleted_at', null)
    .order('created_at')
  return [...new Set([...preferred, ...((data ?? []) as { id: string }[]).map((m) => m.id)])]
}

/** The patient the visit is for; a lead is converted first, with the name and email they gave. */
async function ensurePatient(
  ctx: BookingContext,
  writer: Supa,
  practitionerId: string | null,
  given: { fullName: string | null; email: string | null; phone?: unknown },
): Promise<{ patientId: string; doNotContact?: boolean } | { error: string }> {
  let patientId: string | null = ctx.person.patientId
  if (!patientId && ctx.person.kind === 'lead') {
    const { data: lead } = await ctx.service
      .from('leads')
      .select('id, clinic_id, full_name, phone, email, source, patient_id')
      .eq('id', ctx.person.leadId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    const found = lead as { id: string; clinic_id: string | null; full_name: string; phone: string | null; email: string | null; source: string | null; patient_id: string | null } | null
    if (!found) return { error: 'This enquiry could not be found. Call hand_over_to_colleague.' }
    // What they told us in the conversation wins over the WhatsApp profile name.
    const l = { ...found, full_name: given.fullName ?? found.full_name, email: given.email ?? found.email }
    patientId = l.patient_id
    const { data: account } = await ctx.service.from('accounts').select('default_phone_country').eq('id', ctx.accountId).maybeSingle()
    const country = (account as { default_phone_country: string | null } | null)?.default_phone_country ?? 'ES'
    // Only a lead from the website chat or Messenger arrives with no number.
    // Booked without one, the new patient would never get a confirmation or a
    // reminder, so the number they gave is required, and kept on the lead.
    if (!patientId && !l.phone) {
      const raw = typeof given.phone === 'string' ? given.phone.trim() : ''
      if (!raw) return { error: 'Ask for their mobile number, then call again with it as phone. Do not say it is booked.' }
      const e164 = toE164Loose(raw, country)
      if (!e164 || e164.length < 8 || !leadPhoneAsContactNumber(e164, country)) return { error: `"${raw}" is not a mobile number. Ask for it again. Do not say it is booked.` }
      l.phone = e164
      await writer.from('leads').update({ phone: e164 } as never).eq('id', l.id).eq('account_id', ctx.accountId)
    }
    if (!patientId) {
      // Maybe already a patient: a person decides which record, never a guess.
      const likely = await findLikelyExistingPatients(ctx.service, ctx.accountId, l.phone, l.email)
      if (likely.length) {
        return { error: 'They may already be a patient here, so a colleague has to book this. Call hand_over_to_colleague saying the day, time and type they accepted; do not say it is booked.' }
      }
      const created = await createPatientFromLead(writer, ctx.accountId, l, {
        defaultPractitionerId: practitionerId,
        defaultCountry: country,
      })
      // The lead keeps the same name and email the patient record got.
      if (given.fullName || given.email) {
        await writer.from('leads').update({ ...(given.fullName ? { full_name: given.fullName } : {}), ...(given.email ? { email: given.email } : {}) } as never).eq('id', l.id).eq('account_id', ctx.accountId)
      }
      const claim = await claimConvertedLead(writer, ctx.accountId, l.id, created, { linked: false, source: l.source })
      patientId = claim.patientId
      if (claim.claimed) await automationEvent(ctx.service as any, ctx.accountId, { leadId: l.id }, 'lead.converted', getRequestURL(ctx.event).origin)
    }
  }
  if (!patientId) return { error: 'There is no patient to book for. Call hand_over_to_colleague.' }
  const { data: patient } = await ctx.service.from('patients').select('do_not_contact, is_minor').eq('id', patientId).maybeSingle()
  const p = patient as { do_not_contact: boolean | null; is_minor: boolean | null } | null
  if (!p) return { error: 'The patient could not be found. Call hand_over_to_colleague.' }
  if (p.is_minor) {
    return { error: 'This patient has to be booked by a colleague. Call hand_over_to_colleague saying the day, time and type they accepted; do not say it is booked.' }
  }
  // "Do not contact" stops what the clinic sends on its own -- confirmations,
  // reminders, campaigns -- not a booking the patient is asking for in this
  // conversation. It used to hand every one of them over, so a patient who
  // had only asked to stop the reminders could not book by writing in.
  return { patientId, doNotContact: !!p.do_not_contact }
}
