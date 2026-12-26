import { appStoreUrl, playStoreUrl } from './appLinks'
import { formatMoney, type MoneyCurrency } from './money'
import { DEFAULT_CLINIC_TIMEZONE } from './clinicClock'
import { CONFIDENTIALITY_SECTION, promptSafeName } from './receptionistGuard'
import { escalationSection } from './receptionistBaseRules'
import type { PromptClinic, SeparateWork } from './receptionistClinic'
import { earlierVisitPromptSection } from './earlierVisitOffer'
import { audienceSection, type ChangeLimits, CONFIRM_BEFORE_BOOKING, familySection, phoneSharersSection, type PhoneSharer, laterPricesSection, minorsSection, offeredTypesSection, promptAmount, rescheduleSection, repeatChangeSection, someoneTheyBringSection, type PromptPackage, type BookedVisit, type PromptChild, type PromptRelative, type PromptType, type ReceptionistAudience } from './receptionistTypes'
import { receptionistBookingSection, receptionistClockSection, type ReceptionistAvailability } from './receptionistSlots'
import { WAITLIST_SECTION } from './receptionistHistory'
import { usualPartOfDaySection } from './receptionistHabits'
import type { PartOfDay } from './receptionistFullClaims'
import { clinicPromptPart, ROLE_HEADING, type ReceptionistPrompt } from './receptionistPrompt'

// What the receptionist knows about a patient when drafting a reply to them
// in the Inbox: their next visits, their care plan, what they owe. Read at
// the moment of drafting, by whoever asked for it -- so a member whose role
// cannot see money gets a draft that does not mention it either.
//
// The prompt is built here too (buildPatientReplyPrompt), out of the server
// code, so the wording the model is given can be pinned by a unit test.
export interface PatientReplyFacts {
  firstName: string | null
  /** priceCents: the price of the visit's type -- what this visit costs them, not the clinic's regular price. */
  upcoming: { startsAt: string; typeName: string | null; practitionerName: string | null; priceCents?: number | null }[]
  /** Visits from today on that are already cancelled, so "anula la del jueves" can be answered. */
  cancelledAhead?: { startsAt: string; typeName: string | null }[]
  lastVisitAt: string | null
  /** The type of that visit, which is what "otra cita" usually means. */
  lastVisitType?: string | null
  plan: { name: string; totalVisits: number | null; done: number; cadence: string } | null
  /**
   * An open package (bono) with sessions still to use. Counted in sessions,
   * not money, so a stored draft may mention it.
   */
  bono?: { name: string; sessionsLeft: number } | null
  /** Null when the asker cannot see money, or it could not be read. */
  outstandingCents: number | null
  /** The account's currency (accounts.region), for that amount; euros when left out. */
  currency?: MoneyCurrency
  /**
   * Their whole visit history, summarised (summariseVisitHistory). Without it
   * the receptionist sees only visits still booked from today and the last
   * one they attended -- so a patient who missed Thursday's visit and wrote
   * on Friday "I have the 29th noted down" had, as far as it could tell, no
   * visit at all, and was handed over instead of offered a time.
   */
  history?: VisitHistory | null
}

/** One past appointment, as read for the history summary. */
export interface PastVisit {
  startsAt: string
  /** appointments.status: completed, no_show, cancelled, or booked (never marked). */
  status: string
  typeName: string | null
  practitionerName: string | null
}

export interface VisitHistory {
  /** Visits they came to, ever. */
  attended: number
  /** Their first attended visit. */
  firstVisitAt: string | null
  /** The type and practitioner of most of their recent attended visits. */
  usualType: string | null
  usualPractitioner: string | null
  /** Their most recent appointment before now, whatever became of it. */
  latest: PastVisit | null
  /** Missed or cancelled in the last RECENT_MISS_DAYS, newest first, the latest excluded. */
  recentMisses: PastVisit[]
}

