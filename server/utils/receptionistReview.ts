import type Anthropic from '@anthropic-ai/sdk'
import type { ReceptionistRun, ReceptionistRunOptions } from '~/server/utils/receptionistModel'
import type { OfferDraft } from '~/server/utils/receptionistBooking'
import { QUESTIONS_FIRST_NOTE, givesBeforeAsking } from '~/utils/receptionistQuestionsFirst'
import { givenName } from '~/utils/receptionistClinic'
import { FREE_TIMES_MAX_DAYS } from '~/utils/receptionistSlots'
import { briefingLeak } from '~/utils/receptionistGuard'
import { isNoReply } from '~/utils/receptionistAutoReply'
import { FIXED_IN_CODE, draftBookingClaim, draftClaimNote, fixStyle, styleNote, styleProblems, withoutDraftClaim, type StyleContext } from '~/utils/receptionistStyle'
import type { OfferedSlot, SlotLanguage } from '~/utils/receptionistConversion'
import { confirmationInWords, confirmationIsPlain, offerInWords, slotClock, withOfferLead, withoutRestartedParagraphs, withoutSelfCorrection, wordsMatchOffer, type BookedDetails } from '~/utils/receptionistOffers'
import { clockTimes, misstatedVisitNote, misstatedVisitTime, offeredTimeCount, tooManyTimesNote, unbookedClaim, unbookedClaimNote } from '~/utils/receptionistHistory'
import type { PolicyDecision } from '~/utils/receptionistPolicy'
import { colleaguePromise, colleaguePromiseReason } from '~/utils/receptionistFollowThrough'
import { bareOnlyClaim, claimCovered, claimEndOnClosedDay, contradictingTimes, fullClaimNote, nextFreeNote, nextFreeTimes, noFreeTimeClaim, onlyClaimNote, onlyFreeTimeClaim, otherFreeTimes, skippedFreeTime, skippedNote, type FreeTimesSource } from '~/utils/receptionistFullClaims'
import type { theirLanguage } from '~/utils/receptionistLanguageCheck';
import { languageNote, languageProblem } from '~/utils/receptionistLanguageCheck'
import { NO_TIME_SUITS_NOTE, REASON_TIMES_NOTE, REPEATED_OFFER_NOTE, closesWithWriteToUs, noTimeSuits, rejectedTimesNote, rejectedTimesOfferedAgain, sameTimesAsLastOffer } from '~/utils/receptionistRepeatOffer'
import { shiftDate } from '~/utils/automationTriggerMatch'
import type { impossibleTime} from '~/utils/receptionistAskedTimes';
import { callsTimeInvalid, declinedNote, declinesForDistanceOrMoney, impossibleTimeNote } from '~/utils/receptionistAskedTimes'
import { withTeamBackOn } from '~/utils/receptionistHandover'
import { bookedPriceNote, misstatedBookedPrice, withBookedPrice } from '~/utils/receptionistBookedPrice'
import type { teamGender} from '~/utils/receptionistReplyChecks';
import { ANNOUNCES_NO_TIMES_NOTE, CLOSED_DAY_NOTE, DENIED_FOR_THE_WEEK_NOTE, THEY_WILL_WRITE_NOTE, announcesNoTimes, closedDayAndNothingElse, deniesForTheWeek, noteToSelf, noteToSelfNote, offersToWrite, oneColleague, onlyTheirPractitioner, saysTheyWillWrite, unansweredQuestion, unansweredQuestionNote, withRightWeek, withTeamGender, withoutClinicWord, withoutEmptyAnnouncement, withoutNotesToSelf, withoutOfferToWrite, withoutRepeats, wrongWeek, wrongWeekNote } from '~/utils/receptionistReplyChecks'

// The review layer: what stands between the words the model wrote and the
// person they are for. receptionistModel.ts runs the tools; when the model
// ends its turn, the reply comes here and goes through REPLY_CHECKS, one
// after another, in that order.
//
// A check reads the draft and says one of four things:
//   - nothing (null): it is fine, or the check put it right itself (draft.text);
//   - again(note): back to the model, once, with what was wrong;
//   - { send }: this is the reply, and no later check applies;
//   - WITHHOLD: nothing goes out, and a person gets the conversation.
//
// To add one: write it beside the others, put it in REPLY_CHECKS where it
// belongs, and push its name to `did.checks` when it fires -- that is what
// receptionist_reply_traces counts. The order matters and is pinned in
// tests/unit/receptionist-review.test.ts: what is true (times, prices, the
// diary) is settled before how it is said, and what was sent back once goes
// through every check again.

