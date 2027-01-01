import { fromUsClock } from '~/utils/receptionistUsClinic'
import type Anthropic from '@anthropic-ai/sdk'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { findChiropractor, loadOneOffDays, loadReceptionistCalendar, type OfferedType, type ReceptionistConfig } from '~/server/utils/receptionist'
import { QUESTIONS_FIRST_NOTE, givesBeforeAsking } from '~/utils/receptionistQuestionsFirst'
import { oneOffDaysNote } from '~/utils/receptionistClinic'
import { availabilityLists, FREE_TIMES_MAX_DAYS, FREE_TIMES_MAX_TIMES, parseFreeTimesInput, type ReceptionistAvailability } from '~/utils/receptionistSlots'
import { clinicDateOf, clinicStamp, startOfLocalDate } from '~/utils/clinicClock'
import { briefingLeak } from '~/utils/receptionistGuard'
import { isNoReply, replyActed } from '~/utils/receptionistAutoReply'
import { FIXED_IN_CODE, draftBookingClaim, draftClaimNote, fixStyle, styleNote, styleProblems, withoutDraftClaim, type StyleContext } from '~/utils/receptionistStyle'
import { receptionistSystemBlocks, withTailBreakpoint, type ReceptionistPrompt } from '~/utils/receptionistPrompt'
import { clinicForCall, configAtClinic, typeForItsClinic } from '~/server/utils/receptionistClinics'
import { ADD_TO_WAITLIST, ASK_WHY_CANCELLED, BOOK_APPOINTMENT, CANCEL_APPOINTMENT, GIVE_VISIT_TO, OFFER_TIMES, RECORD_CANCELLATION_REASON, STOP_EARLIER_TIME_OFFERS, STOP_FOLLOW_UPS, WRITE_BACK_ON, type OfferDraft, type OfferHints } from '~/server/utils/receptionistBooking'
import type { OfferedSlot, SlotLanguage } from '~/utils/receptionistConversion'
import { confirmationInWords, confirmationIsPlain, depositWords, offerInWords, slotClock, withOfferLead, withoutRestartedParagraphs, withoutSelfCorrection, wordsMatchOffer, type BookedDetails } from '~/utils/receptionistOffers'
import { depositOfferNote, mentionsDeposit } from '~/utils/depositRelease'
import { findTypeByName, movesWithAnyone, namedByThem, typeForMove } from '~/utils/receptionistTypes'
import { cleanReply, clockTimes, misstatedVisitNote, misstatedVisitTime, offeredTimeCount, tooManyTimesNote, unbookedClaim, unbookedClaimNote } from '~/utils/receptionistHistory'
import { colleaguePromise, colleaguePromiseReason, handoverReasonSaysNothing, UNEXPLAINED_HANDOVER_REASON } from '~/utils/receptionistFollowThrough'
import { bareOnlyClaim, claimCovered, claimEndOnClosedDay, contradictingTimes, fullClaimNote, nextFreeNote, nextFreeTimes, noFreeTimeClaim, onlyClaimNote, onlyFreeTimeClaim, otherFreeTimes, skippedFreeTime, skippedNote, type FreeTimesSource } from '~/utils/receptionistFullClaims'
import { languageNote, languageProblem, theirLanguage } from '~/utils/receptionistLanguageCheck'
import { NO_TIME_SUITS_NOTE, REASON_TIMES_NOTE, REPEATED_OFFER_NOTE, closesWithWriteToUs, noTimeSuits, reasonAsksForTimes, rejectedTimesNote, rejectedTimesOfferedAgain, sameTimesAsLastOffer } from '~/utils/receptionistRepeatOffer'
import { shiftDate } from '~/utils/automationTriggerMatch'
import { callsTimeInvalid, declinedNote, declinesForDistanceOrMoney, impossibleTime, impossibleTimeNote, ownVisitsIn, ownVisitsNote } from '~/utils/receptionistAskedTimes'
import { bookedWeeksNote, visitsInOtherWeeks, weekStartOf } from '~/utils/receptionistHabits'
import { teamBackOnNote, withTeamBackOn, type TeamBackOn } from '~/utils/receptionistHandover'
import { bookedPriceNote, misstatedBookedPrice, withBookedPrice, type BookedPriceCheck } from '~/utils/receptionistBookedPrice'
import { ANNOUNCES_NO_TIMES_NOTE, CLOSED_DAY_NOTE, DENIED_FOR_THE_WEEK_NOTE, THEY_WILL_WRITE_NOTE, announcesNoTimes, closedDayAndNothingElse, deniesForTheWeek, noteToSelf, noteToSelfNote, offersToWrite, oneColleague, onlyTheirPractitioner, saysTheyWillWrite, teamGender, unansweredQuestion, unansweredQuestionNote, withRightWeek, withTeamGender, withoutClinicWord, withoutEmptyAnnouncement, withoutNotesToSelf, withoutOfferToWrite, withoutRepeats, wrongWeek, wrongWeekNote } from '~/utils/receptionistReplyChecks'

// How the receptionist talks to the model, for all three of its callers --
// lead drafts, patient drafts and "Try Alba" -- so they cannot drift apart.
//
// The prompt lists the free times for the next bookingWindowDays (14 by
// default): enough for most patients, who want this week or the next. A
// patient asking about December used to get "my colleague will confirm",
// because nothing past the list existed for the model. find_free_times lets
// it look up any dates up to a year ahead, on demand -- the calendar is not
// pasted whole into every reply, which would make every reply pay for it.

/** Tool rounds before the model has to answer with what it has. */
const MAX_TOOL_ROUNDS = 4

/**
 * The models the receptionist may run on, the default first. Which one is
 * NUXT_RECEPTIONIST_MODEL's, so moving between them is an environment change
 * and so is going back. Anything else falls back to the default rather than
 * sending a model id nobody has tried with these prompts.
 *
 * Sonnet 5 is the default. Haiku 5.5 is about a twentieth of the price and,
 * on 21 Nov 2026, did as well on tests/evals/receptionist (5 runs of each of
 * 18 cases) -- better on English and on handing over a worsening symptom.
 * On 14 Oct it did worse on 24 real replies; the three ways it failed are
 * eval cases now, and it passed them.
 */
export const RECEPTIONIST_MODELS = ['claude-sonnet-5', 'claude-haiku-5-5'] as const

/** The model the receptionist runs on now (RECEPTIONIST_MODELS). */
export function receptionistModelName(): string {
  const configured = String(useRuntimeConfig().receptionistModel ?? '').trim()
  return (RECEPTIONIST_MODELS as readonly string[]).includes(configured) ? configured : RECEPTIONIST_MODELS[0]
}

/**
 * The model a reply is tried on once more when the first came back with
 * nothing to send (runReceptionistModel): the same one, when the
 * receptionist runs on the cheaper model. Null when it runs on the default,
 * where a second try costs as much as fifteen of the other's.
 *
 * It was the default model, Sonnet, until 26 Dec 2026. The clinic's prompt is
 * cached per model, so that one retry paid to write it all again: $0.17 to
 * $0.27 each time, four times in five weeks, more than the whole day's
 * replies beside it. The same model has the prompt in its cache, and a second
 * try costs what a reply does.
 */
export function receptionistFallbackModel(): string | null {
  const model = receptionistModelName()
  return model === RECEPTIONIST_MODELS[0] ? null : model
}

const FIND_FREE_TIMES: Anthropic.Tool = {
  name: 'find_free_times',
  description:
    "Looks up the clinic's free appointment start times for specific dates, on the clinic's clock. Use it whenever the patient asks about a day the Booking list in your instructions does not cover. " +
    `Returns the free times per appointment type you can offer this person. At most ${FREE_TIMES_MAX_DAYS} days per call; for a wider range, look at the part the patient cares about first.`,
  input_schema: {
    type: 'object',
    properties: {
      from_date: { type: 'string', description: 'First date to look at, as YYYY-MM-DD.' },
      to_date: { type: 'string', description: `Last date, as YYYY-MM-DD, at most ${FREE_TIMES_MAX_DAYS - 1} days after from_date. Leave out to look at one day.` },
      appointment_type: { type: 'string', description: 'One of the appointment types you can offer, by its exact name. Leave out for all of them, and leave out when moving a visit (move_visit_on): the times are then for that visit\'s own type.' },
      move_visit_on: { type: 'string', description: 'When the times are to move a visit they already have: that visit\'s current day and time, as "YYYY-MM-DD HH:MM". The times are then for that visit\'s own type, never a first visit or an offer. A first visit being moved is looked up with the whole team; any other visit with its own chiropractor. Leave out for a new visit.' },
      for_name: {
        type: 'string',
        description: "When the visit is for one of their children, or an adult in their family listed in your instructions, rather than for them: that person's name. Their times are then with that person's own practitioner. Leave out for the person writing.",
      },
      any_chiropractor: {
        type: 'boolean',
        description: 'true to look at the whole team instead of their own chiropractor -- only when they are in a hurry and their own has nothing in the days they asked for. Leave out otherwise.',
      },
      chiropractor: {
        type: 'string',
        description: 'When they asked for one chiropractor by name ("con Natacha"): that name. The times are then only that chiropractor\'s; book them with the same chiropractor. Leave out otherwise -- and never just because a visit they have is with them.',
      },
      clinic: { type: 'string', description: 'Only when the clinic has several locations and they want one of them: its name, as the Booking list writes it. Leave out to look at all of them, and when moving a visit.' },
    },
    required: ['from_date'],
    additionalProperties: false,
  },
}

/** What one reply came to, and what writing it took. */
export interface ReceptionistRun {
  text: string
  refused: boolean
  handedOver: string | null
  toolUses: ReceptionistToolUse[]
  /** The checks in code that fired, in order (receptionist_reply_traces.checks). */
  checks: string[]
  /** Choices to send with the text: the reasons for cancelling (after ask_why_cancelled), or the times it offers (after offer_times, in `offeredSlots`). */
  choices: 'cancellation_reason' | 'times' | null
  /** The times offer_times was last called with, when the reply books nothing. */
  offeredSlots: OfferedSlot[]
  /** Those times as an offer the code can book from, to keep once the reply is sent (receptionist_offers). */
  offer?: OfferDraft | null
  /** What book_appointment booked or moved in this reply. */
  booked?: BookedDetails | null
  /** The model that wrote it, when it was not the one asked for (the fallback). */
  model?: string
  /** Written and booked by code, with no model asked (acceptOfferedTime). */
  inCode?: boolean
  /** cacheWriteTokens is both kinds of write; cacheWrite1hTokens the hour-long ones (clinic and role), which cost 2x input rather than 1.25x. */
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; cacheWrite1hTokens: number; rounds: number }
}