/** How far back missed and cancelled visits are listed: a pattern, not a record. */
export const RECENT_MISS_DAYS = 90
const MAX_RECENT_MISSES = 4
/** Recent attended visits that decide the usual type and practitioner. */
const USUAL_FROM = 10

function mostCommon(values: (string | null)[]): string | null {
  const counts = new Map<string, number>()
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best: string | null = null
  let most = 0
  // Ties go to the more recent, which comes first.
  for (const [v, n] of counts) if (n > most) { best = v; most = n }
  return best
}

/**
 * A few lines about someone's whole history, from their past appointments
 * (newest first). Not the list itself: forty rows of old visits are forty
 * chances to misread which one is meant, and every reply pays for them.
 * `attended` and `firstVisitAt` are counted separately, so a long history
 * read only in part still counts in full.
 */
export function summariseVisitHistory(
  past: PastVisit[],
  opts: { now: Date; attended: number; firstVisitAt: string | null },
): VisitHistory | null {
  if (past.length === 0 && opts.attended === 0) return null
  const sorted = [...past].sort((a, b) => b.startsAt.localeCompare(a.startsAt))
  const latest = sorted[0] ?? null
  const attendedRecent = sorted.filter((v) => v.status === 'completed').slice(0, USUAL_FROM)
  const since = opts.now.getTime() - RECENT_MISS_DAYS * 86400000
  const recentMisses = sorted
    .slice(1)
    .filter((v) => (v.status === 'no_show' || v.status === 'cancelled') && new Date(v.startsAt).getTime() >= since)
    .slice(0, MAX_RECENT_MISSES)
  return {
    attended: opts.attended,
    firstVisitAt: opts.firstVisitAt,
    usualType: mostCommon(attendedRecent.map((v) => v.typeName)),
    usualPractitioner: mostCommon(attendedRecent.map((v) => v.practitionerName)),
    latest,
    recentMisses,
  }
}

function outcome(status: string): string {
  if (status === 'completed') return 'they came'
  if (status === 'no_show') return 'they did NOT come (marked as missed)'
  if (status === 'cancelled') return 'it was cancelled'
  return 'whether they came was not recorded'
}

function visitLine(v: PastVisit, zone: string): string {
  const what = [v.typeName ? promptSafeName(v.typeName) : null, v.practitionerName ? `with ${promptSafeName(v.practitionerName)}` : null].filter(Boolean).join(' ')
  return `${when(v.startsAt, zone)}${what ? ` (${what})` : ''}`
}

function when(iso: string, timeZone: string) {
  return new Date(iso).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone })
}