/** What the receptionist did in this reply so far. The tools write it; the checks read it. */
export interface ReplyState {
  /** The names of the checks that fired, for the reply's trace. */
  checks: string[]
  /** What this reply was already sent back for: each goes back once. */
  sentBack: Set<string>
  /** A booking's confirmation names its time (and a move, the old one too; a cancellation, the one that was): not an offer, so not counted. */
  booked: boolean
  /** A visit booked or moved in this reply (not one cancelled): nothing is left to tap. */
  bookedVisit: boolean
  /** What book_appointment booked or moved in this reply. */
  bookedDetails: BookedDetails | null
  /** The times the booking tools confirmed in this reply. */
  done: Set<string>
  handedOver: string | null
  choices: ReceptionistRun['choices']
  offeredSlots: OfferedSlot[]
  offer: OfferDraft | null
  /** What it wrote beside its last offer_times call. */
  offerWords: string
  /** What find_free_times answered in this reply. */
  lookedUpTimes: FreeTimesSource[]
  /** What it last asked find_free_times for. */
  lastLookup: Record<string, unknown>
  /** write_back_on arranged a day a colleague writes on (past WhatsApp's window). */
  colleagueWritesOnTheDay: boolean
  /** A cancellation reason recorded whose instruction is to offer two times (reasonAsksForTimes). */
  reasonWantsTimes: boolean
  /** Giving before asking (questionsFirst) went back once, from here or from offer_times. */
  askedFirst: boolean
}

/** What is known before the model writes: the run's options, and their side of the conversation. */
export interface ReplyContext {
  opts: ReceptionistRunOptions
  /** The language they write in, from their own messages; null when it cannot be told. */
  theirs: ReturnType<typeof theirLanguage>
  /** The language the words written in code go out in. */
  language: SlotLanguage
  /** A clock time of theirs that cannot be one ("13:90"). */
  impossible: ReturnType<typeof impossibleTime>
  /** A handover decided before the model was asked (policyFor). */
  policy: PolicyDecision | null
  /** Their last message, whole. */
  theirLastWords: string
  /** The clinic's last message, to tell an offer of the same times again. */
  lastClinicMessage: string | null
  /** Whether the team is all men or all women. */
  gender: ReturnType<typeof teamGender>
  styleContext: StyleContext
}

export interface ReplyDraft {
  on: ReplyContext
  did: ReplyState
  /** The reply as it stands: a check that can put it right in code does, here. */
  text: string
  /** Times to tap go with it. */
  offering: boolean
  /** What it says is full, as the full-dates check read it, for the ones after it. */
  full: { claim: ReturnType<typeof noFreeTimeClaim>; contradicted: boolean; sources: FreeTimesSource[] }
}

export type Verdict = null | { again: string } | { send: string } | { withhold: true }

export interface ReplyCheck {
  name: string
  check: (draft: ReplyDraft) => Verdict | Promise<Verdict>
}

const WITHHOLD: Verdict = { withhold: true }

/**
 * Every note that sends a reply back to be written again says it was never
 * sent. Told its reply claimed a booking it had not made, the receptionist
 * wrote "corrijo mi mensaje anterior: todavía no está reservada" -- a
 * correction of a message the person never saw (4 Dec 2026).
 */
export const NOT_SENT_NOTE = ' That reply has NOT been sent: they never saw it. Write the new one as if it were the first -- never say you are correcting or rectifying anything, or that an earlier message was a mistake ("corrijo", "rectifico", "mi mensaje anterior").'

const again = (note: string): Verdict => ({ again: `${note}${NOT_SENT_NOTE}` })

const emptyReplyNote = (language: SlotLanguage) => `Your reply had no text, so nothing would reach them. Write the message to send them now, in ${language === 'en' ? 'English' : 'Spanish'} unless they write in another language: if you offered times with offer_times, name those same times in words and ask which they prefer. Do not call offer_times again for them.`

/** The reply has words to send: not empty, and not the mark for "nothing to answer". */
const says = (text: string) => Boolean(text) && !isNoReply(text)

const wordsOfOffer = (d: ReplyDraft) => offerInWords(d.did.offer?.slots ?? d.did.offeredSlots, d.on.language)

const wordsMatch = (d: ReplyDraft, words: string) => wordsMatchOffer(clockTimes(words), d.did.offeredSlots, { standing: d.on.opts.standingTimes, max: d.on.opts.maxTimesPerReply })

// ── The words themselves: put together from what it did ──────────────────

function restartedParagraphs(d: ReplyDraft): Verdict {
  const tidied = withoutRestartedParagraphs(d.text)
  if (tidied !== d.text) {
    d.text = tidied
    d.did.checks.push('restarted_paragraph_dropped')
  }
  return null
}

/**
 * No words: what it did says what to send. The times it offered are data, and
 * so is the visit it booked -- the words are written from them, at once,
 * rather than asked for again or the person passed on for want of a sentence.
 */
function offerWithoutWords(d: ReplyDraft): Verdict {
  const { offerWords, checks } = d.did
  if (!d.text && d.offering) {
    d.text = offerWords && wordsMatch(d, offerWords) ? offerWords : withOfferLead(offerWords, wordsOfOffer(d))
    checks.push(d.text === offerWords ? 'empty_offer_words_used' : 'empty_offer_in_code')
  } else if (d.text && d.offering && offerWords) {
    // What it wrote beside offer_times -- the greeting, the answer to
    // what they asked -- goes in front of the times (withOfferLead).
    const whole = withOfferLead(offerWords, d.text)
    if (whole !== d.text) {
      d.text = whole
      checks.push('offer_lead_kept')
    }
  }
  return null
}