/** One tool call the model made while writing a reply. */
export interface ReceptionistToolUse {
  name: string
  input: Record<string, unknown>
  ok: boolean
  /** What the tool told the model when it refused (traceToolUses keeps only its kind). */
  error?: string
}

/**
 * find_free_times. `source` is what an answer listed, for reading a reply's
 * "nothing free" back against it (receptionistFullClaims.ts).
 */
export type FreeTimesLookup = (input: unknown) => Promise<{ content: string; isError: boolean; source?: FreeTimesSource; /** The next free times after dates with nothing free. */ next?: FreeTimesSource }>

/**
 * The free times a prompt lists, as a FreeTimesSource: from the clinic's
 * today through the booking window, for `freeTimes` on the reply.
 */
export function promptFreeTimes(calendar: { now: Date; timeZone: string; availability: ReceptionistAvailability | null }, bookingWindowDays: number): FreeTimesSource | null {
  if (!calendar.availability) return null
  const from = clinicDateOf(calendar.now, calendar.timeZone)
  const to = clinicDateOf(new Date(calendar.now.getTime() + bookingWindowDays * 86400000 - 1), calendar.timeZone)
  return { from, to, groups: calendar.availability.groups.map((group) => ({ days: group.days, truncatedAfter: group.truncatedAfter })) }
}

/**
 * Whose times find_free_times reads when for_name is given: a child or an
 * adult in the writer's family, by name -- their own practitioner and the
 * types they may have -- or what to say when the name is nobody's.
 */
export type FreeTimesForWhom = (name: string) => { practitionerIds: string[] | null; types: OfferedType[] } | { error: string }

/**
 * find_free_times for one person: the types they may be offered, read with
 * `calendarClient`, which must be the service role for the reason
 * loadReceptionistCalendar gives.
 */
export function freeTimesLookup(
  calendarClient: SupabaseClient<Database>,
  accountId: string,
  itsConfig: ReceptionistConfig,
  types: OfferedType[],
  timeZone: string,
  // The same narrowing as the prompt's list: a returning patient's own
  // practitioner(s), or null for anyone.
  practitionerIds: string[] | null = null,
  // for_name: someone in their family instead of the person writing.
  forWhom: FreeTimesForWhom | null = null,
  // The conversation the times are offered in (loadReceptionistCalendar's offeredTo).
  offeredTo?: string | null,
  // Their booked visits and those visits' types, for move_visit_on (typeForMove).
  booked: { appointments: { startsAt: string; typeId: string | null; practitionerId?: string | null; clinicId?: string | null; clinicName?: string | null }[]; types: OfferedType[] } | null = null,
  // Everything they wrote in the conversation, when known: a first visit
  // being moved stays with its chiropractor only if they named her (namedByThem).
  theirWords: string[] | null = null,
): FreeTimesLookup {
  return async (input) => {
    const now = new Date()
    const query = parseFreeTimesInput(input, clinicDateOf(now, timeZone))
    if ('error' in query) return { content: query.error, isError: true }

    const forName = typeof (input as { for_name?: unknown } | null)?.for_name === 'string' ? ((input as { for_name: string }).for_name).replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    // Their own chiropractor's diary, unless they are in a hurry and the
    // whole team's is asked for (BASE_BEHAVIOUR, 6 Nov 2026).
    const anyone = (input as { any_chiropractor?: unknown } | null)?.any_chiropractor === true
    let whose = { practitionerIds: anyone ? null : practitionerIds, types }
    if (forName) {
      const found = forWhom ? forWhom(forName) : { error: 'You cannot look up times for someone else here. Ask which days suit them and say your colleague will confirm.' }
      if ('error' in found) return { content: found.error, isError: true }
      whose = found
    }

    // Moving a visit they have: its own type, whatever was named (typeForMove).
    const moveOn = typeof (input as { move_visit_on?: unknown } | null)?.move_visit_on === 'string' ? (input as { move_visit_on: string }).move_visit_on.trim() : ''
    let moving: OfferedType | null = null
    // A first visit moves to whoever of the team is free first, with its
    // own chiropractor first at the same time (movesWithAnyone, 10 Dec 2026).
    let movingFrom: string | null = null
    let firstVisitMove = false
    let movingVisit: { clinicId?: string | null; clinicName?: string | null } | null = null
    if (moveOn) {
      if (forName) return { content: 'move_visit_on is only for a visit of the person writing. Leave it out when looking up times for someone else.', isError: true }
      const found = typeForMove(moveOn, booked?.appointments ?? [], booked?.types ?? [], timeZone, Date.now())
      if ('error' in found) return { content: found.error, isError: true }
      moving = found.type
      firstVisitMove = movesWithAnyone(moving)
      const wanted = moveOn.replace('T', ' ')
      const visit = booked?.appointments.find((a) => clinicStamp(a.startsAt, timeZone) === wanted) ?? null
      movingFrom = visit?.practitionerId ?? null
      movingVisit = visit
      if (visit) moving = typeForItsClinic(moving, visit)
      if (firstVisitMove) whose = { ...whose, practitionerIds: null }
    }

    // At the clinic they want, or the one of the visit being moved.
    const where = await clinicForCall(calendarClient, accountId, itsConfig, (input as { clinic?: unknown } | null)?.clinic, movingVisit)
    if ('error' in where) return { content: where.error, isError: true }
    const config = configAtClinic(itsConfig, where.clinic?.id)
    const atClinic = !moving && where.clinic?.name ? where.clinic.name : null

    const named = !moving && query.typeName ? findTypeByName(whose.types, query.typeName) : null
    let chosen = moving ? [moving] : query.typeName ? (named ? [named] : []) : whose.types
    if (chosen.length === 0) {
      return { content: `"${query.typeName}" is not a type you can offer${forName ? ` ${forName}` : ''}. Use one of: ${whose.types.map((type) => type.name).join(', ')}.`, isError: true }
    }

    // One chiropractor they asked for by name: only her times, and only the
    // types she does (20 Nov 2026, matchChiropractor).
    const asked = typeof (input as { chiropractor?: unknown } | null)?.chiropractor === 'string' ? ((input as { chiropractor: string }).chiropractor).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    let withWhom: string | null = null
    let askedId: string | null = null
    // The chiropractor of the first visit being moved, named by the model
    // and not by them, is not a request: the move is still anyone's.
    const unasked = async () => {
      if (!firstVisitMove || !movingFrom || theirWords === null) return false
      const found = await findChiropractor(calendarClient, accountId, asked)
      return !('error' in found) && found.id === movingFrom && !namedByThem(found.fullName, theirWords)
    }
    if (asked && !forName && !(await unasked())) {
      const found = await findChiropractor(calendarClient, accountId, asked)
      if ('error' in found) return { content: found.error, isError: true }
      const hers = chosen.filter((type) => !type.practitionerIds?.length || type.practitionerIds.includes(found.id))
      if (!hers.length) return { content: `${found.fullName} does not do ${chosen.map((type) => type.name).join(' or ')}. Tell them, and ask whether another chiropractor would do.`, isError: true }
      chosen = hers
      whose = { ...whose, practitionerIds: [found.id] }
      withWhom = found.fullName
      askedId = found.id
    }

    let calendar = await loadReceptionistCalendar(calendarClient, accountId, config, chosen, now, {
      from: startOfLocalDate(query.from, timeZone),
      days: query.days,
      maxTimesPerList: FREE_TIMES_MAX_TIMES,
    }, whose.practitionerIds, offeredTo, askedId ?? (moving && !firstVisitMove ? movingFrom : null))
    // Read once more before giving up: the same look-up, a moment earlier
    // in the same reply, had worked, and the second failing sent a parent
    // asking for two children's visits to a person at 22:20 (30 Nov 2026).
    if (!calendar.availability) {
      calendar = await loadReceptionistCalendar(calendarClient, accountId, config, chosen, now, {
        from: startOfLocalDate(query.from, timeZone),
        days: query.days,
        maxTimesPerList: FREE_TIMES_MAX_TIMES,
      }, whose.practitionerIds, offeredTo, askedId ?? (moving && !firstVisitMove ? movingFrom : null))
    }
    const span = `the ${query.days} day${query.days === 1 ? '' : 's'} from ${query.from}`
    // Nothing to compute from is mostly not a calendar that failed: it is
    // their own chiropractor not working any of those days (Monday, for one
    // who works Tuesday to Thursday), or one no longer booked online. Told
    // "the calendar could not be read", the model handed four patients to a
    // person in ten days, one of whom waited about a hundred hours (21 Nov -
    // 1 Dec 2026). Unasked-for narrowing is widened to the team, as the
    // prompt's own list already is (loadPatientCalendar); a chiropractor they
    // asked for, or the one a visit being moved stays with, is said plainly.
    let widened = false
    if (!calendar.availability && whose.practitionerIds && !withWhom && !moving) {
      const team = await loadReceptionistCalendar(calendarClient, accountId, config, chosen, now, {
        from: startOfLocalDate(query.from, timeZone),
        days: query.days,
        maxTimesPerList: FREE_TIMES_MAX_TIMES,
      }, null, offeredTo)
      if (team.availability) {
        calendar = team
        widened = true
      }
    }
    // Asked for somebody nobody can ask for: whoever is on duty sees them.
    const nobodyAsked = askedId ? chosen.filter((type) => type.onDuty && !type.onDutyChoice).map((type) => type.name) : []
    const nobodyAskedNote = nobodyAsked.length ? ` ${nobodyAsked.join(' and ')} ${nobodyAsked.length === 1 ? 'is' : 'are'} seen by whoever is on duty where the clinic works that way, and nobody in particular can be asked for there: tell them so, and look again without a chiropractor.` : ''
    if (!calendar.availability && nobodyAskedNote) return { content: nobodyAskedNote.trim(), isError: true }
    if (!calendar.availability && atClinic) {
      return { content: `Nothing can be offered at ${atClinic} in ${span}: ${chosen.map((type) => type.name).join(', ')} ${chosen.length === 1 ? 'is' : 'are'} not offered there, or nobody sees patients there on those days. Look up other days there, or another clinic by leaving clinic out, and say which clinic a time is at.`, isError: true }
    }
    if (!calendar.availability) {
      const ids = askedId ? [askedId] : whose.practitionerIds
      const days = ids ? await workingDaysOf(calendarClient, accountId, ids) : null
      if (days) return { content: `${days} Nothing is free with them in ${span}. Look up one of the days they work instead, or another chiropractor if the person would rather keep the day; never say the calendar could not be read.`, isError: true }
      return { content: 'The calendar could not be read. Do not offer a time: ask which days suit them and say your colleague will confirm an exact time shortly.', isError: true }
    }
    const usualDays = widened && whose.practitionerIds ? await workingDaysOf(calendarClient, accountId, whose.practitionerIds) : null
    const widenedNote = widened ? ` Their usual chiropractor has no hours on those days (a day off, or no longer booked online), so these are the rest of the team's: say they are with another chiropractor, and book with any_chiropractor true.${usualDays ? ` ${usualDays} If they would rather keep their own, look up one of those days.` : ''}` : ''
    const firstVisitNote = firstVisitMove && !withWhom ? ' These are the whole team\'s: a first visit moves to whoever is free first. Offer the earliest that suit them, whoever they are with; offer_times says who each one is with.' : ''
    // Their own visits in those days (ownVisitsNote): someone asking for
    // "la semana que viene" with two visits that week already was offered
    // two more (11 Dec 2026).
    const theirVisits = forName ? '' : ownVisitsNote(ownVisitsIn((booked?.appointments ?? []).map((a) => ({ stamp: clinicStamp(a.startsAt, timeZone) })), query.from, shiftDate(query.from, query.days - 1), moveOn ? moveOn.replace('T', ' ') : null))
    // A move stays in its own week (visitsInOtherWeeks): their visits in the
    // other weeks these days reach, which offer_times will not offer into.
    const firstWeek = weekStartOf(query.from)
    const lastWeek = weekStartOf(shiftDate(query.from, query.days - 1))
    const otherWeeks = moveOn && !forName
      ? visitsInOtherWeeks((booked?.appointments ?? []).map((a) => clinicStamp(a.startsAt, timeZone)), moveOn.replace('T', ' ')).filter((stamp) => weekStartOf(stamp.slice(0, 10)) >= firstWeek && weekStartOf(stamp.slice(0, 10)) <= lastWeek)
      : []
    // Nothing at all in those days: the next free times after them, looked up
    // here instead of leaving it to the model to ask again. It told a lead
    // there was nothing in two weeks, with a first visit free in the third
    // (24 Dec 2026). Not for a move, which stays in its own week -- except a
    // first visit's.
    const nothing = calendar.availability.groups.every((group) => group.days.every((day) => day.times.length === 0))
    const nextFrom = shiftDate(query.from, query.days)
    const later = nothing && (!moveOn || firstVisitMove)
      ? await loadReceptionistCalendar(calendarClient, accountId, config, chosen, now, {
          from: startOfLocalDate(nextFrom, timeZone),
          days: FREE_TIMES_MAX_DAYS,
          maxTimesPerList: FREE_TIMES_MAX_TIMES,
        }, widened ? null : whose.practitionerIds, offeredTo, askedId)
      : null
    const nextGroups = later?.availability?.groups.map((group) => ({ days: group.days, truncatedAfter: group.truncatedAfter })) ?? []
    const hasNext = nextGroups.some((group) => group.days.some((day) => day.times.length > 0))
    const weeksNote = moveOn ? bookedWeeksNote(moveOn.replace('T', ' '), otherWeeks) : ''
    return {
      content: [`Free start times${forName ? ` for ${forName}` : ''}${withWhom ? ` with ${withWhom} only` : ''}${atClinic ? ` at ${atClinic} only` : ''} for ${span}, in the clinic's local time. A day not listed has nothing free.${withWhom ? ` Book any of them with chiropractor "${withWhom}".` : ''}${widenedNote}${firstVisitNote}${nobodyAskedNote}`, ...(theirVisits ? [theirVisits] : []), ...(weeksNote ? [weeksNote] : []), ...availabilityLists(calendar.availability, `in ${span}`), ...(hasNext ? [`Nothing is free in ${span}. The next free times after that, from ${nextFrom}: say there is nothing sooner and offer the earliest of these in the same reply.`, ...availabilityLists(later!.availability!, `in the ${FREE_TIMES_MAX_DAYS} days from ${nextFrom}`)] : [])].join('\n\n'),
      isError: false,
      source: {
        from: query.from,
        to: shiftDate(query.from, query.days - 1),
        groups: calendar.availability.groups.map((group) => ({ days: group.days, truncatedAfter: group.truncatedAfter })),
        scoped: Boolean(forName || withWhom || atClinic),
      },
      ...(hasNext ? { next: { from: nextFrom, to: shiftDate(nextFrom, FREE_TIMES_MAX_DAYS - 1), groups: nextGroups, scoped: Boolean(forName || withWhom || atClinic) } } : {}),
    }
  }
}