export function patientFactsSection(f: PatientReplyFacts, timeZone: string | null | undefined): string {
  const zone = timeZone || DEFAULT_CLINIC_TIMEZONE
  const lines: string[] = []
  // A name the patient may have typed themselves: flattened, so it cannot
  // start a section of the prompt.
  const name = promptSafeName(f.firstName)
  // Told about "la primera visita de" himself, by name, a patient was
  // then asked for that person's mobile -- his own, the one it was writing
  // to (28 Oct 2026).
  if (name) lines.push(`- Name: ${name}. Unless they say they write for someone else, this is the person writing to you: the visits below are theirs. Speak to them, never about them by name, and never ask for their mobile: it is the number you are writing to.`)
  if (f.upcoming.length === 0) lines.push('- Next visit: nothing booked.')
  else {
    for (const [i, v] of f.upcoming.entries()) {
      const what = [v.typeName, v.practitionerName ? `with ${v.practitionerName}` : null].filter(Boolean).join(' ')
      const price = v.priceCents && v.priceCents > 0 ? `, ${promptAmount(v.priceCents, f.currency)}` : ''
      lines.push(`- ${i === 0 ? 'Next visit' : 'Then'}: ${when(v.startsAt, zone)}${what || price ? ` (${what}${price})` : ''}`)
    }
    // Booked on the 50 € first-visit offer, asked the price and told 70 €,
    // the regular first visit (17 Dec 2026).
    if (f.upcoming.some((v) => v.priceCents && v.priceCents > 0)) lines.push('- If they ask what a visit above costs ("¿precio de la sesión?"), give the price beside it: that is what this visit costs them, even where another price for that kind of visit appears in this prompt. Never name its type.')
  }
  if (f.cancelledAhead?.length) {
    lines.push(`- Already cancelled, no longer booked: ${f.cancelledAhead.map((v) => `${when(v.startsAt, zone)}${v.typeName ? ` (${v.typeName})` : ''}`).join('; ')}. If they ask to cancel or move one of these, tell them it is already cancelled, with its day and time, and offer another time only if they want one.`)
  }
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: zone })
  if (f.lastVisitAt) lines.push(`- Last visit they came to: ${day(f.lastVisitAt)}${f.lastVisitType ? ` (${f.lastVisitType})` : ''}`)
  const h = f.history
  if (h) {
    // Only when it is not the visit they came to, already said above.
    if (h.latest && h.latest.status !== 'completed') lines.push(`- Most recent appointment before now: ${visitLine(h.latest, zone)} -- ${outcome(h.latest.status)}.`)
    if (h.attended > 0) {
      const usual = [h.usualType ? promptSafeName(h.usualType) : null, h.usualPractitioner ? `with ${promptSafeName(h.usualPractitioner)}` : null].filter(Boolean).join(' ')
      lines.push(`- Visits they came to: ${h.attended}${h.firstVisitAt ? `, the first on ${day(h.firstVisitAt)}` : ''}${usual ? `; usually ${usual}` : ''}.`)
    }
    if (h.recentMisses.length) {
      lines.push(`- Also missed or cancelled in the last three months: ${h.recentMisses.map((v) => `${visitLine(v, zone)}, ${v.status === 'no_show' ? 'missed' : 'cancelled'}`).join('; ')}.`)
    }
  }
  if (f.plan) {
    if (f.plan.totalVisits === null) {
      lines.push(`- Care plan "${f.plan.name}": ongoing, with no end; ${f.plan.done} visits done${f.plan.cadence ? `, ${f.plan.cadence}` : ''}.`)
    } else {
      const left = Math.max(0, f.plan.totalVisits - f.plan.done)
      lines.push(`- Care plan "${f.plan.name}": ${f.plan.done} of ${f.plan.totalVisits} visits done, ${left} left${f.plan.cadence ? `, ${f.plan.cadence}` : ''}.`)
    }
  }
  if (f.bono && f.bono.sessionsLeft > 0) {
    lines.push(`- Package "${promptSafeName(f.bono.name) ?? 'bono'}": ${f.bono.sessionsLeft} session${f.bono.sessionsLeft === 1 ? '' : 's'} left to use.`)
  }
  if (f.outstandingCents !== null) {
    lines.push(f.outstandingCents > 0 ? `- Unpaid: ${formatMoney(f.outstandingCents, { currency: f.currency ?? 'EUR' })}.` : '- Unpaid: nothing.')
  }
  return `# What you already know about this patient\nFrom the clinic's records, as of now. Use it to answer; never contradict it, and never mention anything about them that is not here or in the conversation.\n\n${lines.join('\n')}`
}

/** The open package with the most sessions left, or null when none has any. */
export function openBono(rows: { package_name: string | null; sessions_total: number | null; sessions_used: number | null }[] | null): { name: string; sessionsLeft: number } | null {
  let best: { name: string; sessionsLeft: number } | null = null
  for (const row of rows ?? []) {
    const sessionsLeft = (row.sessions_total ?? 0) - (row.sessions_used ?? 0)
    if (sessionsLeft > 0 && (!best || sessionsLeft > best.sessionsLeft)) best = { name: row.package_name ?? 'Bono', sessionsLeft }
  }
  return best
}