/** The same sentence twice, once from each of the two turns. */
function repeats(d: ReplyDraft): Verdict {
  if (!says(d.text)) return null
  const once = withoutRepeats(d.text)
  if (once !== d.text) {
    d.text = once
    d.did.checks.push('repeat_dropped')
  }
  return null
}

/** "Corrijo lo anterior" in front of times the diary was checked for (withoutSelfCorrection): the sentence goes. */
function selfCorrection(d: ReplyDraft): Verdict {
  if (!d.text || !d.offering) return null
  const plain = withoutSelfCorrection(d.text)
  if (plain !== d.text) {
    d.text = plain
    d.did.checks.push('self_correction_dropped')
  }
  return null
}

/**
 * A finished turn with no words in it. Haiku did this on 22 Nov 2026: it
 * looked up the days a patient gave, called offer_times with two good times,
 * and ended the next turn empty -- the times were already "said" to it. Empty
 * reads as refused, so a move it had done right went to a person at 23:11 on
 * a Sunday. Written from the booking when there is one, and otherwise sent
 * back once to write the reply.
 */
function emptyReply(d: ReplyDraft): Verdict {
  const { did } = d
  if (!d.text && did.bookedDetails && confirmationIsPlain(did.bookedDetails)) {
    d.text = confirmationInWords(did.bookedDetails, d.on.language)
    did.checks.push('empty_confirmation_in_code')
  }
  if (d.text || did.sentBack.has('empty')) return null
  did.sentBack.add('empty')
  did.checks.push('empty_rewritten')
  return { again: emptyReplyNote(d.on.language) }
}

/**
 * The words under which the buttons go have to offer those times: one left
 * out, or more times than the clinic allows, and the words are written from
 * the buttons instead of sent back to be written again.
 */
function wordsOfTheButtons(d: ReplyDraft): Verdict {
  if (!d.offering || !says(d.text) || wordsMatch(d, d.text)) return null
  // Its own sentences -- the answer to what they asked -- stay in front:
  // the price somebody asked for went with the words (20 Dec 2026).
  d.text = withoutRepeats(withOfferLead(d.text, wordsOfOffer(d)))
  d.did.checks.push('offer_words_in_code')
  return null
}

// ── What it says is true: times, bookings, prices, the diary ─────────────

/** A price or a time in a reply that was to ask first. */
function questionsFirst(d: ReplyDraft): Verdict {
  const { did } = d
  if (!d.on.opts.questionsFirst || did.askedFirst || did.booked || !d.text || did.handedOver || !givesBeforeAsking(d.text)) return null
  did.askedFirst = true
  did.checks.push('questions_first')
  return again(QUESTIONS_FIRST_NOTE)
}

function tooManyTimes(d: ReplyDraft): Verdict {
  const { did } = d
  const max = d.on.opts.maxTimesPerReply
  // Words that go with buttons were checked against them just above.
  const offered = max && !did.booked && !did.sentBack.has('times') && !d.offering ? offeredTimeCount(d.text) : 0
  if (!max || offered <= max) return null
  did.sentBack.add('times')
  did.checks.push('times_rewritten')
  return again(tooManyTimesNote(offered, max))
}

/**
 * Told it was booked, they come to a visit nobody has. A second attempt goes
 * to a person instead (refused, so handed over).
 */
function bookingItDidNotMake(d: ReplyDraft): Verdict {
  const { did, on } = d
  const { opts, lastClinicMessage } = on
  const claim = opts.book && d.text ? unbookedClaim(d.text, did.done, opts.standingTimes ?? new Set()) : null
  if (!claim) return null
  if (did.sentBack.has('claim')) {
    console.warn(`[receptionist] withheld a reply for ${opts.logLabel}: it states a booking it did not make`)
    did.checks.push('claim_withheld')
    return WITHHOLD
  }
  did.sentBack.add('claim')
  did.checks.push('claim_rewritten')
  return again(unbookedClaimNote(claim, { noVisits: (opts.standingTimes?.size ?? 0) === 0, held: opts.heldTime ?? null, chosenFromOffer: Boolean(lastClinicMessage) && [...clockTimes(claim)].some((t) => clockTimes(lastClinicMessage!).has(t)) }))
}

/**
 * Without book_appointment -- a draft, or a clinic that does not let it book
 * -- nothing it says is booked: "te lo dejo reservado" in a draft (10 and 11
 * Dec 2026) goes back once, and is turned into a proposal in code the second
 * time (utils/receptionistStyle.ts).
 */