/**
 * One reply: the model, plus as many find_free_times rounds as it needs, up
 * to MAX_TOOL_ROUNDS -- after which it is told to answer without the tool
 * rather than left looping.
 *
 * The finished text is checked before it is returned (briefingLeak): one
 * that quotes the clinic's internal notes, or describes the briefing, comes
 * back as refused -- not shown, not stored, and on the lead tick handed to a
 * person -- whatever the prompt managed to prevent.
 *
 * Throws the SDK's errors, for the caller to word (modelFailureMessage).
 */
/** The words of a turn, without its thinking and tool calls. */
function textOf(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
}

const OFFER_LEAD_NOTE = 'What you wrote beside this call is sent as it is, in front of your reply: do not greet them again or repeat it, write only what follows.'

const emptyReplyNote = (language: SlotLanguage) => `Your reply had no text, so nothing would reach them. Write the message to send them now, in ${language === 'en' ? 'English' : 'Spanish'} unless they write in another language: if you offered times with offer_times, name those same times in words and ask which they prefer. Do not call offer_times again for them.`

/**
 * Sends a turn back with a note. A turn with nothing but thinking in it is
 * not repeated (an assistant turn needs words or a tool call): the note joins
 * the last message of theirs instead, which may hold tool results.
 */
/**
 * Every note that sends a reply back to be written again says it was never
 * sent. Told its reply claimed a booking it had not made, the receptionist
 * wrote "corrijo mi mensaje anterior: todavía no está reservada" -- a
 * correction of a message the person never saw (4 Dec 2026).
 */
export const NOT_SENT_NOTE = ' That reply has NOT been sent: they never saw it. Write the new one as if it were the first -- never say you are correcting or rectifying anything, or that an earlier message was a mistake ("corrijo", "rectifico", "mi mensaje anterior").'

function unsent(note: string): string {
  return `${note}${NOT_SENT_NOTE}`
}

function pushNote(messages: Anthropic.MessageParam[], content: Anthropic.ContentBlock[], note: string): void {
  if (content.some((block) => block.type === 'text' || block.type === 'tool_use')) {
    messages.push({ role: 'assistant', content })
    messages.push({ role: 'user', content: note })
    return
  }
  const last = messages[messages.length - 1]
  if (last?.role === 'user') {
    const blocks = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : [...last.content]
    messages[messages.length - 1] = { role: 'user', content: [...blocks, { type: 'text', text: note }] }
  } else {
    messages.push({ role: 'user', content: note })
  }
}

/**
 * The last line they wrote: a user turn can hold several of their messages
 * (and a day mark), and "Cambiar cita" is a whole message of its own.
 */
function lastInboundText(text: string): string {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  return lines[lines.length - 1] ?? ''
}

/** The words of a message, its images and documents left out. */
function messageText(content: Anthropic.MessageParam['content']): string {
  if (typeof content === 'string') return content
  return content.map((block) => (block.type === 'text' ? block.text : '')).filter(Boolean).join('\n')
}

export type ReceptionistRunOptions = Parameters<typeof runOnce>[1]

/**
 * One reply (runOnce), tried once more on `fallbackModel` -- which may be the
 * same model (receptionistFallbackModel) -- when it came back
 * with nothing to send. Only when the first try did nothing a second could
 * repeat: no visit booked or cancelled, nobody handed over.
 */
export async function runReceptionistModel(client: Anthropic, opts: ReceptionistRunOptions): Promise<ReceptionistRun> {
  const first = await runOnce(client, opts)
  const fallback = opts.fallbackModel
  if (!fallback || !first.refused || first.handedOver || replyActed(first.toolUses)) return first
  try {
    const second = await runOnce(client, { ...opts, model: fallback })
    return {
      ...second,
      model: fallback,
      checks: [...first.checks, 'retried_on_fallback_model', ...second.checks],
      toolUses: [...first.toolUses, ...second.toolUses],
      usage: {
        inputTokens: first.usage.inputTokens + second.usage.inputTokens,
        outputTokens: first.usage.outputTokens + second.usage.outputTokens,
        cacheReadTokens: first.usage.cacheReadTokens + second.usage.cacheReadTokens,
        cacheWriteTokens: first.usage.cacheWriteTokens + second.usage.cacheWriteTokens,
        cacheWrite1hTokens: first.usage.cacheWrite1hTokens + second.usage.cacheWrite1hTokens,
        rounds: first.usage.rounds + second.usage.rounds,
      },
    }
  } catch (err) {
    console.error(`[receptionist] the retry on ${fallback} failed for ${opts.logLabel}:`, (err as Error)?.message ?? err)
    return first
  }
}