/**
 * What someone who has been before is NOT offered. The clinic's knowledge
 * cards are written for people asking about a first visit, so without this a
 * patient last seen in 2024 asking a price was quoted "primera visita a 70 €",
 * and one with six sessions left on a bono, answering a recall message about
 * a reactivation visit, was offered the reactivation. Empty for a patient
 * record with no visit yet (a first visit booked from an ad, say): the first
 * visit and its price are still theirs.
 */
export function returningPatientSection(f: PatientReplyFacts, opts: { reactivationType?: string | null; now?: Date } = {}): string {
  const left = f.bono?.sessionsLeft ?? 0
  if (!f.lastVisitAt && left <= 0) return ''
  const lines = [
    `# They have been to the clinic before
This person is a returning patient, not someone new. Never offer them a first visit, never quote the first-visit price or the first-visit offer, and never treat a price question as one about a first visit: answer it with the session price from "Visits after the first (length and price), and bonos" (or the clinic knowledge, for anything not there), and about bonos only what that section says.`,
  ]
  if (left > 0) {
    lines.push(`They still have ${left} session${left === 1 ? '' : 's'} left on their package. A visit they book now uses one of them: offer their usual session (the type of their last visit, normally an adjustment), not a reactivation or report visit -- even if an earlier message in the conversation suggested one -- and do not quote a price for it. Offer times for it yourself rather than handing over; only hand over if they want to stop, pause or change the package.`)
  } else if (opts.reactivationType && f.lastVisitAt && lapsed(f.lastVisitAt, opts.now ?? new Date())) {
    // Back after a long break with nothing left to use: the clinic's own
    // visit for that, not the type of a visit a year ago (a report, say).
    // Its name is internal: "para ti sería una Reactivación paciente de 45
    // minutos" told a patient on 1 Dec 2026 what the clinic calls him, not
    // what he was booking.
    lines.push(`Their last visit was more than ${LAPSED_MONTHS} months ago and they have no package to use. If they want an appointment, offer "${opts.reactivationType}" -- not the type of their last visit, and not a report visit. Never call it a reactivation to them: it is "la cita", with its length and price.`)
  }
  return lines.join('\n\n')
}

/**
 * How to use the history. Written for the case that had no answer: someone
 * who missed a visit, got a call about it, and wrote with the date they had
 * noted. The records hold the answer; handing over only delays it, and over
 * a weekend past WhatsApp's 24-hour window.
 */
export function visitHistoryRule(f: PatientReplyFacts): string {
  if (!f.history) return ''
  return `If they mention a visit that is not under "Next visit" -- a date they have noted down, a call from the clinic about one -- answer from what you already know about them: say plainly what the records show (for example, that their visit was on Thursday 22 October at 19:45 and they did not come), without blame and without mentioning any fee or charge, and offer them a new time with their usual practitioner, as for any visit. Do not hand over just because what they remember differs from the records; hand over only if they say the records are wrong. Use the rest of their history to choose what to offer, not to recite it: never list their past visits back to them unasked, and never comment on how often they miss or cancel.`
}

/**
 * Someone who has moved away or will not be back. Handing it over only so a
 * person could take them off the recalls left them in them: on 25 Oct a
 * patient wrote that she had moved, got a kind goodbye, and stayed in the
 * queue for the next recall.
 */
export const LEFT_THE_CLINIC_LINE = 'If they say they have moved away, that they now see another chiropractor or go to another clinic, or that they will not be coming back to the clinic at all, call stop_follow_ups with their words, then say goodbye in one short sentence, without offering times. This replaces handing it over to a colleague, whatever the clinic knowledge says about it. Never call it for a later, a holiday, a trip, a busy few weeks or "not now".'