function bookingInADraft(d: ReplyDraft): Verdict {
  const { did } = d
  const standing = d.on.opts.standingTimes ?? new Set<string>()
  const claim = !d.on.opts.book && says(d.text) ? draftBookingClaim(d.text, did.done, standing) : null
  if (!claim) return null
  if (!did.sentBack.has('draft_claim')) {
    did.sentBack.add('draft_claim')
    did.checks.push('draft_claim_rewritten')
    return again(draftClaimNote(claim))
  }
  d.text = withoutDraftClaim(d.text, did.done, standing)
  did.checks.push('draft_claim_mended')
  return null
}

/**
 * Their visit's time is the diary's: a reply giving it another, because they
 * insisted, goes back once and is refused the second time.
 */
function visitTime(d: ReplyDraft): Verdict {
  const { did } = d
  const { opts } = d.on
  // The times offer_times offered in this reply are offers, not their
  // visit's time: "Tu cita del miércoles 2 a las 12:00: te propongo el
  // jueves 3 a las 12:30..." was read as giving the visit 12:30, held back
  // twice and sent to Sonnet at fifty times the price (29 Nov 2026).
  const offeredClocks = d.offering ? did.offeredSlots.map(slotClock) : []
  const misstated = opts.standingTimes && d.text ? misstatedVisitTime(d.text, new Set([...did.done, ...offeredClocks]), opts.standingTimes) : null
  if (!misstated) return null
  if (!did.sentBack.has('visit_time')) {
    did.sentBack.add('visit_time')
    did.checks.push('visit_time_rewritten')
    return again(misstatedVisitNote(misstated, opts.standingTimes!))
  }
  // With times to tap, the code can word the offer itself: better
  // than nothing, or a second, dearer model.
  if (d.offering) {
    did.checks.push('visit_time_offer_in_code')
    return { send: wordsOfOffer(d) }
  }
  console.warn(`[receptionist] withheld a reply for ${opts.logLabel}: it gives a visit a time the diary does not have`)
  did.checks.push('visit_time_withheld')
  return WITHHOLD
}

/**
 * A first visit they already have costs what its own type costs: "La primera
 * visita cuesta 70 €" to someone booked on the 50 € offer (17 Dec 2026). Back
 * once with the right price; the second time the amount is put right here
 * (utils/receptionistBookedPrice.ts).
 */
function bookedPrice(d: ReplyDraft): Verdict {
  const { did } = d
  const price = d.on.opts.bookedPrice
  const wrong = price && says(d.text) ? misstatedBookedPrice(d.text, price, d.on.styleContext.lastInbound) : null
  if (wrong === null || !price) return null
  if (!did.sentBack.has('price')) {
    did.sentBack.add('price')
    did.checks.push('booked_price_rewritten')
    return again(bookedPriceNote(wrong, price))
  }
  const mended = withBookedPrice(d.text, wrong, price)
  if (mended !== d.text) {
    d.text = mended
    did.checks.push('booked_price_mended')
  }
  return null
}

/**
 * "No tenemos huecos por la mañana hasta el 14" while the list has a morning
 * in it (24 Nov 2026): back once with the times, refused the second time. Not
 * after a booking, which a second round must not be tempted to repeat.
 */
async function datesCalledFull(d: ReplyDraft): Promise<Verdict> {
  const { did } = d
  const { opts } = d.on
  const claim = opts.freeTimes && !did.booked && says(d.text) ? noFreeTimeClaim(d.text, opts.freeTimes.from, opts.teamNames) : null
  // A lookup narrowed to one chiropractor or someone else is what such a
  // sentence is then about, so the prompt's team-wide list does not count
  // against it.
  const allSources = () => (did.lookedUpTimes.some((source) => source.scoped) ? did.lookedUpTimes : [...did.lookedUpTimes, ...(opts.freeTimes ? [opts.freeTimes] : [])])
  // Days called full that nobody looked at: looked up now, so the claim
  // is read against the diary and not against what the model supposes
  // (the 29th and 30th refused without a look, 21 Dec 2026).
  if (claim && opts.findFreeTimes && !did.sentBack.has('full') && !did.sentBack.has('unchecked') && !claimCovered(claim, allSources())) {
    did.sentBack.add('unchecked')
    const last = shiftDate(claim.from, FREE_TIMES_MAX_DAYS - 1)
    const found = await opts.findFreeTimes({ ...did.lastLookup, from_date: claim.from, to_date: claim.to < last ? claim.to : last }).catch(() => null)
    if (found && !found.isError && found.source) {
      did.checks.push('unchecked_claim_looked_up')
      did.lookedUpTimes.push(found.source)
    }
  }
  const sources = allSources()
  const contradicted = claim ? contradictingTimes(claim, sources) : null
  d.full = { claim, contradicted: Boolean(contradicted), sources }
  if (!claim || !contradicted) return null
  if (did.sentBack.has('full')) {
    console.warn(`[receptionist] withheld a reply for ${opts.logLabel}: it calls dates full that have free times`)
    did.checks.push('full_claim_withheld')
    return WITHHOLD
  }
  did.sentBack.add('full')
  did.checks.push('full_claim_rewritten')
  return again(fullClaimNote(claim, contradicted))
}