async function runOnce(
  client: Anthropic,
  opts: {
    model: string
    maxTokens: number
    system: ReceptionistPrompt
    messages: Anthropic.MessageParam[]
    findFreeTimes?: FreeTimesLookup | null
    /**
     * The free times the prompt lists (promptFreeTimes). A reply calling a
     * day, a week or a part of the day full while they, or a find_free_times
     * answer in this reply, have a time in it is written again once and
     * refused the second time (receptionistFullClaims.ts).
     */
    freeTimes?: FreeTimesSource | null
    /**
     * Offer hand_over_to_colleague: on when the reply is sent without a
     * person reading it first, so that what a draft's reader would have
     * caught -- an escalation rule, something it cannot do -- reaches a
     * person anyway. Its reason comes back as `handedOver`.
     */
    handOver?: boolean
    /**
     * A handover decided before the model was asked, with its reason (a
     * form answer describing a worsening symptom: formSymptomToHandOver).
     * The reply goes with it whether or not the model called
     * hand_over_to_colleague, and book_appointment is refused meanwhile.
     * Only with `handOver`: a draft is read by a person anyway.
     */
    mustHandOver?: string | null
    /**
     * Why a hand_over_to_colleague with this reason is refused, or null when
     * it stands: someone new whose only reason is an old accident is booked,
     * not handed over (oldInjuryHandOverRefusal, 4 Dec 2026).
     */
    refuseHandOver?: ((reason: string) => string | null) | null
    /**
     * Offer book_appointment (receptionistBooking.ts): only when the reply is
     * sent without review, so a calendar change is never made behind a draft
     * a person has not read yet.
     */
    book?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer add_to_waitlist (receptionistBooking.ts): same terms as `book`. */
    waitlist?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer cancel_appointment (receptionistBooking.ts): same terms as `book`. */
    cancel?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer give_visit_to (receptionistBooking.ts): same terms as `book`. */
    give?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer stop_follow_ups (receptionistBooking.ts): a patient answered on their own only. */
    stopFollowUps?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer ask_why_cancelled (receptionistBooking.ts): same terms as `cancel`. A success sends the reasons with the reply (`choices`). */
    askWhyCancelled?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer record_cancellation_reason (receptionistBooking.ts): same terms as `cancel`. */
    cancellationReason?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /**
     * Offer offer_times (receptionistBooking.ts): same terms as `book`. The
     * handler is built by the caller with `onOffered`, which this passes the
     * times to keep for the send.
     */
    offerTimes?: ((onOffered: (slots: OfferedSlot[], offer?: OfferDraft | null) => void) => (input: unknown, hints?: OfferHints) => Promise<{ content: string; isError: boolean }>) | null
    /** The language code-written words go out in: an offer or a confirmation the model left unsaid. Spanish when not given. */
    language?: SlotLanguage
    /** A US clinic: a time it writes as "3:30 PM" is read as 15:30, as the checks compare them. */
    usClock?: boolean
    /**
     * The time they chose from the last offer, held for them while what the
     * booking needs is asked for (acceptOfferedTime 'held'): offering other
     * times instead is refused.
     */
    heldTime?: OfferedSlot | null
    /**
     * Tried once more on this model when the reply comes back with nothing
     * to send -- refused, withheld by a check, or empty -- and nothing was
     * done that a second try could do twice (receptionistFallbackModel).
     */
    fallbackModel?: string | null
    /**
     * A visit the code booked or moved before the model was asked
     * (acceptOfferedTime), whose confirmation is the model's to word: counted
     * as this reply's own booking by every check.
     */
    alreadyBooked?: { input: Record<string, unknown>; details: BookedDetails } | null
    /** Offer write_back_on (receptionistBooking.ts): same terms as `book`. */
    writeBack?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /** Offer stop_earlier_time_offers (receptionistBooking.ts): a clinic offering earlier first visits, same terms as `book`. */
    stopEarlier?: ((input: unknown) => Promise<{ content: string; isError: boolean }>) | null
    /**
     * The clinic's limit on times offered in one reply. A reply over it is
     * written again once (offeredTimeCount): told "at most 2", it offered one
     * person five.
     */
    maxTimesPerReply?: number
    /**
     * The clock times ("H:MM", the clinic's) of the visits they already have,
     * which a reply may restate without having booked them. With `book`, a
     * reply that states a booking at any other time nothing in it made is
     * written again once, and refused the second time (unbookedClaim).
     */
    standingTimes?: Set<string>
    /**
     * The prices of a first visit they already have, against the clinic's
     * other first-visit prices (bookedPriceCheck): a reply giving one of
     * those instead is written again once and then put right in code.
     */
    bookedPrice?: BookedPriceCheck | null
    /**
     * This reply is one that asks the clinic's questions before any price or
     * time (questionsFirst): giving either sends it back once.
     */
    questionsFirst?: boolean
    /** The clinic's text that is not for patients (internalNotes). */
    internalNotes: string[]
    /** The practitioners' full names (loadTeamNames): a reply calls them by first name (fixStyle). */
    teamNames?: string[]
    /** Names the conversation in the log when a draft is withheld; never its content. */
    logLabel: string
    /**
     * The day the team is back, when the clinic will not open again today
     * (teamAnswersOn): a handover says it instead of "en breve"
     * (utils/receptionistHandover.ts).
     */
    teamBackOn?: TeamBackOn | null
    /**
     * What the house-style checks read beside the text (utils/receptionistStyle.ts):
     * the clinic's type names and cards, and the receptionist's name. Their
     * last message is added here.
     */
    style?: Omit<StyleContext, 'lastInbound'>
  },
): Promise<ReceptionistRun> {
  const messages: Anthropic.MessageParam[] = [...opts.messages]
  // A clock time that cannot be one ("13:90"): asked back as the time it
  // most likely is, never called invalid (5 Dec 2026).
  const lastTheirs = [...opts.messages].reverse().find((m) => m.role === 'user')
  const impossible = lastTheirs ? impossibleTime([messageText(lastTheirs.content)]) : null
  if (impossible && lastTheirs) {
    const at = messages.lastIndexOf(lastTheirs)
    const blocks = typeof lastTheirs.content === 'string' ? [{ type: 'text' as const, text: lastTheirs.content }] : [...lastTheirs.content]
    messages[at] = { role: 'user', content: [...blocks, { type: 'text', text: impossibleTimeNote(impossible) }] }
  }
  let invalidTimeRewritten = false
  // What the checks in code did to this reply, and what it cost, for its
  // record (receptionist_reply_traces).
  const checks: string[] = []
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, rounds: 0 }
  let choices: ReceptionistRun['choices'] = null
  let offeredSlots: OfferedSlot[] = []
  // Set from offer_times' handler: declared wide, or it reads as never null here.
  let offer = null as OfferDraft | null
  const offerTimes = opts.offerTimes ? opts.offerTimes((slots, resolved) => { offeredSlots = slots; offer = resolved ?? null }) : null
  // Whose times it last looked up (find_free_times), for offer_times to check the same diary.
  let lookedUp: OfferHints = {}
  // What book_appointment booked or moved in this reply.
  let bookedDetails = (opts.alreadyBooked?.details ?? null) as BookedDetails | null
  // The language they write in, from their own messages (utils/receptionistLanguageCheck.ts).
  const theirs = theirLanguage(opts.messages.filter((m) => m.role === 'user').map((m) => messageText(m.content)))
  // Words written in code -- an offer, a confirmation -- go in the language
  // they write in, and only otherwise in their record's. An English message
  // to a record marked Spanish was answered with the offer rewritten in
  // Spanish, Spanish buttons under it; the language check sent it back, and
  // the code rewrote it in Spanish again (10 Dec 2026).
  const language: SlotLanguage = theirs ?? opts.language ?? 'es'
  const ownWords = (content: Anthropic.ContentBlock[]): string => {
    const words = cleanReply(textOf(content))
    return opts.usClock ? fromUsClock(words) : words
  }
  // A deposit is said in code, not left to the prompt (utils/depositRelease.ts):
  // the link of a visit just booked that asks for one, and, offering times of
  // a type that asks for one, that booking it means paying it.
  const withDeposit = (text: string, offering: boolean): string => {
    const deposit = bookedDetails?.deposit
    if (deposit) {
      if (text.includes(deposit.link)) return text
      checks.push('deposit_link_in_code')
      return `${text}\n\n${depositWords(deposit, language)}`
    }
    const asked = offering ? offer?.deposit : null
    if (asked && !mentionsDeposit(text)) {
      checks.push('deposit_offer_in_code')
      return `${text}\n\n${depositOfferNote({ ...asked, language: language === 'es' ? 'es' : 'en' })}`
    }
    return text
  }
  // Times to tap go only with a reply that still offers them: one that booked
  // or moved a visit has nothing left to choose, and "no reply" sends nothing.
  const run = (written: string, refused: boolean): ReceptionistRun => {
    const sent = refused || !written || isNoReply(written) ? null : choices === 'times' && (bookedVisit || !offeredSlots.length) ? null : choices
    const text = refused || !written || isNoReply(written) ? written : withDeposit(written, sent === 'times')
    return { text, refused, handedOver, toolUses, checks, usage, choices: sent, offeredSlots: sent === 'times' ? offeredSlots : [], offer: sent === 'times' ? offer : null, booked: bookedDetails }
  }
  // Every tool it called, in order, for the test panel's trace. The inputs
  // are the model's own (a date range, a time), never the clinic's data.
  const toolUses: ReceptionistToolUse[] = []
  // The clinic's part and the role after it are cached for an hour, and each
  // round's messages for five minutes (utils/receptionistPrompt.ts says why).
  // The tools render before them and are cached with them, so they must be
  // the same list for a lead and a patient: the callers offer both the same
  // ones, and a tool one of them cannot use is refused by its handler rather
  // than left out. Drafting has its own list, which makes two entries.
  const system = receptionistSystemBlocks(opts.system)
  const tools: Anthropic.Tool[] = [
    ...(opts.findFreeTimes ? [FIND_FREE_TIMES] : []),
    ...(opts.handOver ? [HAND_OVER] : []),
    ...(opts.book ? [BOOK_APPOINTMENT] : []),
    ...(opts.waitlist ? [ADD_TO_WAITLIST] : []),
    ...(opts.cancel ? [CANCEL_APPOINTMENT] : []),
    ...(opts.askWhyCancelled ? [ASK_WHY_CANCELLED] : []),
    ...(opts.cancellationReason ? [RECORD_CANCELLATION_REASON] : []),
    ...(opts.give ? [GIVE_VISIT_TO] : []),
    ...(opts.stopFollowUps ? [STOP_FOLLOW_UPS] : []),
    ...(opts.stopEarlier ? [STOP_EARLIER_TIME_OFFERS] : []),
    ...(offerTimes ? [OFFER_TIMES] : []),
    ...(opts.writeBack ? [WRITE_BACK_ON] : []),
  ]
  let handedOver: string | null = null
  const mustHandOver = opts.handOver ? opts.mustHandOver?.trim() || null : null
  // A booking's confirmation names its time (and a move, the old one too; a
  // cancellation, the one that was): not an offer, so not counted.
  let booked = Boolean(opts.alreadyBooked)
  // A visit booked or moved in this reply (not one cancelled): nothing is left to tap.
  let bookedVisit = Boolean(opts.alreadyBooked)
  let rewritten = false
  // The times the booking tools confirmed in this reply, and whether a reply
  // stating a booking they did not make has already been sent back once.
  const done = new Set<string>()
  if (opts.alreadyBooked) {
    for (const t of clockTimes(JSON.stringify(opts.alreadyBooked.input))) done.add(t)
    toolUses.push({ name: 'book_appointment', input: opts.alreadyBooked.input, ok: true })
  }
  let claimRewritten = false
  // Whether a reply written without book_appointment that says it booked
  // was sent back once (draftBookingClaim).
  let draftClaimRewritten = false
  // Whether a reply misstating the time of their own visit was sent back once.
  let timeRewritten = false
  // Whether a reply giving their booked first visit another price was sent back once.
  let priceRewritten = false
  // Whether a reply breaking the house style (styleProblems) was already
  // sent back once to be reworded.
  let styleRewritten = false
  // A finished turn with no words in it. Haiku did this on 22 Nov 2026: it
  // looked up the days a patient gave, called offer_times with two good
  // times, and ended the next turn empty -- the times were already "said" to
  // it. Empty reads as refused, so a move it had done right went to a person
  // at 23:11 on a Sunday. Sent back once to write the reply; if it is empty
  // again, the words it wrote beside its last offer_times call go instead.
  let emptyRewritten = false
  let offerWords = ''
  // What find_free_times answered in this reply, and whether a reply calling
  // free dates full has already been sent back once.
  const lookedUpTimes: FreeTimesSource[] = []
  let fullClaimRewritten = false
  // What it last asked find_free_times for, and whether a reply that truly
  // says nothing is free was sent back once with what is free after that.
  let lastLookup: Record<string, unknown> = {}
  let nextFreeTried = false
  // Whether a reply in another language than theirs, or with English words
  // in Spanish, has been sent back once.
  const lastUser = [...opts.messages].reverse().find((m) => m.role === 'user')
  const styleContext: StyleContext = { ...opts.style, lastInbound: lastUser ? lastInboundText(messageText(lastUser.content)) : undefined }
  let languageRewritten = false
  // Their last message whole, for the checks on what they asked; whether the
  // team is all men or all women; and what has already gone back once.
  const theirLastWords = lastUser ? messageText(lastUser.content) : ''
  const gender = teamGender(opts.teamNames ?? [], opts.style?.knowledge ?? '')
  const slipsSent = new Set<string>()
  let weekRewritten = false
  let uncheckedLooked = false
  // The clinic's last message, to tell an offer of the same times again
  // (sameTimesAsLastOffer), and whether such a reply was sent back once.
  const lastAssistant = [...opts.messages].reverse().find((m) => m.role === 'assistant')
  const lastClinicMessage = lastAssistant ? messageText(lastAssistant.content) : null
  let repeatRewritten = false
  // A cancellation reason recorded whose instruction is to offer two times
  // (reasonAsksForTimes), and whether a reply offering none went back once.
  let reasonWantsTimes = false
  // Whether a "none suits me" closed with "escríbenos" went back once.
  let noTimeRewritten = false
  // Whether a reply insisting after a no for the distance or money went back once.
  let declineRewritten = false
  // write_back_on arranged a day a colleague writes on (past WhatsApp's window).
  let colleagueWritesOnTheDay = false
  let reasonRewritten = false
  // Whether giving before asking (questionsFirst) went back once.
  let askedFirst = false
  for (let round = 0; ; round++) {
    const message = await client.messages.create({
      model: opts.model,
      max_tokens: opts.maxTokens,
      // Low effort: a short conversational reply, and somebody is waiting.
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      system,
      messages: withTailBreakpoint(messages),
      ...(tools.length ? { tools, tool_choice: round < MAX_TOOL_ROUNDS ? { type: 'auto' as const } : { type: 'none' as const } } : {}),
    })
    usage.rounds++
    usage.inputTokens += message.usage?.input_tokens ?? 0
    usage.outputTokens += message.usage?.output_tokens ?? 0
    usage.cacheReadTokens += message.usage?.cache_read_input_tokens ?? 0
    usage.cacheWriteTokens += message.usage?.cache_creation_input_tokens ?? 0
    usage.cacheWrite1hTokens += message.usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0

    // Refusals arrive as HTTP 200, so the content has to be checked rather
    // than assumed.
    // Cut off at maxTokens: what is there is sent, but the trace says so.
    if (message.stop_reason === 'max_tokens') checks.push('max_tokens')

    if (message.stop_reason === 'refusal') {
      checks.push('model_refused')
      return run('', true)
    }

    const uses = message.content.filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use')
    if (message.stop_reason !== 'tool_use' || uses.length === 0 || tools.length === 0) {
      let text = ownWords(message.content)
      const tidied = withoutRestartedParagraphs(text)
      if (tidied !== text) {
        text = tidied
        checks.push('restarted_paragraph_dropped')
      }
      // No words: what it did says what to send. The times it offered are
      // data, and so is the visit it booked -- the words are written from
      // them, at once, rather than asked for again or the person passed on
      // for want of a sentence.
      const offering = choices === 'times' && offeredSlots.length > 0 && !bookedVisit
      if (!text && offering) {
        text = offerWords && wordsMatchOffer(clockTimes(offerWords), offeredSlots, { standing: opts.standingTimes, max: opts.maxTimesPerReply }) ? offerWords : withOfferLead(offerWords, offerInWords(offer?.slots ?? offeredSlots, language))
        checks.push(text === offerWords ? 'empty_offer_words_used' : 'empty_offer_in_code')
      } else if (text && offering && offerWords) {
        // What it wrote beside offer_times -- the greeting, the answer to
        // what they asked -- goes in front of the times (withOfferLead).
        const whole = withOfferLead(offerWords, text)
        if (whole !== text) {
          text = whole
          checks.push('offer_lead_kept')
        }
      }
      // The same sentence twice, once from each of the two turns.
      if (text && !isNoReply(text)) {
        const once = withoutRepeats(text)
        if (once !== text) {
          text = once
          checks.push('repeat_dropped')
        }
      }
      // "Corrijo lo anterior" in front of times the diary was checked for
      // (withoutSelfCorrection): the sentence goes.
      if (text && offering) {
        const plain = withoutSelfCorrection(text)
        if (plain !== text) {
          text = plain
          checks.push('self_correction_dropped')
        }
      }
      if (!text && bookedDetails && confirmationIsPlain(bookedDetails)) {
        text = confirmationInWords(bookedDetails, language)
        checks.push('empty_confirmation_in_code')
      }
      // Empty with nothing to write it from: asked for once more.
      if (!text && !emptyRewritten) {
        emptyRewritten = true
        checks.push('empty_rewritten')
        pushNote(messages, message.content, emptyReplyNote(language))
        continue
      }
      // The words under which the buttons go have to offer those times: one
      // left out, or more times than the clinic allows, and the words are
      // written from the buttons instead of sent back to be written again.
      if (text && offering && !isNoReply(text) && !wordsMatchOffer(clockTimes(text), offeredSlots, { standing: opts.standingTimes, max: opts.maxTimesPerReply })) {
        // Its own sentences -- the answer to what they asked -- stay in front:
        // the price somebody asked for went with the words (20 Dec 2026).
        text = withoutRepeats(withOfferLead(text, offerInWords(offer?.slots ?? offeredSlots, language)))
        checks.push('offer_words_in_code')
      }
      // A price or a time in a reply that was to ask first.
      if (opts.questionsFirst && !askedFirst && !booked && text && !handedOver && givesBeforeAsking(text)) {
        askedFirst = true
        checks.push('questions_first')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(QUESTIONS_FIRST_NOTE) })
        continue
      }
      // Words that go with buttons were checked against them just above.
      const offered = opts.maxTimesPerReply && !booked && !rewritten && !offering ? offeredTimeCount(text) : 0
      if (opts.maxTimesPerReply && offered > opts.maxTimesPerReply) {
        rewritten = true
        checks.push('times_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(tooManyTimesNote(offered, opts.maxTimesPerReply)) })
        continue
      }
      const claim = opts.book && text ? unbookedClaim(text, done, opts.standingTimes ?? new Set()) : null
      if (claim) {
        // Told it was booked, they come to a visit nobody has. A second
        // attempt goes to a person instead (refused, so handed over).
        if (claimRewritten) {
          console.warn(`[receptionist] withheld a reply for ${opts.logLabel}: it states a booking it did not make`)
          checks.push('claim_withheld')
          return run('', true)
        }
        claimRewritten = true
        checks.push('claim_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(unbookedClaimNote(claim, { noVisits: (opts.standingTimes?.size ?? 0) === 0, held: opts.heldTime ?? null, chosenFromOffer: Boolean(lastClinicMessage) && [...clockTimes(claim)].some((t) => clockTimes(lastClinicMessage!).has(t)) })) })
        continue
      }
      // Without book_appointment -- a draft, or a clinic that does not let
      // it book -- nothing it says is booked: "te lo dejo reservado" in a
      // draft (10 and 11 Dec 2026) goes back once, and is turned into a
      // proposal in code the second time (utils/receptionistStyle.ts).
      const draftClaim = !opts.book && text && !isNoReply(text) ? draftBookingClaim(text, done, opts.standingTimes ?? new Set()) : null
      if (draftClaim && !draftClaimRewritten) {
        draftClaimRewritten = true
        checks.push('draft_claim_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(draftClaimNote(draftClaim)) })
        continue
      }
      if (draftClaim) {
        text = withoutDraftClaim(text, done, opts.standingTimes ?? new Set())
        checks.push('draft_claim_mended')
      }
      // Their visit's time is the diary's: a reply giving it another, because
      // they insisted, goes back once and is refused the second time.
      // The times offer_times offered in this reply are offers, not their
      // visit's time: "Tu cita del miércoles 2 a las 12:00: te propongo el
      // jueves 3 a las 12:30..." was read as giving the visit 12:30, held back
      // twice and sent to Sonnet at fifty times the price (29 Nov 2026).
      const offeredClocks = offering ? offeredSlots.map(slotClock) : []
      const misstated = opts.standingTimes && text ? misstatedVisitTime(text, new Set([...done, ...offeredClocks]), opts.standingTimes) : null
      if (misstated) {
        if (timeRewritten) {
          // With times to tap, the code can word the offer itself: better
          // than nothing, or a second, dearer model.
          if (offering) {
            checks.push('visit_time_offer_in_code')
            return run(offerInWords(offer?.slots ?? offeredSlots, language), false)
          }
          console.warn(`[receptionist] withheld a reply for ${opts.logLabel}: it gives a visit a time the diary does not have`)
          checks.push('visit_time_withheld')
          return run('', true)
        }
        timeRewritten = true
        checks.push('visit_time_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(misstatedVisitNote(misstated, opts.standingTimes!)) })
        continue
      }
      // A first visit they already have costs what its own type costs: "La
      // primera visita cuesta 70 €" to someone booked on the 50 € offer (17
      // Dec 2026). Back once with the right price; the second time the
      // amount is put right here (utils/receptionistBookedPrice.ts).
      const wrongPrice = opts.bookedPrice && text && !isNoReply(text) ? misstatedBookedPrice(text, opts.bookedPrice, styleContext.lastInbound) : null
      if (wrongPrice !== null && opts.bookedPrice) {
        if (!priceRewritten) {
          priceRewritten = true
          checks.push('booked_price_rewritten')
          messages.push({ role: 'assistant', content: message.content })
          messages.push({ role: 'user', content: unsent(bookedPriceNote(wrongPrice, opts.bookedPrice)) })
          continue
        }
        const mended = withBookedPrice(text, wrongPrice, opts.bookedPrice)
        if (mended !== text) {
          text = mended
          checks.push('booked_price_mended')
        }
      }
      // "No tenemos huecos por la mañana hasta el 14" while the list has a
      // morning in it (24 Nov 2026): back once with the times, refused the
      // second time. Not after a booking, which a second round must not be
      // tempted to repeat. A lookup narrowed to one chiropractor or someone
      // else is what such a sentence is then about, so the prompt's
      // team-wide list does not count against it.
      const fullClaim = opts.freeTimes && text && !booked && !isNoReply(text) ? noFreeTimeClaim(text, opts.freeTimes.from, opts.teamNames) : null
      const allSources = () => (lookedUpTimes.some((source) => source.scoped) ? lookedUpTimes : [...lookedUpTimes, ...(opts.freeTimes ? [opts.freeTimes] : [])])
      // Days called full that nobody looked at: looked up now, so the claim
      // is read against the diary and not against what the model supposes
      // (the 29th and 30th refused without a look, 21 Dec 2026).
      if (fullClaim && opts.findFreeTimes && !fullClaimRewritten && !uncheckedLooked && !claimCovered(fullClaim, allSources())) {
        uncheckedLooked = true
        const last = shiftDate(fullClaim.from, FREE_TIMES_MAX_DAYS - 1)
        const found = await opts.findFreeTimes({ ...lastLookup, from_date: fullClaim.from, to_date: fullClaim.to < last ? fullClaim.to : last }).catch(() => null)
        if (found && !found.isError && found.source) {
          checks.push('unchecked_claim_looked_up')
          lookedUpTimes.push(found.source)
        }
      }
      const sources = allSources()
      const contradicted = fullClaim ? contradictingTimes(fullClaim, sources) : null
      if (fullClaim && contradicted) {
        if (fullClaimRewritten) {
          console.warn(`[receptionist] withheld a reply for ${opts.logLabel}: it calls dates full that have free times`)
          checks.push('full_claim_withheld')
          return run('', true)
        }
        fullClaimRewritten = true
        checks.push('full_claim_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(fullClaimNote(fullClaim, contradicted)) })
        continue
      }
      // "El único hueco de la semana que viene por la tarde" while the list
      // has others that week (27 Nov 2026), and "esta semana no tenemos
      // huecos" followed by times a week later than the next free ones
      // (26 Nov): back once each time with the times; a second attempt goes
      // as it is rather than leave them without an answer.
      const onlyClaim = opts.freeTimes && text && !booked && !fullClaimRewritten && !isNoReply(text) ? onlyFreeTimeClaim(text, opts.freeTimes.from, opts.teamNames) : null
      const others = onlyClaim ? otherFreeTimes(onlyClaim, sources) : null
      if (onlyClaim && others) {
        fullClaimRewritten = true
        checks.push('only_claim_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(onlyClaimNote(onlyClaim, others)) })
        continue
      }
      // "Es el único hueco libre por ahora", with no dates to it, said after
      // looking two weeks ahead -- and two more offered to somebody else 38
      // minutes later (23 Dec 2026): the weeks after are looked at too.
      if (opts.freeTimes && text && !booked && !onlyClaim && !fullClaimRewritten && !isNoReply(text) && opts.findFreeTimes) {
        const bare = bareOnlyClaim(text, opts.freeTimes.from, shiftDate(opts.freeTimes.to, FREE_TIMES_MAX_DAYS), opts.teamNames)
        if (bare) {
          const from = shiftDate(opts.freeTimes.to, 1)
          const found = await opts.findFreeTimes({ ...lastLookup, from_date: from, to_date: shiftDate(from, FREE_TIMES_MAX_DAYS - 1) }).catch(() => null)
          const further = found && !found.isError && found.source ? [found.source] : []
          const more = otherFreeTimes(bare, [...sources, ...further])
          if (more) {
            lookedUpTimes.push(...further)
            fullClaimRewritten = true
            checks.push('only_claim_rewritten')
            messages.push({ role: 'assistant', content: message.content })
            messages.push({ role: 'user', content: unsent(onlyClaimNote(bare, more)) })
            continue
          }
        }
      }
      // A week named that the times offered are not in (wrongWeek): "antes de
      // la semana que viene" is put right from the times; the rest goes back.
      const misplaced = text && offering && opts.freeTimes && language === 'es' && !isNoReply(text) ? wrongWeek(text, offeredSlots, opts.freeTimes.from) : null
      if (misplaced) {
        const mended = withRightWeek(text, offeredSlots)
        if (mended !== text) {
          text = mended
          checks.push('week_mended')
        } else if (!weekRewritten) {
          weekRewritten = true
          checks.push('week_rewritten')
          messages.push({ role: 'assistant', content: message.content })
          messages.push({ role: 'user', content: unsent(wrongWeekNote(misplaced, offeredSlots)) })
          continue
        }
      }
      // What goes back once, whatever it is, and only while nothing has been
      // done that a second round could do again (utils/receptionistReplyChecks.ts).
      if (text && !booked && !isNoReply(text)) {
        const slip = replySlip(text, { offering, asked: theirLastWords, lookedUp: lookedUpTimes.length > 0, canLook: Boolean(opts.findFreeTimes), questionsFirst: Boolean(opts.questionsFirst), handedOver: Boolean(handedOver || mustHandOver) }, slipsSent)
        if (slip) {
          slipsSent.add(slip.check)
          checks.push(slip.check)
          messages.push({ role: 'assistant', content: message.content })
          messages.push({ role: 'user', content: unsent(slip.note) })
          continue
        }
      }
      // The second time, what can be cut out in code is.
      if (text && !isNoReply(text)) {
        const cut = [
          (t: string) => (noteToSelf(t) ? withoutNotesToSelf(t) : t),
          (t: string) => (!offering && announcesNoTimes(t) ? withoutEmptyAnnouncement(t, language) : t),
          (t: string) => (saysTheyWillWrite([theirLastWords]) && offersToWrite(t) ? withoutOfferToWrite(t) ?? t : t),
        ].reduce((t, mend) => mend(t), text)
        if (cut !== text) {
          text = cut
          checks.push('slip_mended')
        }
      }
      // "No tenemos huecos por la mañana hasta el domingo 20": the lead chose
      // the Sunday and was told the clinic is closed on Sundays (7 Dec 2026).
      // The day a claim runs to is the last one the clinic is open.
      const closedEnd = fullClaim && !contradicted ? claimEndOnClosedDay(fullClaim.sentence, opts.freeTimes!.from, sources) : null
      if (fullClaim && closedEnd && text.includes(fullClaim.sentence)) {
        text = text.replace(fullClaim.sentence, closedEnd)
        checks.push('closed_day_end_in_code')
      }
      const skipped = fullClaim && offering && !fullClaimRewritten ? skippedFreeTime(fullClaim, offeredSlots, sources) : null
      if (fullClaim && skipped) {
        fullClaimRewritten = true
        checks.push('skipped_week_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(skippedNote(fullClaim, skipped)) })
        continue
      }
      // "No tenemos huecos en las próximas dos semanas", true, and nothing
      // offered: the next free ones are looked up here and offered in the
      // same message (nextFreeNote). Once; a second attempt goes as it is.
      if (fullClaim && !contradicted && !offering && !nextFreeTried && opts.findFreeTimes && offerTimes && !handedOver && !mustHandOver && !opts.heldTime && !(opts.questionsFirst && !askedFirst) && clockTimes(text).size === 0) {
        nextFreeTried = true
        const from = shiftDate(fullClaim.to, 1)
        const found = await opts.findFreeTimes({ ...lastLookup, from_date: from, to_date: shiftDate(from, FREE_TIMES_MAX_DAYS - 1) }).catch((err) => {
          console.error('[receptionist] could not look past the full dates:', (err as Error)?.message ?? err)
          return null
        })
        const source = found && !found.isError ? found.next ?? found.source : undefined
        const next = source ? nextFreeTimes(fullClaim, source, lastClinicMessage) : []
        if (found && source && next.length) {
          lookedUpTimes.push(source)
          checks.push('next_free_offered')
          messages.push({ role: 'assistant', content: message.content })
          messages.push({ role: 'user', content: unsent(nextFreeNote(fullClaim, next, found.content)) })
          continue
        }
      }
      // "13:90 no es una hora válida": back once to ask what they meant.
      if (impossible && text && !invalidTimeRewritten && callsTimeInvalid(text)) {
        invalidTimeRewritten = true
        checks.push('invalid_time_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(impossibleTimeNote(impossible)) })
        continue
      }
      // The same two times they have just answered with something else
      // ("por las mañanas"), offered a third time to a lead (30 Nov 2026):
      // back once to look further ahead for what they asked.
      if (text && offering && !repeatRewritten && !isNoReply(text) && sameTimesAsLastOffer(offeredSlots, lastClinicMessage)) {
        repeatRewritten = true
        checks.push('repeated_offer_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        // What the reply answered beside the times is not to be lost with them.
        messages.push({ role: 'user', content: unsent(`${REPEATED_OFFER_NOTE} If your reply also answered something they asked (a price, the insurance, the address), keep that answer in the new one.`) })
        continue
      }
      // A time they turned down in their last message, offered again
      // (rejectedTimesOfferedAgain): back once to look for others.
      const turnedDown = text && offering && !repeatRewritten && !isNoReply(text) ? rejectedTimesOfferedAgain(offeredSlots, lastClinicMessage, styleContext.lastInbound) : []
      if (turnedDown.length) {
        repeatRewritten = true
        checks.push('rejected_offer_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(rejectedTimesNote(turnedDown)) })
        continue
      }
      // None of the times can suit them, answered with "escríbenos cuando
      // quieras" (noTimeSuits): back once to ask which days, or the list.
      if (text && !offering && !booked && !noTimeRewritten && !isNoReply(text) && noTimeSuits(styleContext.lastInbound) && closesWithWriteToUs(text)) {
        noTimeRewritten = true
        checks.push('no_time_suits_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(NO_TIME_SUITS_NOTE) })
        continue
      }
      // A no for the distance or the money, answered with times, a price or
      // the address anyway (declinesForDistanceOrMoney): back once.
      const declined = text && !declineRewritten && !booked && !isNoReply(text) ? declinesForDistanceOrMoney(styleContext.lastInbound) : null
      if (declined && (offering || /\d\s*(?:€|euros?\b)|\$\s?\d/i.test(text) || clockTimes(text).size > 0)) {
        declineRewritten = true
        checks.push('declined_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(declinedNote(declined)) })
        // No buttons under the reply it writes instead.
        offeredSlots = []
        offer = null
        choices = null
        continue
      }
      // A first visit cancelled "por motivos míos", recorded as "other" --
      // offer two times in the same reply -- and closed with "escríbenos"
      // instead (30 Nov 2026): back once; a second attempt goes as it is.
      if (text && reasonWantsTimes && !offering && !bookedVisit && !reasonRewritten && !isNoReply(text)) {
        reasonRewritten = true
        checks.push('reason_times_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(REASON_TIMES_NOTE) })
        continue
      }
      // Their language, checked in code: "¿Also cancelo…?" in a Spanish
      // reply (22 Nov 2026), or a reply in English to someone writing in
      // Spanish. Back once, not after a booking; if it is still wrong it goes
      // as it is rather than leave them without an answer.
      // A booking's confirmation is checked too, for a whole reply in the
      // wrong language only: a daughter writing in Spanish for her mother,
      // who speaks English, got the confirmation entirely in English
      // (30 Nov 2026). The second round cannot book again: book_appointment
      // refuses the same person twice in one reply.
      const checkedLanguage = text && !languageRewritten && !isNoReply(text) ? languageProblem(text, theirs) : null
      const wrongLanguage = checkedLanguage && (!booked || checkedLanguage.kind === 'wrong_language') ? checkedLanguage : null
      if (wrongLanguage) {
        languageRewritten = true
        checks.push(wrongLanguage.kind === 'wrong_language' ? 'language_rewritten' : 'english_words_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(languageNote(wrongLanguage)) })
        continue
      }
      // The house style, checked in code (utils/receptionistStyle.ts): what
      // needs rewording goes back once -- not after a booking, which a second
      // round must not be tempted to repeat -- and the rest is mended here.
      // Who the times are with, and the type of a visit it booked or moved.
      const withWhom = offering ? [...new Set((offer?.slots ?? []).map((slot) => slot.practitionerName ?? '').filter(Boolean))] : []
      const styleNow: StyleContext = { ...styleContext, ...(withWhom.length ? { offeredWith: withWhom } : {}), ...(bookedDetails ? { visitType: bookedDetails.typeName } : {}) }
      const needsWords = text ? styleProblems(text, opts.teamNames, styleNow).filter((problem) => !FIXED_IN_CODE.includes(problem)) : []
      if (needsWords.length && !styleRewritten && !booked) {
        styleRewritten = true
        checks.push('style_rewritten')
        messages.push({ role: 'assistant', content: message.content })
        messages.push({ role: 'user', content: unsent(styleNote(needsWords, language)) })
        continue
      }
      const styled = text && !isNoReply(text) ? fixStyle(text, opts.teamNames, styleNow) : text
      const reply = styled && !isNoReply(styled) ? houseWords(styled, { language, gender, teamNames: opts.teamNames ?? [], bookedWith: bookedDetails && !bookedDetails.moved && !bookedDetails.forSomeoneElse ? bookedDetails.practitionerName : null, theirWords: theirLastWords }) : styled
      const leak = reply ? briefingLeak(reply, opts.internalNotes) : null
      if (leak) {
        console.warn(`[receptionist] withheld a draft for ${opts.logLabel}: it ${leak}`)
        checks.push('briefing_withheld')
        return run('', true)
      }
      // A promise that a colleague will do something is kept by telling one:
      // the reply goes with a handover whether or not the model called it.
      const promise = opts.handOver && !handedOver && !colleagueWritesOnTheDay && reply && !isNoReply(reply) ? colleaguePromise(reply) : null
      if (promise) {
        handedOver = colleaguePromiseReason(promise)
        checks.push('promise_handed_over')
      }
      // Decided before the model was asked (mustHandOver): it goes to a
      // person with the reply, whatever the model made of it. Its own reason,
      // when it gave one, is kept; a "no reply" has nothing to go with.
      if (mustHandOver && !handedOver && reply && !isNoReply(reply)) {
        handedOver = mustHandOver
        checks.push('form_handed_over')
      }
      // Handed to a team that is not there until another day: the reply
      // says which day, never "en breve" (28 Nov 2026).
      if (handedOver && opts.teamBackOn && reply && !isNoReply(reply) && language !== 'fr') {
        const told = withTeamBackOn(reply, opts.teamBackOn, language === 'en' ? 'en' : 'es')
        if (told !== reply) {
          checks.push('team_back_on_said')
          return run(told, false)
        }
      }
      return run(reply, false)
    }

    // What it wrote beside an offer: sent in front of the reply that follows
    // (withOfferLead), or as the reply should that come back empty. The last
    // offer's words only: an earlier offer's are not this one's.
    if (uses.some((use) => use.name === 'offer_times')) offerWords = ownWords(message.content)
    // The whole turn goes back, thinking blocks included and unchanged, and
    // every result in one message.
    messages.push({ role: 'assistant', content: message.content })
    const lookup = opts.findFreeTimes
    // One after another, not in parallel: two book_appointment calls in one
    // turn must not both pass the "already booked in this reply" check.
    const results: Anthropic.ToolResultBlockParam[] = []
    for (const use of uses) {
      results.push(
        await (async (): Promise<Anthropic.ToolResultBlockParam> => {
        let result: { content: string; isError: boolean }
        if (use.name === 'book_appointment' && opts.book && mustHandOver) {
          result = { content: 'Not booked: what they wrote in the clinic\'s form goes to the chiropractor first. Do not say anything is booked and do not offer times: tell them the chiropractor will write to them. Still answer anything else they asked that you can answer (a price, the address, the hours).', isError: true }
        } else if (use.name === 'book_appointment' && opts.book) {
          result = await opts.book(use.input).catch((err) => {
            console.error('[receptionist] book_appointment failed:', (err as Error)?.message ?? err)
            return { content: 'The booking could not be made. Do not say it is booked: call hand_over_to_colleague with the day, time and type they accepted.', isError: true }
          })
          if (!result.isError) {
            booked = true
            bookedVisit = true
            // "Already done" (the same visit asked for twice) books nothing new:
            // a visit booked in code before the model was asked stays this reply's.
            bookedDetails = (result as { booked?: BookedDetails }).booked ?? bookedDetails
          }
        } else if (use.name === 'cancel_appointment' && opts.cancel) {
          result = await opts.cancel(use.input).catch((err) => {
            console.error('[receptionist] cancel_appointment failed:', (err as Error)?.message ?? err)
            return { content: 'The visit could not be cancelled. Do not say it is cancelled: call hand_over_to_colleague saying which visit they want cancelled.', isError: true }
          })
          if (!result.isError) booked = true
        } else if (use.name === 'ask_why_cancelled' && opts.askWhyCancelled) {
          result = await opts.askWhyCancelled(use.input).catch((err) => {
            console.error('[receptionist] ask_why_cancelled failed:', (err as Error)?.message ?? err)
            return { content: 'The reasons cannot be sent. Ask them in one short sentence why they cannot come, without listing reasons.', isError: true }
          })
          if (!result.isError) choices = 'cancellation_reason'
        } else if (use.name === 'offer_times' && offerTimes && opts.heldTime) {
          // They already chose one (13 Nov 2026: asked for a daughter's name
          // instead of booking, the time was lost): not offered away now.
          result = { content: `Not offered: they already chose ${opts.heldTime.date} at ${opts.heldTime.time}, and it is held for them. Book that time, or ask only for what the booking still needs. Offer other times only if they say that one no longer suits them.`, isError: true }
        } else if (use.name === 'offer_times' && offerTimes && opts.questionsFirst && !askedFirst) {
          askedFirst = true
          checks.push('questions_first')
          result = { content: `Not offered. ${QUESTIONS_FIRST_NOTE}`, isError: true }
        } else if (use.name === 'offer_times' && offerTimes) {
          result = await offerTimes(use.input, lookedUp).catch((err) => {
            console.error('[receptionist] offer_times failed:', (err as Error)?.message ?? err)
            return { content: 'The buttons cannot be sent. Offer the times in words only.', isError: true }
          })
          if (!result.isError) choices = 'times'
        } else if (use.name === 'write_back_on' && opts.writeBack) {
          result = await opts.writeBack(use.input).catch((err) => {
            console.error('[receptionist] write_back_on failed:', (err as Error)?.message ?? err)
            return { content: 'It could not be arranged. Do not promise to write: tell them they can write whenever they know.', isError: true }
          })
          // "Mi compañera te escribirá el lunes" is that day's task already:
          // not a promise to hand over now.
          if (!result.isError && /^Done: a colleague will write/.test(result.content)) colleagueWritesOnTheDay = true
        } else if (use.name === 'record_cancellation_reason' && opts.cancellationReason) {
          result = await opts.cancellationReason(use.input).catch((err) => {
            console.error('[receptionist] record_cancellation_reason failed:', (err as Error)?.message ?? err)
            return { content: 'It could not be recorded. Just answer them.', isError: true }
          })
          if (!result.isError && reasonAsksForTimes(result.content)) reasonWantsTimes = true
        } else if (use.name === 'give_visit_to' && opts.give) {
          result = await opts.give(use.input).catch((err) => {
            console.error('[receptionist] give_visit_to failed:', (err as Error)?.message ?? err)
            return { content: 'The visit could not be changed. Do not say it is changed: call hand_over_to_colleague saying whose it is, with their name and mobile.', isError: true }
          })
          if (!result.isError) booked = true
        } else if (use.name === 'stop_follow_ups' && opts.stopFollowUps) {
          result = await opts.stopFollowUps(use.input).catch((err) => {
            console.error('[receptionist] stop_follow_ups failed:', (err as Error)?.message ?? err)
            return { content: 'It could not be done. Call hand_over_to_colleague saying they have left, so a colleague takes them off the follow-ups.', isError: true }
          })
        } else if (use.name === 'stop_earlier_time_offers' && opts.stopEarlier) {
          result = await opts.stopEarlier(use.input).catch((err) => {
            console.error('[receptionist] stop_earlier_time_offers failed:', (err as Error)?.message ?? err)
            return { content: 'It could not be done. Call hand_over_to_colleague saying they do not want to be offered an earlier time.', isError: true }
          })
        } else if (use.name === 'add_to_waitlist' && opts.waitlist) {
          result = await opts.waitlist(use.input).catch((err) => {
            console.error('[receptionist] add_to_waitlist failed:', (err as Error)?.message ?? err)
            return { content: 'They could not be added to the waiting list. Call hand_over_to_colleague saying when they can come.', isError: true }
          })
        } else if (use.name === 'find_free_times' && lookup) {
          result = await lookup(use.input).catch((err) => {
            console.error('[receptionist] find_free_times failed:', (err as Error)?.message ?? err)
            return { content: 'The calendar could not be read. Do not offer a time: say your colleague will confirm an exact time shortly.', isError: true }
          })
          if (!result.isError) {
            const { source, next } = result as { source?: FreeTimesSource; next?: FreeTimesSource }
            if (source) lookedUpTimes.push(source)
            if (next) lookedUpTimes.push(next)
            lastLookup = (use.input ?? {}) as Record<string, unknown>
            const looked = (use.input ?? {}) as { any_chiropractor?: unknown; chiropractor?: unknown; for_name?: unknown }
            lookedUp = { anyChiropractor: looked.any_chiropractor === true, chiropractor: typeof looked.chiropractor === 'string' ? looked.chiropractor : null, forName: typeof looked.for_name === 'string' ? looked.for_name : null }
          }
        } else if (use.name === 'hand_over_to_colleague' && opts.handOver) {
          const reason = String((use.input as { reason?: unknown })?.reason ?? '').trim().slice(0, 300)
          // The handover stands either way: a reason that says nothing is
          // asked for again, never a cause to lose the handover itself.
          const refusal = mustHandOver ? null : opts.refuseHandOver?.(reason) ?? null
          if (refusal) {
            result = { content: refusal, isError: true }
          } else if (handoverReasonSaysNothing(reason)) {
            handedOver = handedOver ?? UNEXPLAINED_HANDOVER_REASON
            result = { content: `Your colleagues have been told, but "${reason}" tells them nothing. Call hand_over_to_colleague again with the reason as one full sentence in Spanish: what the person needs and why you handed it over.`, isError: true }
          } else {
            handedOver = reason
            // Handed over for what their form said, not for what they asked:
            // the question still gets its answer in the last message.
            result = mustHandOver
              ? { content: 'Done: the chiropractor has been told, and you will not answer in this conversation until someone at the clinic has. Now write your last message, in two parts: first answer what they asked in their last message (a price they asked for, written as your list of prices writes it), then tell them you have passed what they described on to the chiropractor, who will write to them. Do not offer times and do not promise when.', isError: false }
              : { content: opts.teamBackOn ? `Done: your colleagues have been told, and you will not answer in this conversation until one of them has. ${teamBackOnNote(opts.teamBackOn)} Now write your last message.` : 'Done: your colleagues have been told, and you will not answer in this conversation until one of them has. Now write your last message: tell them your colleague will pick this up shortly. Do not promise a time.', isError: false }
          }
        } else {
          result = { content: `There is no tool called ${use.name}.`, isError: true }
        }
        if (!result.isError && (use.name === 'book_appointment' || use.name === 'cancel_appointment' || use.name === 'give_visit_to')) {
          for (const t of clockTimes(JSON.stringify(use.input ?? {}))) done.add(t)
        }
        toolUses.push({ name: use.name, input: (use.input ?? {}) as Record<string, unknown>, ok: !result.isError, ...(result.isError ? { error: result.content } : {}) })
        // Told, so it does not write them again: they go out in front of its reply (withOfferLead).
        if (use.name === 'offer_times' && !result.isError && offerWords) result = { ...result, content: `${result.content} ${OFFER_LEAD_NOTE}` }
        return { type: 'tool_result', tool_use_id: use.id, content: result.content, is_error: result.isError }
        })(),
      )
    }
    messages.push({ role: 'user', content: results })
  }
}

/** What a reply gets wrong that it has not been sent back for yet, with the note it goes back with. */
function replySlip(
  text: string,
  on: { offering: boolean; asked: string; lookedUp: boolean; canLook: boolean; questionsFirst: boolean; handedOver: boolean },
  sent: ReadonlySet<string>,
): { check: string; note: string } | null {
  const slips: [string, () => string | null][] = [
    ['note_to_self_rewritten', () => { const said = noteToSelf(text); return said && noteToSelfNote(said) }],
    ['no_times_rewritten', () => (!on.offering && announcesNoTimes(text) ? ANNOUNCES_NO_TIMES_NOTE : null)],
    ['week_denied_rewritten', () => (!on.offering && !on.lookedUp && on.canLook && deniesForTheWeek(text) ? DENIED_FOR_THE_WEEK_NOTE : null)],
    ['closed_day_rewritten', () => (!on.offering && !on.handedOver && closedDayAndNothingElse(text, on.asked) ? CLOSED_DAY_NOTE : null)],
    ['they_will_write_rewritten', () => (saysTheyWillWrite([on.asked]) && offersToWrite(text) ? THEY_WILL_WRITE_NOTE : null)],
    ['question_unanswered_rewritten', () => { const what = on.questionsFirst || on.handedOver ? null : unansweredQuestion(on.asked, text); return what && unansweredQuestionNote(what) }],
  ]
  for (const [check, find] of slips) {
    if (sent.has(check)) continue
    const note = find()
    if (note) return { check, note }
  }
  return null
}

/** The words every reply is put right in, once written: the clinic's, the team's and the visit's. */
function houseWords(text: string, on: { language: SlotLanguage; gender: 'male' | 'female' | null; teamNames: string[]; bookedWith: string | null; theirWords: string }): string {
  const named = onlyTheirPractitioner(text, on.bookedWith, on.teamNames, on.theirWords)
  if (on.language !== 'es') return named
  const only = on.teamNames.length === 1 ? (on.teamNames[0]!.trim().split(/\s+/)[0] ?? null) : null
  return oneColleague(withTeamGender(withoutClinicWord(named), on.gender, only))
}

const HAND_OVER: Anthropic.Tool = {
  name: 'hand_over_to_colleague',
  description:
    'Passes this conversation to a person at the clinic. Call it whenever a rule under "Stop and hand over to a person when" applies, when they want something you cannot do, or when you are not sure what to answer. Your colleagues are notified and you stop answering here until one of them has written. After calling it, tell the person your colleague will pick this up shortly.',
  input_schema: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'For your colleagues, in one short sentence in Spanish whatever language the conversation is in: what they need and why you handed it over. It is shown to them as written, after "Motivo:".' },
    },
    required: ['reason'],
    additionalProperties: false,
  },
}

const WEEKDAYS: [string, string][] = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']]

/**
 * Which weekdays these chiropractors work, in a sentence for the model --
 * "Natacha Felix works on Tuesday, Wednesday and Thursday." -- or that one can
 * no longer be booked online. Null when it cannot be told (no hours set, a
 * read that failed): then the calendar really is the unknown.
 */
async function workingDaysOf(client: SupabaseClient<Database>, accountId: string, ids: string[]): Promise<string | null> {
  const { data, error } = await client.from('team_members').select('id, full_name, business_hours, online_booking_enabled').eq('account_id', accountId).in('id', ids)
  if (error || !data?.length) return null
  // One-off days too: a Friday opened for somebody who never works Fridays
  // is a day they work (oneOffDaysNote, 4 Dec 2026).
  const oneOff = await loadOneOffDays(client, accountId, ids)
  const lines = (data as { id: string; full_name: string | null; business_hours: Record<string, unknown> | null; online_booking_enabled: boolean | null }[]).map((m) => {
    const name = m.full_name || 'Their chiropractor'
    if (m.online_booking_enabled === false) return `${name} cannot be booked by you at the moment.`
    const hours = m.business_hours ?? null
    if (!hours) return null
    const worksOn = (key: string) => Array.isArray(hours[key]) && (hours[key] as unknown[]).length > 0
    const days = WEEKDAYS.filter(([key]) => worksOn(key)).map(([, day]) => day)
    if (!days.length) return null
    return `${name} works on ${days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}` : days[0]}${oneOffDaysNote(oneOff.get(m.id), worksOn)}.`
  })
  if (lines.some((line) => line === null)) return null
  return lines.join(' ')
}