/** What the patient app holds for them, and whether they have it (patientAppSection). */
export interface PatientAppFacts {
  /** Exercises the clinic has given them that are still current; null when they could not be read. */
  exercises: number | null
  /** They have signed in to the app (or the web portal): patients.user_id is set. */
  hasAccount: boolean
  /** Their latest message came through the app. */
  writingFromApp: boolean
  /** accounts.slug: the clinic code the app asks for the first time it is opened. */
  clinicCode: string | null
}

/**
 * Where their home exercises are. "¿Me mandas los ejercicios que me indicó
 * la quiropráctica?", written from inside the app, was handed to a person to
 * send (4 Nov 2026) -- while the exercises, videos and all, were one tap away
 * in the app the patient was writing from. The answer is the app: where to
 * tap if they have it, how to get it if they do not.
 */
export function patientAppSection(app: PatientAppFacts, sendsItself: boolean): string {
  const ios = appStoreUrl()
  const stores = ios ? `the App Store (${ios}) or Google Play (${playStoreUrl()})` : `Google Play (${playStoreUrl()})`
  const code = app.clinicCode ? `enter the clinic code "${app.clinicCode}"` : 'enter the clinic code, which your colleague will give them'
  const lines = [
    `# Their exercises and the clinic's app
The exercises their chiropractor gives them for home -- each with its video or photo and instructions -- are in the clinic's patient app, QuiroFlow, which also shows their visits, payments and documents. Asking for their exercises, or to be sent them again, is not a clinical question and not one to hand over: the answer is where to find them in the app, in one or two sentences. Never say a colleague will send them, and never describe or explain the exercises themselves.
In the app they are on the home screen ("Inicio"): tap "Tus ejercicios" ("Your exercises" on a phone in English).`,
    // "¿Cómo se llamaba la app?" was handed over with "No tengo ese dato a
    // mano" (4 Nov 2026), and nobody at the clinic answered it.
    `Questions about the app itself -- what it is called, where to get it, how to get in -- are yours to answer from here: never hand them over and never say you do not have that information. It is called QuiroFlow${app.writingFromApp ? '.' : `, and they get it by downloading "QuiroFlow" from ${stores}, opening it and ${code}, then creating their account with the same email the clinic has for them.`}`,
    app.writingFromApp
      ? 'They are writing to you from the app right now, so they already have it: tell them where to tap.'
      : app.hasAccount
        ? 'They already have the app: tell them where to tap.'
        : 'They do not use the app yet. Offer it, with the steps above; their exercises appear on their own once they are in. Give each link once, and no other link.',
  ]
  if (app.exercises === 0) {
    lines.push(`Their chiropractor has not put any exercises in the app for them yet, so "Tus ejercicios" is not there. Say so, and that you will ask the chiropractor to add them; they will find them in the app once added. This is the one case to hand over${sendsItself ? ': call hand_over_to_colleague asking for their exercises to be added to the app' : ''}.`)
  } else if (app.exercises) {
    lines.push(`They have ${app.exercises} exercise${app.exercises === 1 ? '' : 's'} there now.`)
  }
  lines.push('Only if they ask how, or say they cannot find them, walk them through it step by step.')
  return lines.join('\n')
}

/** Months without a visit after which someone is back "after a long break" -- the reactivation recall's own six. */
export const LAPSED_MONTHS = 6

function lapsed(lastVisitAt: string, now: Date): boolean {
  const since = new Date(now)
  since.setMonth(since.getMonth() - LAPSED_MONTHS)
  return new Date(lastVisitAt).getTime() < since.getTime()
}

/** What of the receptionist's settings the prompt reads; the tone already as its instruction. */
export interface PatientPromptConfig {
  personaName: string
  toneLine: string
  languages: string[]
  knowledge: { title: string; lines: string[] }[]
  escalationRules: { rule: string; action: string }[]
  neverSays: string
  slotsPerReply: number
  bookingWindowDays: number
}