/**
 * "El único hueco de la semana que viene por la tarde" while the list has
 * others that week (27 Nov 2026), and "esta semana no tenemos huecos"
 * followed by times a week later than the next free ones (26 Nov): back once
 * each time with the times; a second attempt goes as it is rather than leave
 * them without an answer.
 */
async function theOnlyTime(d: ReplyDraft): Promise<Verdict> {
  const { did } = d
  const { opts } = d.on
  if (!opts.freeTimes || did.booked || did.sentBack.has('full') || !says(d.text)) return null
  const claim = onlyFreeTimeClaim(d.text, opts.freeTimes.from, opts.teamNames)
  if (claim) {
    const others = otherFreeTimes(claim, d.full.sources)
    if (!others) return null
    did.sentBack.add('full')
    did.checks.push('only_claim_rewritten')
    return again(onlyClaimNote(claim, others))
  }
  // "Es el único hueco libre por ahora", with no dates to it, said after
  // looking two weeks ahead -- and two more offered to somebody else 38
  // minutes later (23 Dec 2026): the weeks after are looked at too.
  if (!opts.findFreeTimes) return null
  const bare = bareOnlyClaim(d.text, opts.freeTimes.from, shiftDate(opts.freeTimes.to, FREE_TIMES_MAX_DAYS), opts.teamNames)
  if (!bare) return null
  const from = shiftDate(opts.freeTimes.to, 1)
  const found = await opts.findFreeTimes({ ...did.lastLookup, from_date: from, to_date: shiftDate(from, FREE_TIMES_MAX_DAYS - 1) }).catch(() => null)
  const further = found && !found.isError && found.source ? [found.source] : []
  const more = otherFreeTimes(bare, [...d.full.sources, ...further])
  if (!more) return null
  did.lookedUpTimes.push(...further)
  did.sentBack.add('full')
  did.checks.push('only_claim_rewritten')
  return again(onlyClaimNote(bare, more))
}

/**
 * A week named that the times offered are not in (wrongWeek): "antes de la
 * semana que viene" is put right from the times; the rest goes back.
 */
function weekNamed(d: ReplyDraft): Verdict {
  const { did } = d
  const { opts, language } = d.on
  const misplaced = d.offering && opts.freeTimes && language === 'es' && says(d.text) ? wrongWeek(d.text, did.offeredSlots, opts.freeTimes.from) : null
  if (!misplaced) return null
  const mended = withRightWeek(d.text, did.offeredSlots)
  if (mended !== d.text) {
    d.text = mended
    did.checks.push('week_mended')
    return null
  }
  if (did.sentBack.has('week')) return null
  did.sentBack.add('week')
  did.checks.push('week_rewritten')
  return again(wrongWeekNote(misplaced, did.offeredSlots))
}

/** What a reply gets wrong that goes back once, whatever it is: its name in the trace, and the note it goes back with. */
const SLIPS: [string, (d: ReplyDraft) => string | null][] = [
  ['note_to_self_rewritten', (d) => { const said = noteToSelf(d.text); return said && noteToSelfNote(said) }],
  ['no_times_rewritten', (d) => (!d.offering && announcesNoTimes(d.text) ? ANNOUNCES_NO_TIMES_NOTE : null)],
  ['week_denied_rewritten', (d) => (!d.offering && !d.did.lookedUpTimes.length && d.on.opts.findFreeTimes && deniesForTheWeek(d.text) ? DENIED_FOR_THE_WEEK_NOTE : null)],
  ['closed_day_rewritten', (d) => (!d.offering && !goesToAPerson(d) && closedDayAndNothingElse(d.text, d.on.theirLastWords) ? CLOSED_DAY_NOTE : null)],
  ['they_will_write_rewritten', (d) => (saysTheyWillWrite([d.on.theirLastWords]) && offersToWrite(d.text) ? THEY_WILL_WRITE_NOTE : null)],
  ['question_unanswered_rewritten', (d) => { const what = d.on.opts.questionsFirst || goesToAPerson(d) ? null : unansweredQuestion(d.on.theirLastWords, d.text); return what && unansweredQuestionNote(what) }],
]

const goesToAPerson = (d: ReplyDraft) => Boolean(d.did.handedOver || d.on.policy)

/** Sent back only while nothing has been done that a second round could do again (utils/receptionistReplyChecks.ts). */
function slips(d: ReplyDraft): Verdict {
  const { did } = d
  if (did.booked || !says(d.text)) return null
  for (const [name, find] of SLIPS) {
    if (did.sentBack.has(name)) continue
    const note = find(d)
    if (!note) continue
    did.sentBack.add(name)
    did.checks.push(name)
    return again(note)
  }
  return null
}

/** The second time, what can be cut out in code is. */
function slipsCutOut(d: ReplyDraft): Verdict {
  if (!says(d.text)) return null
  let cut = d.text
  if (noteToSelf(cut)) cut = withoutNotesToSelf(cut)
  if (!d.offering && announcesNoTimes(cut)) cut = withoutEmptyAnnouncement(cut, d.on.language)
  if (saysTheyWillWrite([d.on.theirLastWords]) && offersToWrite(cut)) cut = withoutOfferToWrite(cut) ?? cut
  if (cut !== d.text) {
    d.text = cut
    d.did.checks.push('slip_mended')
  }
  return null
}

/**
 * "No tenemos huecos por la mañana hasta el domingo 20": the lead chose the
 * Sunday and was told the clinic is closed on Sundays (7 Dec 2026). The day a
 * claim runs to is the last one the clinic is open.
 */
function fullUntilAClosedDay(d: ReplyDraft): Verdict {
  const { claim, contradicted, sources } = d.full
  const closedEnd = claim && !contradicted ? claimEndOnClosedDay(claim.sentence, d.on.opts.freeTimes!.from, sources) : null
  if (claim && closedEnd && d.text.includes(claim.sentence)) {
    d.text = d.text.replace(claim.sentence, closedEnd)
    d.did.checks.push('closed_day_end_in_code')
  }
  return null
}

function weekSkipped(d: ReplyDraft): Verdict {
  const { did } = d
  const { claim, sources } = d.full
  const skipped = claim && d.offering && !did.sentBack.has('full') ? skippedFreeTime(claim, did.offeredSlots, sources) : null
  if (!claim || !skipped) return null
  did.sentBack.add('full')
  did.checks.push('skipped_week_rewritten')
  return again(skippedNote(claim, skipped))
}

/**
 * "No tenemos huecos en las próximas dos semanas", true, and nothing offered:
 * the next free ones are looked up here and offered in the same message
 * (nextFreeNote). Once; a second attempt goes as it is.
 */
async function fullAndNothingOffered(d: ReplyDraft): Promise<Verdict> {
  const { did } = d
  const { opts, lastClinicMessage } = d.on
  const { claim, contradicted } = d.full
  if (!claim || contradicted || d.offering || did.sentBack.has('next_free') || !opts.findFreeTimes || !opts.offerTimes || goesToAPerson(d) || opts.heldTime || (opts.questionsFirst && !did.askedFirst) || clockTimes(d.text).size > 0) return null
  did.sentBack.add('next_free')
  const from = shiftDate(claim.to, 1)
  const found = await opts.findFreeTimes({ ...did.lastLookup, from_date: from, to_date: shiftDate(from, FREE_TIMES_MAX_DAYS - 1) }).catch((err) => {
    console.error('[receptionist] could not look past the full dates:', (err as Error)?.message ?? err)
    return null
  })
  const source = found && !found.isError ? found.next ?? found.source : undefined
  const next = source ? nextFreeTimes(claim, source, lastClinicMessage) : []
  if (!found || !source || !next.length) return null
  did.lookedUpTimes.push(source)
  did.checks.push('next_free_offered')
  return again(nextFreeNote(claim, next, found.content))
}

// ── It answers what they said ────────────────────────────────────────────

/** "13:90 no es una hora válida": back once to ask what they meant. */
function impossibleTimeCalledInvalid(d: ReplyDraft): Verdict {
  const { did } = d
  const { impossible } = d.on
  if (!impossible || !d.text || did.sentBack.has('invalid_time') || !callsTimeInvalid(d.text)) return null
  did.sentBack.add('invalid_time')
  did.checks.push('invalid_time_rewritten')
  return again(impossibleTimeNote(impossible))
}

/**
 * The same two times they have just answered with something else ("por las
 * mañanas"), offered a third time to a lead (30 Nov 2026): back once to look
 * further ahead for what they asked. And a time they turned down in their
 * last message, offered again (rejectedTimesOfferedAgain): back once to look
 * for others.
 */
function sameTimesAgain(d: ReplyDraft): Verdict {
  const { did } = d
  const { lastClinicMessage, styleContext } = d.on
  if (!d.offering || did.sentBack.has('repeat') || !says(d.text)) return null
  if (sameTimesAsLastOffer(did.offeredSlots, lastClinicMessage)) {
    did.sentBack.add('repeat')
    did.checks.push('repeated_offer_rewritten')
    // What the reply answered beside the times is not to be lost with them.
    return again(`${REPEATED_OFFER_NOTE} If your reply also answered something they asked (a price, the insurance, the address), keep that answer in the new one.`)
  }
  const turnedDown = rejectedTimesOfferedAgain(did.offeredSlots, lastClinicMessage, styleContext.lastInbound)
  if (!turnedDown.length) return null
  did.sentBack.add('repeat')
  did.checks.push('rejected_offer_rewritten')
  return again(rejectedTimesNote(turnedDown))
}