/** The whole system prompt, given everything read. */
export function buildPatientReplyPrompt(
  config: PatientPromptConfig,
  opts: {
    facts: PatientReplyFacts
    /** Already narrowed to who they are (typesForAudience, patientAudience). */
    offeredTypes: PromptType[]
    /** The first-visit offer for someone new not known to be from the ad (typesForAudience's adOnly). */
    adOnlyTypes?: PromptType[]
    /** The plain first visit, named beside the offer as what it saves (typesForAudience's regular). */
    regularFirstVisit?: PromptType
    /** Who they are for booking (patientAudience); absent, a returning patient as before. */
    audience?: ReceptionistAudience
    calendar: { now: Date; timeZone: string; availability: ReceptionistAvailability | null; withWhom?: string[] | null }
    /** Whether the find_free_times tool is on this request. */
    searchTool?: boolean
    /** Their booked visits, whose types they can be offered new times for. */
    bookedVisits?: BookedVisit[]
    /** Times their visit was changed without them coming (loadRepeatChanges). */
    changesWithoutComing?: number
    /** From how many on the next is a person's (changeLimits). */
    changeLimits?: ChangeLimits
    /** Sent without a person reading it first; see buildSystemPrompt's sendsItself. */
    sendsItself?: boolean
    /** Booking for a child of the person writing (minorsSection); absent, nothing is said about it. */
    minors?: { forNewChild: PromptType[]; forReturningChild: PromptType[]; children: PromptChild[] }
    /** book_appointment is on this request -- only ever with sendsItself. */
    canBook?: boolean
    /** stop_follow_ups is on this request -- only ever with sendsItself. */
    canStopFollowUps?: boolean
    /** An earlier time for their first visit, offered now or to come (earlierVisitPromptSection). */
    earlierVisit?: { status: 'waiting' | 'offered'; visitAt: string; offeredAt: string | null; expiresAt: string | null; lastOfferedAt?: string | null; offersLeft?: boolean } | null
    /** stop_earlier_time_offers is on this request -- only ever with sendsItself. */
    canStopEarlier?: boolean
    /** add_to_waitlist is on this request -- only ever with sendsItself. */
    canWaitlist?: boolean
    /** Booking for an adult in their family (familySection); absent, nothing is said about it. */
    family?: { forNew: PromptType[]; forReturning: PromptType[]; members: PromptRelative[] }
    /** Booking for someone new they bring (someoneTheyBringSection); canGive: give_visit_to is on. */
    bringsSomeone?: { types: PromptType[]; referred: boolean; canGive: boolean }
    /** What the visits after the first and the bonos cost (laterPricesSection). */
    laterPrices?: { sessions: PromptType[]; packages: PromptPackage[]; bonosAsked?: boolean }
    /** The part of the day nearly all their visits are in (usualPartOfDay), or null. */
    usualPartOfDay?: PartOfDay | null
    /** The type offered to someone back after a long break (receptionist_config.reactivation_appointment_type_id), when it is on offeredTypes. */
    reactivationType?: string | null
    /** The clinic's address, contact and hours from its settings (clinicDetailsSection). */
    clinicDetails?: PromptClinic[]
    /** The practitioners' full names (teamSection). */
    team?: string[]
    /** Those of them who only do visits nobody else does (separateWork). */
    separate?: SeparateWork[]
    /** What the patient app holds for them (patientAppSection); absent, nothing is said about it. */
    app?: PatientAppFacts
    /** Other patients on the same mobile, with their next visits (phoneSharersSection). */
    phoneSharers?: PhoneSharer[]
  },
): ReceptionistPrompt {
  const booked = opts.bookedVisits ?? []
  const hasTimes = opts.offeredTypes.length > 0 || (opts.adOnlyTypes?.length ?? 0) > 0 || booked.length > 0
  const availability = hasTimes ? opts.calendar.availability : null
  // Clinic first, this patient and this moment after it: see
  // utils/receptionistPrompt.ts, and buildSystemPrompt, which is split the same way.
  const clinic = clinicPromptPart({
    personaName: config.personaName,
    toneLine: config.toneLine,
    languages: config.languages,
    clinicDetails: opts.clinicDetails ?? [],
    team: opts.team ?? [],
    separate: opts.separate,
    knowledge: config.knowledge,
    noKnowledge: '',
    sendsItself: Boolean(opts.sendsItself),
  })
  // What only a patient's conversation has, after the clinic part (see
  // utils/receptionistPrompt.ts for why it is not at the top any more).
  const role = [
    `${ROLE_HEADING}\nYou are replying to one of the clinic's own patients, who has written to the clinic.`,
    `Sound like an experienced clinic receptionist who knows this patient: neutral, professional, to the point. Do not open with an exclamation or filler ("¡Perfecto!", "¡Genial!", "¡Claro!", "¡Por supuesto!", "Great!"), do not use emojis -- not even to answer one of theirs -- and do not greet with an exclamation ("¡Hola, María!", "¡Buenas tardes!"). Start with the substance.`,
    `Read the whole conversation before replying. Answer what they asked, using what you know about them -- "your next visit is on Tuesday at 10:00" rather than asking them when it is. If you do not know something, say your colleague will check rather than guessing.`,
    // A patient's details are on their record; asking for them again reads as
    // the clinic not knowing who they are.
    `Never ask a patient for their name, email or phone number: the clinic has them.`,
    // Clinical questions go to the practitioner, not to the front desk's draft.
    `Never give clinical or medical advice, and never comment on their symptoms, treatment or progress beyond the visit counts under "What you already know about this patient": say their practitioner will answer that.`,
    // Here rather than in the clinic part, so they come after everything
    // above, as they always did (see buildSystemPrompt).
    escalationSection(config.escalationRules, Boolean(opts.sendsItself)),
    config.neverSays ? `# Never\n\n${config.neverSays}` : '',
    opts.sendsItself
      ? `# This reply is sent as it is\nIt goes straight to them: nobody at the clinic reads it first. Write the message itself and nothing else -- no preamble, no options to choose between, no notes to anyone. Whenever a rule under "Stop and hand over to a person when" applies, they want something you cannot do, or you are not sure what to answer, call hand_over_to_colleague with the reason before you reply. ${opts.canBook ? `${CONFIRM_BEFORE_BOOKING} Then call book_appointment with it (to move a visit they already have, with move_visit_on); only once it confirms, tell them it is booked, with the day, time and who with. If it refuses, offer another free time or call hand_over_to_colleague. To cancel a visit they already have, call cancel_appointment with visit_on.` : 'When they accept a time, call hand_over_to_colleague saying exactly what to book or move (type, day, time and who with): a colleague books it, and you tell them they will get a confirmation.'}`
      : `# This reply is a draft\nA member of staff will read what you write before it is sent, and may edit it. Write the message itself and nothing else -- no preamble, no options to choose between, no notes to the reader. That member of staff is the colleague who books, moves and cancels, and they do it as they send this: so write it as the clinic answering itself, not as somebody passing it on. When they accept a time or ask for a change or a cancellation, write it as done ("Te confirmo el jueves 3 a las 16:30 con …", "Te la cancelo") -- never "se lo paso a mi compañera" or "mi compañera te lo confirmará", which would reach them from that very colleague. Only something the chiropractor must see (a symptom, a complaint) is still passed on in the words: "se lo paso a [the chiropractor's name]". (A clinic answering in drafts sent none of 26 drafts as written in its first two days: they all said a colleague would confirm, and the colleague was the one sending them, 30 Nov - 1 Dec 2026.)`,
  ]

  const conversation = [
    receptionistClockSection(opts.calendar.now, opts.calendar.timeZone),
    patientFactsSection(opts.facts, opts.calendar.timeZone),
    visitHistoryRule(opts.facts),
    opts.app ? patientAppSection(opts.app, Boolean(opts.sendsItself)) : '',
    // A patient record with no visit yet -- a first visit from the ad,
    // cancelled before they came -- is still somebody new.
    opts.audience && opts.audience !== 'existing' ? audienceSection(opts.audience) : '',
    offeredTypesSection(opts.offeredTypes, opts.adOnlyTypes ?? [], { regularFirstVisit: opts.regularFirstVisit }),
    opts.laterPrices ? laterPricesSection(opts.laterPrices) : '',
    opts.minors ? minorsSection({ ...opts.minors, canBook: !!opts.canBook, sendsItself: !!opts.sendsItself, bringsSomeone: Boolean(opts.bringsSomeone) }) : '',
    opts.family ? familySection({ ...opts.family, canBook: !!opts.canBook, sendsItself: !!opts.sendsItself, bringsSomeone: Boolean(opts.bringsSomeone) }) : '',
    phoneSharersSection(opts.phoneSharers ?? [], opts.calendar.timeZone || DEFAULT_CLINIC_TIMEZONE, { sendsItself: Boolean(opts.sendsItself) }),
    opts.bringsSomeone ? someoneTheyBringSection({ types: opts.bringsSomeone.types, referred: opts.bringsSomeone.referred, canGive: opts.bringsSomeone.canGive, canBook: !!opts.canBook, sendsItself: !!opts.sendsItself }) : '',
    // A returning patient asking for "otra cita" means another of what they
    // have been having -- their adjustment, their maintenance visit -- and
    // the clinic's own knowledge says when that changes.
    opts.offeredTypes.length
      ? `If they want another visit and do not say which, offer the same type as their last visit when it is on that list. If it is not, or you cannot tell which they need, say your colleague will arrange the right one.`
      : '',
    returningPatientSection(opts.facts, { reactivationType: opts.reactivationType, now: opts.calendar.now }),
    // Listed under "What you already know", so not again here.
    rescheduleSection(booked, opts.calendar.timeZone || DEFAULT_CLINIC_TIMEZONE, { listVisits: false, canBook: opts.canBook }),
    opts.usualPartOfDay ? usualPartOfDaySection(opts.usualPartOfDay) : '',
    repeatChangeSection(opts.changesWithoutComing ?? 0, { canBook: opts.canBook, sendsItself: opts.sendsItself, limit: opts.bookedVisits?.length ? opts.changeLimits?.move : opts.changeLimits?.book }),
    earlierVisitPromptSection(opts.earlierVisit, opts.calendar.timeZone || DEFAULT_CLINIC_TIMEZONE, { canBook: opts.canBook, canStop: opts.canStopEarlier }),
    hasTimes
      ? receptionistBookingSection({ availability, slotsPerReply: config.slotsPerReply, bookingWindowDays: config.bookingWindowDays, searchTool: opts.searchTool && Boolean(availability), withWhom: opts.calendar.withWhom })
      : '',
    opts.canBook
      ? `Never say a visit is booked or moved unless book_appointment has just confirmed it in this reply, never that one is cancelled unless cancel_appointment has, and never that a payment was received or a refund made.`
      : `You must NEVER state that a visit is booked, moved, cancelled or confirmed, or that a payment was received or a refund made. A member of staff does those. If they ask to book or move a visit, offer times and say you are passing it on, and that they will get a confirmation; if they ask to cancel, say your colleague will take care of it.`,
    `Only mention an amount owed if they ask about money or payment, and then only exactly as given above.`,
    opts.canWaitlist ? WAITLIST_SECTION : '',
    opts.canStopFollowUps ? LEFT_THE_CLINIC_LINE : '',
    // Last, so nothing above can be read as overriding it.
    CONFIDENTIALITY_SECTION,
  ]

  return { clinic, role: role.filter(Boolean).join('\n\n'), conversation: conversation.filter(Boolean).join('\n\n') }
}