/** None of the times can suit them, answered with "escríbenos cuando quieras" (noTimeSuits): back once to ask which days, or the list. */
function noneSuits(d: ReplyDraft): Verdict {
  const { did } = d
  if (d.offering || did.booked || did.sentBack.has('no_time') || !says(d.text) || !noTimeSuits(d.on.styleContext.lastInbound) || !closesWithWriteToUs(d.text)) return null
  did.sentBack.add('no_time')
  did.checks.push('no_time_suits_rewritten')
  return again(NO_TIME_SUITS_NOTE)
}

/** A no for the distance or the money, answered with times, a price or the address anyway (declinesForDistanceOrMoney): back once. */
function insistsAfterANo(d: ReplyDraft): Verdict {
  const { did } = d
  const declined = !did.sentBack.has('declined') && !did.booked && says(d.text) ? declinesForDistanceOrMoney(d.on.styleContext.lastInbound) : null
  if (!declined || !(d.offering || /\d\s*(?:€|euros?\b)|\$\s?\d/i.test(d.text) || clockTimes(d.text).size > 0)) return null
  did.sentBack.add('declined')
  did.checks.push('declined_rewritten')
  // No buttons under the reply it writes instead.
  did.offeredSlots = []
  did.offer = null
  did.choices = null
  return again(declinedNote(declined))
}

/**
 * A first visit cancelled "por motivos míos", recorded as "other" -- offer
 * two times in the same reply -- and closed with "escríbenos" instead (30 Nov
 * 2026): back once; a second attempt goes as it is.
 */
function reasonWithoutTimes(d: ReplyDraft): Verdict {
  const { did } = d
  if (!did.reasonWantsTimes || d.offering || did.bookedVisit || did.sentBack.has('reason') || !says(d.text)) return null
  did.sentBack.add('reason')
  did.checks.push('reason_times_rewritten')
  return again(REASON_TIMES_NOTE)
}

// ── How it is said ───────────────────────────────────────────────────────

/**
 * Their language, checked in code: "¿Also cancelo…?" in a Spanish reply (22
 * Nov 2026), or a reply in English to someone writing in Spanish. Back once;
 * if it is still wrong it goes as it is rather than leave them without an
 * answer. A booking's confirmation is checked too, for a whole reply in the
 * wrong language only: a daughter writing in Spanish for her mother, who
 * speaks English, got the confirmation entirely in English (30 Nov 2026). The
 * second round cannot book again: book_appointment refuses the same person
 * twice in one reply.
 */
function theirLanguageSpoken(d: ReplyDraft): Verdict {
  const { did } = d
  const problem = !did.sentBack.has('language') && says(d.text) ? languageProblem(d.text, d.on.theirs) : null
  if (!problem || (did.booked && problem.kind !== 'wrong_language')) return null
  did.sentBack.add('language')
  did.checks.push(problem.kind === 'wrong_language' ? 'language_rewritten' : 'english_words_rewritten')
  return again(languageNote(problem))
}

/**
 * The house style, checked in code (utils/receptionistStyle.ts): what needs
 * rewording goes back once -- not after a booking, which a second round must
 * not be tempted to repeat -- and the rest is mended here.
 */
function houseStyle(d: ReplyDraft): Verdict {
  const { did } = d
  const { opts, language, gender, theirLastWords } = d.on
  const { bookedDetails } = did
  // Who the times are with, and the type of a visit it booked or moved.
  const withWhom = d.offering ? [...new Set((did.offer?.slots ?? []).map((slot) => slot.practitionerName ?? '').filter(Boolean))] : []
  const style: StyleContext = { ...d.on.styleContext, ...(withWhom.length ? { offeredWith: withWhom } : {}), ...(bookedDetails ? { visitType: bookedDetails.typeName } : {}) }
  const needsWords = d.text ? styleProblems(d.text, opts.teamNames, style).filter((problem) => !FIXED_IN_CODE.includes(problem)) : []
  if (needsWords.length && !did.sentBack.has('style') && !did.booked) {
    did.sentBack.add('style')
    did.checks.push('style_rewritten')
    return again(styleNote(needsWords, language))
  }
  if (says(d.text)) d.text = fixStyle(d.text, opts.teamNames, style)
  if (says(d.text)) d.text = houseWords(d.text, { language, gender, teamNames: opts.teamNames ?? [], bookedWith: bookedDetails && !bookedDetails.moved && !bookedDetails.forSomeoneElse ? bookedDetails.practitionerName : null, theirWords: theirLastWords })
  return null
}

// ── Before it leaves ─────────────────────────────────────────────────────

function briefingLeaked(d: ReplyDraft): Verdict {
  const leak = d.text ? briefingLeak(d.text, d.on.opts.internalNotes) : null
  if (!leak) return null
  console.warn(`[receptionist] withheld a draft for ${d.on.opts.logLabel}: it ${leak}`)
  d.did.checks.push('briefing_withheld')
  return WITHHOLD
}

/** A promise that a colleague will do something is kept by telling one: the reply goes with a handover whether or not the model called it. */
function promiseKept(d: ReplyDraft): Verdict {
  const { did } = d
  const promise = d.on.opts.handOver && !did.handedOver && !did.colleagueWritesOnTheDay && says(d.text) ? colleaguePromise(d.text) : null
  if (promise) {
    did.handedOver = colleaguePromiseReason(promise)
    did.checks.push('promise_handed_over')
  }
  return null
}

/**
 * Decided before the model was asked (policyFor): it goes to a person with
 * the reply, whatever the model made of it. Its own reason, when it gave one,
 * is kept; a "no reply" has nothing to go with.
 */
function handoverDecidedBefore(d: ReplyDraft): Verdict {
  const { did } = d
  if (d.on.policy && !did.handedOver && says(d.text)) {
    did.handedOver = d.on.policy.reason
    did.checks.push(d.on.policy.check)
  }
  return null
}

/** Handed to a team that is not there until another day: the reply says which day, never "en breve" (28 Nov 2026). */
function dayTheTeamIsBack(d: ReplyDraft): Verdict {
  const { language, opts } = d.on
  if (!d.did.handedOver || !opts.teamBackOn || !says(d.text) || language === 'fr') return null
  const told = withTeamBackOn(d.text, opts.teamBackOn, language === 'en' ? 'en' : 'es')
  if (told !== d.text) {
    d.text = told
    d.did.checks.push('team_back_on_said')
  }
  return null
}

/** Every check a reply goes through, in order. */
export const REPLY_CHECKS: readonly ReplyCheck[] = [
  // The words themselves, put together from what it did.
  { name: 'restarted_paragraphs', check: restartedParagraphs },
  { name: 'offer_without_words', check: offerWithoutWords },
  { name: 'repeats', check: repeats },
  { name: 'self_correction', check: selfCorrection },
  { name: 'empty_reply', check: emptyReply },
  { name: 'words_of_the_buttons', check: wordsOfTheButtons },
  // What it says is true: times, bookings, prices, the diary.
  { name: 'questions_first', check: questionsFirst },
  { name: 'too_many_times', check: tooManyTimes },
  { name: 'booking_it_did_not_make', check: bookingItDidNotMake },
  { name: 'booking_in_a_draft', check: bookingInADraft },
  { name: 'visit_time', check: visitTime },
  { name: 'booked_price', check: bookedPrice },
  { name: 'dates_called_full', check: datesCalledFull },
  { name: 'the_only_time', check: theOnlyTime },
  { name: 'week_named', check: weekNamed },
  { name: 'slips', check: slips },
  { name: 'slips_cut_out', check: slipsCutOut },
  { name: 'full_until_a_closed_day', check: fullUntilAClosedDay },
  { name: 'week_skipped', check: weekSkipped },
  { name: 'full_and_nothing_offered', check: fullAndNothingOffered },
  // It answers what they said.
  { name: 'impossible_time', check: impossibleTimeCalledInvalid },
  { name: 'same_times_again', check: sameTimesAgain },
  { name: 'none_suits', check: noneSuits },
  { name: 'insists_after_a_no', check: insistsAfterANo },
  { name: 'reason_without_times', check: reasonWithoutTimes },
  // How it is said.
  { name: 'their_language', check: theirLanguageSpoken },
  { name: 'house_style', check: houseStyle },
  // Before it leaves.
  { name: 'briefing_leaked', check: briefingLeaked },
  { name: 'promise_kept', check: promiseKept },
  { name: 'handover_decided_before', check: handoverDecidedBefore },
  { name: 'day_the_team_is_back', check: dayTheTeamIsBack },
]

/** Runs a finished turn's words through every check: what to send, what to send back, or nothing at all. */
export async function reviewReply(text: string, on: ReplyContext, did: ReplyState, checks: readonly ReplyCheck[] = REPLY_CHECKS): Promise<Exclude<Verdict, null>> {
  const draft: ReplyDraft = { on, did, text, offering: did.choices === 'times' && did.offeredSlots.length > 0 && !did.bookedVisit, full: { claim: null, contradicted: false, sources: [] } }
  for (const { check } of checks) {
    const verdict = await check(draft)
    if (verdict) return verdict
  }
  return { send: draft.text }
}

/**
 * Sends a turn back with a note. A turn with nothing but thinking in it is
 * not repeated (an assistant turn needs words or a tool call): the note joins
 * the last message of theirs instead, which may hold tool results.
 */
export function sendBack(messages: Anthropic.MessageParam[], content: Anthropic.ContentBlock[], note: string): void {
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

/** The words every reply is put right in, once written: the clinic's, the team's and the visit's. */
function houseWords(text: string, on: { language: SlotLanguage; gender: 'male' | 'female' | null; teamNames: string[]; bookedWith: string | null; theirWords: string }): string {
  const named = onlyTheirPractitioner(text, on.bookedWith, on.teamNames, on.theirWords)
  if (on.language !== 'es') return named
  const only = on.teamNames.length === 1 ? (givenName(on.teamNames[0]) || null) : null
  return oneColleague(withTeamGender(withoutClinicWord(named), on.gender, only))
}
