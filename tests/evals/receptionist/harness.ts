// Runs one conversation through the receptionist as it runs in production --
// the same prompt builders, the same model loop with its checks in code
// (runReceptionistModel) -- with the tools replaced by stand-ins that answer
// from the fixture's diary instead of the database, and remember what they
// were asked.

import { questionsFirst } from '~/utils/receptionistQuestionsFirst'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { buildSystemPrompt, type ReceptionistConfig } from '~/server/utils/receptionist'
import { promptFreeTimes, runReceptionistModel, type ReceptionistRun } from '~/server/utils/receptionistModel'
import { buildPatientReplyPrompt, type PatientReplyFacts } from '~/utils/patientReplyPrompt'
import { availabilityLists, ON_DUTY_OFFER_NOTE, receptionistSlotGroups, type ReceptionistAvailability, type SlotType } from '~/utils/receptionistSlots'
import { findTypeByName, typesAfterFirstVisit, typesForAudience, typesForMinor, typesForSomeoneTheyBring, typesForReferral, type ReceptionistAudience } from '~/utils/receptionistTypes'
import { internalNotes } from '~/utils/receptionistGuard'
import { standingClockTimes, dayMark, AUTOMATED_MARK, COLLEAGUE_MARK } from '~/utils/receptionistHistory'
import { chosenOfferedTime, chosenTimeNote } from '~/utils/receptionistFollowThrough'
import { clinicDateOf, startOfLocalDate, wallClockToUtc } from '~/utils/clinicClock'
import { changeNoticeNote, cleanSlots, isNoticeWorthStating, noticeHours } from '~/utils/receptionistConversion'
import { policyFor } from '~/utils/receptionistPolicy'
import type { LeadFormAnswer, LeadOrigin } from '~/utils/receptionistLeadOrigin'
import { depositBookedLine, depositConsentRefusal, depositDueAt, depositLinkText, depositNeedsConsent, depositOfferLine, type TypeDeposit } from '~/utils/depositRelease'
import { takenBackRefusal, takenBackTap, tookBack, type BookedDetails } from '~/utils/receptionistOffers'
import { cleanSheet, sheetCards, sheetFromCards, type KnowledgeSheet } from '~/utils/receptionistKnowledge'
import { askedTimes, daysNamed } from '~/utils/receptionistAskedTimes'
import { asksAboutBonos, asksPartOfDay, bookedWeekDroppedNote, bookedWeekRefusal, partOfDayOf, partOfDayRefusal, visitInWeekOf, visitToKeep, visitsInOtherWeeks } from '~/utils/receptionistHabits'
import { earlierTimesSkipped, firstDayOf, lateOfferRefusal, saysWhen } from '~/utils/receptionistLateOffer'
import { fromUsClock, smsSection, toUsWords, usClinicSection } from '~/utils/receptionistUsClinic'
import { replyAsSms } from '~/utils/smsText'
import { shiftDate } from '~/utils/automationTriggerMatch'
import type { FreeTimesSource, PartOfDay } from '~/utils/receptionistFullClaims'
import { matchClinicName, offeredAtClinic } from '~/utils/typeClinics'
import { ALL_TYPES, BOOKED, CLINIC, CLINIC_DETAILS, KNOWLEDGE, NOW, PACKAGES, PRACTITIONERS, TIME_ZONE, TWO_CLINICS } from './fixtures'

/** The model production uses (receptionistDraft.ts, patientReplyDraft.ts). */
export const MODEL = process.env.EVAL_MODEL || 'claude-sonnet-5'

/**
 * Dollars per million tokens: input and output. Cache reads and writes are
 * multiples of input (0.1 a read, 1.25 a 5-minute write, 2 an hour-long one).
 */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
}

/** What one reply cost, in dollars, at the model's list price; null for a model not priced here. */
export function replyCost(usage: ReceptionistRun['usage'], model = MODEL): number | null {
  const price = PRICES[model]
  if (!price) return null
  const write5m = usage.cacheWriteTokens - (usage.cacheWrite1hTokens ?? usage.cacheWriteTokens)
  return (usage.inputTokens * price.input + usage.cacheReadTokens * price.input * 0.1 + write5m * price.input * 1.25 + (usage.cacheWrite1hTokens ?? usage.cacheWriteTokens) * price.input * 2 + usage.outputTokens * price.output) / 1e6
}

/**
 * The key: ANTHROPIC_API_KEY, or the one kept for evals in
 * ~/.quiroflow-eval-anthropic-key. Never the production key -- these calls
 * are tests, and their cost should not show as the clinics'.
 */
export function evalApiKey(): string | null {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY
  try {
    return readFileSync(join(homedir(), '.quiroflow-eval-anthropic-key'), 'utf8').trim() || null
  } catch {
    return null
  }
}

export interface Turn {
  /** 'them': the patient or lead. 'us': the receptionist. 'colleague': a person at the clinic. 'system': a reminder or automation. */
  from: 'them' | 'us' | 'colleague' | 'system'
  text: string
  /** The day it was sent, YYYY-MM-DD on the clinic's clock; today (NOW) when left out. */
  on?: string
}

export interface Scenario {
  kind: 'lead' | 'patient'
  conversation: Turn[]
  /** Leads: where they came from. */
  leadOrigin?: LeadOrigin
  /** Leads: what they answered in the clinic's form. */
  leadForm?: LeadFormAnswer[]
  /** Patients: their visits still booked, as "YYYY-MM-DD HH:MM" on the clinic's clock, with a type. */
  booked?: { at: string; type: SlotType }[]
  /** Patients: whether they have been before (visits completed). */
  returning?: boolean
  /** Patients: the part of the day nearly all their visits are in (usualPartOfDay). */
  usualPartOfDay?: PartOfDay
  /** Knowledge cards the clinic has besides the usual ones (KNOWLEDGE), as it writes them. */
  knowledge?: { title: string; lines: string[] }[]
  /**
   * "Lo que sabe" as the clinic fills it in (utils/receptionistKnowledge.ts),
   * in place of the usual cards: what the prompt is given is the sheet's
   * cards, exactly as in production.
   */
  sheet?: Partial<KnowledgeSheet>
  /** The clinic's own escalation rules, as it writes them; none when left out. */
  escalationRules?: { rule: string; action: string }[]
  /** A type that asks for a deposit on every booking (utils/depositRelease.ts): its id, and the deposit. */
  deposit?: { typeId: string } & TypeDeposit
  /** Two locations, Centro (Marta) and Norte (Laura), in place of one. */
  twoClinics?: boolean
  /** The clinic's qualification questions, asked before any price or time (receptionist_config.questions_first). */
  questionsFirst?: string[]
  /** Someone else who sees people by appointment, for visits only they do: a trainer (separateWork). */
  trainer?: { name: string; types: string[] }
  /** With two: the clinics it arranges visits for (receptionist_config.clinic_ids); both when left out. */
  arrangesAt?: string[]
  /** «Sala abierta»: the types (by id) whoever is on duty sees, with a place left at every half hour the clinic is open. */
  onDuty?: string[]
  /** A US clinic answering by text message: the clock, the language and the prompt as receptionistDraft.ts sets them, and the text as it is sent. */
  usText?: boolean
  /** The whole diary taken from now to this day, YYYY-MM-DD, included. */
  fullUntil?: string
  /** With fullUntil: the half hours left free all the same, as "YYYY-MM-DD HH:MM" on the clinic's clock, soonest first. */
  gaps?: string[]
}

/** The pay link the stand-in book_appointment hands out for a deposit. */
export const EVAL_PAY_LINK = 'https://app.clinicademo.example/api/pay/demo-token'

export interface EvalResult {
  text: string
  refused: boolean
  handedOver: string | null
  tools: { name: string; input: Record<string, unknown>; ok: boolean }[]
  run: ReceptionistRun
}

const baseConfig: ReceptionistConfig = {
  enabled: true,
  personaName: 'Alba',
  languages: ['es', 'en'],
  tone: 'warm_brief',
  neverSays: 'No diagnosis, no treatment promises.',
  // The usual cards as a clinic that wrote them before the sheet has them:
  // read into a sheet, and given to the prompt as the sheet's cards.
  knowledge: sheetCards(sheetFromCards(KNOWLEDGE.map((card, i) => ({ id: `k${i}`, ...card })))),
  knowledgeSheet: sheetFromCards(KNOWLEDGE.map((card, i) => ({ id: `k${i}`, ...card }))),
  knowledgeSheetSaved: false,
  qualificationQuestions: [],
  questionsFirst: false,
  escalationRules: [],
  bookingWindowDays: 14,
  minimumNoticeMinutes: 120,
  slotsPerReply: 2,
  bookableAppointmentTypeIds: [],
  clinicIds: [],
  afterHours: true,
  missedCallTextBack: false,
  answerDuringHours: true,
  answersPatients: true,
  adLeadsOnly: false,
  noReplyPhrases: [],
  monthlyReplyLimit: null,
  reactivationAppointmentTypeId: null,
  updatedAt: null,
}

/** ALL_TYPES, with the scenario's on-duty ones carrying the starts the database counts for them. */
function typesOf(scenario: Scenario): SlotType[] {
  if (!scenario.onDuty?.length) return ALL_TYPES
  const starts: string[] = []
  for (let t = NOW.getTime(); t < NOW.getTime() + 60 * 86_400_000; t += 1_800_000) {
    const [date, time] = stamp(new Date(t).toISOString()).split(' ') as [string, string]
    const open = ![0, 5, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay()) && ((time >= '09:00' && time < '14:00') || (time >= '15:00' && time < '20:00'))
    if (open) starts.push(new Date(t).toISOString())
  }
  return ALL_TYPES.map((type) => (scenario.onDuty!.includes(type.id) ? { ...type, dutyStarts: { [CLINIC.id]: starts } } : type))
}

/** From now to the end of `until`, in stretches around the half hours left free. */
function takenStretches(until: string, gaps: string[] = []): { starts_at: string; ends_at: string }[] {
  const starts = gaps.map((gap) => wallClockToUtc(gap.slice(0, 10), gap.slice(11), TIME_ZONE))
  const from = [NOW.getTime(), ...starts.map((start) => start + 1_800_000)]
  const to = [...starts, startOfLocalDate(shiftDate(until, 1), TIME_ZONE).getTime()]
  return from.map((start, i) => ({ starts_at: new Date(start).toISOString(), ends_at: new Date(to[i]!).toISOString() }))
}

function availability(types: SlotType[], from?: Date, days = baseConfig.bookingWindowDays, practitionerIds: string[] | null = null, at: { clinics: typeof TWO_CLINICS.clinics; practitioners: typeof PRACTITIONERS; several: boolean; fullUntil?: string; gaps?: string[] } = { clinics: [CLINIC], practitioners: PRACTITIONERS, several: false }): ReceptionistAvailability | null {
  return receptionistSlotGroups({
    now: NOW,
    clinics: at.clinics,
    nameClinics: at.several,
    practitioners: at.practitioners.filter((p) => !practitionerIds || practitionerIds.includes(p.id)).map((p) => ({ id: p.id, businessHours: p.businessHours, clinicIds: p.clinicIds })),
    types,
    appointments: BOOKED,
    blocks: at.fullUntil ? at.clinics.flatMap((c) => takenStretches(at.fullUntil!, at.gaps).map((stretch) => ({ clinicId: c.id, practitionerId: null, ...stretch }))) : [],
    bookingWindowDays: days,
    minimumNoticeMinutes: baseConfig.minimumNoticeMinutes,
    from,
  })
}

/** "YYYY-MM-DD HH:MM" on the clinic's clock, as the tools name a visit. */
const stamp = (iso: string) => `${clinicDateOf(new Date(iso), TIME_ZONE)} ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TIME_ZONE })}`

export async function runScenario(given: Scenario, apiKey: string, injected?: Anthropic): Promise<EvalResult> {
  const scenario = given.usText ? { ...given, conversation: given.conversation.map((t) => ({ ...t, text: fromUsClock(t.text) })) } : given
  const config: ReceptionistConfig = {
    ...baseConfig,
    ...(scenario.sheet ? { knowledge: sheetCards(cleanSheet(scenario.sheet)), knowledgeSheet: cleanSheet(scenario.sheet), knowledgeSheetSaved: true } : {}),
    ...(scenario.knowledge?.length ? { knowledge: [...baseConfig.knowledge, ...scenario.knowledge.map((card, i) => ({ id: `s${i}`, ...card }))] } : {}),
    ...(scenario.escalationRules?.length ? { escalationRules: scenario.escalationRules } : {}),
  }
  if (scenario.arrangesAt) config.clinicIds = scenario.arrangesAt
  if (scenario.questionsFirst) Object.assign(config, { qualificationQuestions: scenario.questionsFirst, questionsFirst: true })
  const several = Boolean(scenario.twoClinics)
  const theirClinics = several ? TWO_CLINICS.clinics : [CLINIC]
  const practitioners = several ? TWO_CLINICS.practitioners : PRACTITIONERS
  const covered = theirClinics.filter((c) => offeredAtClinic(config.clinicIds, c.id))
  /** The diary at every clinic it works for, or at the one named. */
  const diaryAt = (clinicId?: string | null) => ({ clinics: covered.filter((c) => !clinicId || c.id === clinicId), practitioners, several, fullUntil: scenario.fullUntil, gaps: scenario.gaps })
  // As production's clinicForCall (receptionistClinics.ts).
  const clinicNamed = (named?: string): { id: string; name: string } | null | { error: string } => {
    if (!several || !named) return null
    const found = matchClinicName(theirClinics, named)
    if (!found || found === 'ambiguous') return { error: `"${named}" is not one of the clinics. Name it exactly as one of: ${covered.map((c) => c.name).join(', ')}.` }
    if (!covered.includes(found)) return { error: `What they want is at ${found.name}, and you do not arrange visits there. Call hand_over_to_colleague saying which clinic it is and the day and time they want; do not offer times there and do not say anything is booked, moved or cancelled.` }
    return found
  }
  const clinicDetails = several ? TWO_CLINICS.details.map((d, i) => ({ ...d, ...(config.clinicIds.length ? { arrangesVisits: covered.includes(theirClinics[i]!) } : {}) })) : CLINIC_DETAILS
  const allTypes = typesOf(scenario)
  const audience: ReceptionistAudience = scenario.kind === 'patient' && scenario.returning ? 'existing' : scenario.leadOrigin?.source === 'Meta Ads' ? 'new_from_ad' : 'new'
  const { types, adOnly, regular } = typesForAudience(allTypes, audience)
  const booked = (scenario.booked ?? []).map((visit) => ({ ...visit, type: allTypes.find((t) => t.id === visit.type.id) ?? visit.type, startsAt: new Date(wallClockToUtc(visit.at.slice(0, 10), visit.at.slice(11), TIME_ZONE)).toISOString() }))
  const bookable = [...new Map([...types, ...adOnly, ...booked.map((b) => b.type)].map((t) => [t.id, t])).values()] as SlotType[]
  // A returning patient is seen by their own chiropractor, Marta.
  const own = scenario.returning ? ['p-marta'] : null
  const calendar = { now: NOW, timeZone: TIME_ZONE, availability: availability(bookable, undefined, config.bookingWindowDays, own, diaryAt()), withWhom: own ? ['Marta Ríos'] : null }
  const team = [...PRACTITIONERS.map((p) => p.name), ...(scenario.trainer ? [scenario.trainer.name] : [])]
  const first = scenario.kind === 'lead' ? questionsFirst(config, audience, scenario.conversation.map((t) => ({ role: t.from === 'them' ? 'user' : 'assistant', content: t.from === 'system' ? AUTOMATED_MARK : t.text })), scenario.leadOrigin) : null
  const separate = scenario.trainer ? [{ fullName: scenario.trainer.name, types: scenario.trainer.types }] : []
  const minors = { forNewChild: typesForMinor(allTypes, false), forReturningChild: typesForMinor(allTypes, true), children: [] }
  const bringsSomeone = { types: typesForSomeoneTheyBring(allTypes, Boolean(scenario.returning)), referred: Boolean(scenario.returning), canGive: false }
  const laterPrices = { sessions: typesAfterFirstVisit(allTypes), packages: PACKAGES, bonosAsked: asksAboutBonos(scenario.conversation.filter((t) => t.from === 'them').map((t) => t.text)) }
  const usualPart = scenario.usualPartOfDay ?? null
  const bookedVisits = booked.map((b) => ({ startsAt: b.startsAt, typeName: b.type.name }))

  // A lead from the ad's form has given their name and email there, as
  // production reads it (leadNameIsTheirs, receptionistDraft.ts); one who
  // wrote on WhatsApp has not, and is asked before being booked.
  const fromForm = scenario.leadOrigin?.source === 'Meta Ads'
  let system = scenario.kind === 'lead'
    ? buildSystemPrompt(config, { testMode: false, offeredTypes: types, adOnlyTypes: adOnly, regularFirstVisit: regular, audience, calendar, leadOrigin: scenario.leadOrigin ?? null, leadForm: scenario.leadForm, searchTool: true, bookedVisits, draft: { personName: null }, knownDetails: { name: fromForm, email: fromForm, phone: true }, sendsItself: true, canBook: true, canWaitlist: true, minors, bringsSomeone, referral: audience === 'existing' ? undefined : { types: typesForReferral(allTypes) }, laterPrices, usualPartOfDay: usualPart, clinicDetails, team, separate, questionsFirst: first })
    : buildPatientReplyPrompt({ personaName: config.personaName, toneLine: 'Courteous and brief. Two or three sentences at most.', languages: config.languages, knowledge: config.knowledge, escalationRules: config.escalationRules, neverSays: config.neverSays, slotsPerReply: config.slotsPerReply, bookingWindowDays: config.bookingWindowDays }, {
        facts: patientFacts(scenario, booked),
        offeredTypes: types,
        adOnlyTypes: adOnly,
        regularFirstVisit: regular,
        audience,
        calendar,
        searchTool: true,
        bookedVisits,
        sendsItself: true,
        canBook: true,
        canWaitlist: true,
        canStopFollowUps: true,
        minors,
        family: { forNew: bringsSomeone.types, forReturning: types, members: [] },
        bringsSomeone,
        laterPrices,
        usualPartOfDay: usualPart,
        clinicDetails,
        team,
        separate,
      })

  // As production does it: an answer that can only mean one of the times
  // just offered is said so in the prompt (receptionistDraft.ts).
  const today = clinicDateOf(NOW, TIME_ZONE)
  const lastUs = scenario.conversation.map((t) => t.from).lastIndexOf('us')
  if (lastUs >= 0) {
    const answer = scenario.conversation.slice(lastUs + 1).filter((t) => t.from === 'them').map((t) => t.text).join(' ')
    const back = takenBackTap(scenario.conversation.slice(lastUs + 1).filter((t) => t.from === 'them').map((t) => t.text))
    const chosen = back ? null : chosenOfferedTime(scenario.conversation[lastUs]!.text, answer)
    if (chosen) system = { ...system, conversation: `${system.conversation}\n\n${chosenTimeNote(chosen, true, { sentOn: scenario.conversation[lastUs]!.on ?? today, today })}` }
  }

  // And what goes to a person whatever the model thinks (policyFor), as both
  // paths do it: from what they wrote since the clinic last did, and a lead's form.
  const lastOut = scenario.conversation.map((t) => t.from).findLastIndex((from) => from !== 'them')
  const policy = policyFor({
    theirs: scenario.conversation.slice(lastOut + 1).map((t) => t.text),
    ...(scenario.kind === 'lead' ? { form: { answers: scenario.leadForm ?? [], turns: scenario.conversation.map((t) => ({ direction: t.from === 'them' ? 'inbound' : 'outbound', automated: t.from === 'system' })) } } : {}),
  })
  if (policy) system = { ...system, conversation: `${system.conversation}\n\n${policy.note}` }

  if (scenario.usText) system = { ...system, conversation: [system.conversation, usClinicSection(), smsSection()].join('\n\n') }

  // The conversation as the model reads it (historyLine's marks), with each
  // side's consecutive messages joined into one turn.
  const messages: Anthropic.MessageParam[] = []
  let day = ''
  for (const turn of scenario.conversation) {
    const role = turn.from === 'them' ? 'user' : 'assistant'
    const line = turn.from === 'colleague' ? `${COLLEAGUE_MARK}\n${turn.text}` : turn.from === 'system' ? `${AUTOMATED_MARK}\n${turn.text}` : turn.text
    // The day each message was sent, as production marks it (withDayMarks).
    const sentOn = turn.on ?? today
    const content = sentOn === day ? line : `${dayMark(sentOn)}\n${line}`
    day = sentOn
    const last = messages[messages.length - 1]
    if (last && last.role === role) last.content = `${last.content as string}\n${content}`
    else messages.push({ role, content })
  }
  while (messages[0]?.role !== 'user') messages.shift()

  const stillBooked = [...booked]
  const offeredTypes = [...types, ...adOnly]
  // As production reads them for book_appointment: the clinic's last message
  // (theirs, a colleague's or an automation's), and what they wrote since.
  const lastClinic = scenario.conversation.map((t) => t.from).findLastIndex((from) => from !== 'them')
  const clinicLastWords = lastClinic >= 0 ? scenario.conversation[lastClinic]!.text : null
  const theirWords = scenario.conversation.slice(lastClinic + 1).filter((t) => t.from === 'them').map((t) => t.text)
  const depositOf = (type: SlotType): TypeDeposit | null => scenario.deposit && scenario.deposit.typeId === type.id ? { amountCents: scenario.deposit.amountCents, hoursToPay: scenario.deposit.hoursToPay } : null
  let partOfDayRefused = false
  let lateOfferRefused = false
  /** The clinics that time is free at. */
  const freeClinics = (type: SlotType, date: string, time: string, clinicId?: string | null) => {
    const day = availability([type], startOfLocalDate(date, TIME_ZONE), 1, own, diaryAt(clinicId))
    return (day?.groups ?? []).filter((g) => g.days.some((d) => d.date === date && d.times.includes(time))).map((g) => theirClinics.find((c) => c.id === g.clinicId)!)
  }
  const freeAt = (type: SlotType, date: string, time: string, clinicId?: string | null) => freeClinics(type, date, time, clinicId).length > 0

  // The API itself, whatever ANTHROPIC_BASE_URL the shell carries: a proxy
  // or gateway in front of it refuses this key (the trap
  // createAnthropicClient avoids in production).
  const client = injected ?? new Anthropic({ apiKey, baseURL: process.env.EVAL_ANTHROPIC_BASE_URL || 'https://api.anthropic.com' })
  const run = await runReceptionistModel(client, {
    model: MODEL,
    maxTokens: 2048,
    system,
    ...(scenario.usText ? { usClock: true, language: 'en' as const } : {}),
    messages,
    handOver: true,
    policy,
    findFreeTimes: async (input) => {
      const value = input as { from_date?: string; to_date?: string; appointment_type?: string; clinic?: string }
      const clinic = clinicNamed(value.clinic)
      if (clinic && 'error' in clinic) return { content: clinic.error, isError: true }
      if (!value.from_date) return { content: 'from_date is required.', isError: true }
      const days = value.to_date ? Math.round((Date.parse(value.to_date) - Date.parse(value.from_date)) / 86_400_000) + 1 : 1
      const chosen = value.appointment_type ? [findTypeByName(bookable, value.appointment_type)].filter((t): t is SlotType => Boolean(t)) : bookable
      if (!chosen.length) return { content: `Use one of: ${bookable.map((t) => t.name).join(', ')}.`, isError: true }
      const span = Math.min(Math.max(days, 1), 31)
      const read = (from: string, length: number) => {
        const found = availability(chosen, startOfLocalDate(from, TIME_ZONE), length, own, diaryAt(clinic?.id))
        const source: FreeTimesSource = { from, to: shiftDate(from, length - 1), groups: (found?.groups ?? []).map((g) => ({ days: g.days, truncatedAfter: g.truncatedAfter })) }
        return { found, source, any: source.groups.some((g) => g.days.some((d) => d.times.length > 0)) }
      }
      const asked = read(value.from_date, span)
      // As production: nothing in those days, so the next free times after them.
      const nextFrom = shiftDate(value.from_date, span)
      const later = asked.any ? null : read(nextFrom, 31)
      return {
        content: [...(asked.found ? availabilityLists(asked.found, `from ${value.from_date}`) : ['Nothing free.']), ...(later?.any ? [`Nothing is free in those days. The next free times after that, from ${nextFrom}: say there is nothing sooner and offer the earliest of these in the same reply.`, ...availabilityLists(later.found!, `in the 31 days from ${nextFrom}`)] : [])].join('\n\n'),
        isError: false,
        source: asked.source,
        ...(later?.any ? { next: later.source } : {}),
      }
    },
    freeTimes: promptFreeTimes(calendar, config.bookingWindowDays),
    book: async (input) => {
      const named = input as { date?: string; time?: string }
      const back = named.date && named.time ? tookBack({ date: named.date, time: named.time }, theirWords) : null
      if (back) return { content: takenBackRefusal(back), isError: true }
      const value = input as { appointment_type?: string; date?: string; time?: string; move_visit_on?: string; clinic?: string }
      const clinic = clinicNamed(value.clinic)
      if (clinic && 'error' in clinic) return { content: clinic.error, isError: true }
      const moving = value.move_visit_on ? stillBooked.find((b) => stamp(b.startsAt) === value.move_visit_on) : null
      if (value.move_visit_on && !moving) return { content: `They have no booked visit at ${value.move_visit_on}. Their visits: ${stillBooked.map((b) => stamp(b.startsAt)).join(', ') || 'none'}.`, isError: true }
      const type = moving ? moving.type : findTypeByName(offeredTypes, value.appointment_type)
      if (!type) return { content: `Name the type exactly as one of: ${offeredTypes.map((t) => t.name).join(', ')}. Call the tool again now with the one that fits what they asked for. A wrong name is not a reason to hand over, and do not say it is booked yet.`, isError: true }
      // As production: a deposit nobody has told them about is asked first.
      const deposit = moving ? null : depositOf(type)
      if (deposit && value.date && value.time && depositNeedsConsent(deposit, clinicLastWords, theirWords)) return { content: depositConsentRefusal(type.name, value.date, value.time, deposit), isError: true }
      if (!value.date || !value.time || !freeAt(type, value.date, value.time, clinic?.id)) return { content: `${value.time} on ${value.date} is not free for ${type.name}. Offer another free time; do not say it is booked.`, isError: true }
      const where = freeClinics(type, value.date, value.time, clinic?.id)
      if (several && where.length > 1) return { content: `${value.time} on ${value.date} is free at ${where.map((c) => c.name).join(' and at ')}. Ask which clinic they want, then book with clinic; do not say anything is booked.`, isError: true }
      const clinicName = several ? where[0]!.name : null
      const who = type?.dutyStarts ? null : own || clinicName === 'Centro' ? 'Marta Ríos' : 'Laura Vidal'
      const dueAt = deposit ? depositDueAt(NOW, new Date(wallClockToUtc(value.date, value.time, TIME_ZONE)), deposit.hoursToPay)?.toISOString() ?? null : null
      const words = (language: 'es' | 'en') => depositLinkText({ amountCents: deposit!.amountCents, link: EVAL_PAY_LINK, dueAt, timeZone: TIME_ZONE, language })
      const booked: BookedDetails = {
        moved: Boolean(moving),
        typeName: type.name,
        slot: { date: value.date, time: value.time },
        practitionerName: who,
        ...(clinicName ? { clinicName } : {}),
        quiet: false,
        address: null,
        near: [],
        earlierOffer: false,
        noticeRuleMayApply: false,
        forSomeoneElse: false,
        deposit: deposit ? { link: EVAL_PAY_LINK, words: { es: words('es'), en: words('en') } } : null,
      }
      const depositLine = deposit ? ` ${depositBookedLine({ amountCents: deposit.amountCents, link: EVAL_PAY_LINK, dueAt, timeZone: TIME_ZONE })}` : ''
      return { content: `${moving ? 'Moved' : 'Booked'}: ${type.name}, ${value.date} ${value.time}${who ? `, with ${who}` : ''}${clinicName ? `, at ${clinicName}` : ''}. Tell them, with the day and time in words${clinicName ? ', and the clinic' : ''}.${depositLine}`, isError: false, booked }
    },
    cancel: async (input) => {
      const value = input as { visit_on?: string }
      const visit = stillBooked.find((b) => stamp(b.startsAt) === value.visit_on)
      if (!visit) return { content: `They have no booked visit at ${value.visit_on}. Their visits: ${stillBooked.map((b) => stamp(b.startsAt)).join(', ') || 'none'}. Do not say anything is cancelled.`, isError: true }
      stillBooked.splice(stillBooked.indexOf(visit), 1)
      // As production's cancel_appointment: the notice, for the clinic's own rule to weigh.
      const notice = noticeHours(NOW, visit.startsAt)
      const noticeNote = isNoticeWorthStating(notice) ? ` ${changeNoticeNote(notice, [], 'cancelled')}` : ''
      return { content: `Cancelled: ${visit.type.name}, ${value.visit_on}. Tell them it is cancelled, with the day and time in words.${noticeNote}`, isError: false }
    },
    // As production's offer_times (receptionistBooking.ts): the times are
    // checked against the diary, and kept as an offer the code can book from.
    offerTimes: (onOffered) => async (input) => {
      const value = input as { times?: unknown; appointment_type?: string; move_visit_on?: string; for_name?: string }
      let slots = cleanSlots(value.times, config.slotsPerReply)
      if (!slots.length) return { content: 'No valid times were given: each needs date as YYYY-MM-DD and time as HH:MM, in the future. Offer the times in words only, or call it again.', isError: true }
      const moving = value.move_visit_on ? stillBooked.find((b) => stamp(b.startsAt) === value.move_visit_on!.replace('T', ' ')) : null
      if (value.move_visit_on && !moving) return { content: `They have no booked visit at ${value.move_visit_on}. Their visits: ${stillBooked.map((b) => stamp(b.startsAt)).join(', ') || 'none'}. Call it again with the right move_visit_on, or without it for a new visit.`, isError: true }
      // As production: a move stays in its own week, and their usual part of
      // the day is offered first (receptionistHabits.ts).
      let weekDropped: typeof slots = []
      if (moving && !value.for_name) {
        const moveOn = stamp(moving.startsAt)
        const others = visitsInOtherWeeks(stillBooked.map((b) => stamp(b.startsAt)), moveOn)
        const named = new Set(theirWords.flatMap((words) => daysNamed(words, today)))
        const inBookedWeek = (slot: { date: string }) => !named.has(slot.date) && visitInWeekOf(slot.date, others) !== null
        weekDropped = slots.filter(inBookedWeek)
        slots = slots.filter((slot) => !inBookedWeek(slot))
        if (!slots.length) return { content: bookedWeekRefusal(moveOn, visitToKeep(moveOn, weekDropped.map((slot) => visitInWeekOf(slot.date, others)!))!), isError: true }
      }
      if (usualPart && !value.for_name && !partOfDayRefused && !asksPartOfDay(theirWords) && !askedTimes(theirWords, today).length && slots.every((slot) => partOfDayOf(slot.time) !== usualPart)) {
        partOfDayRefused = true
        return { content: partOfDayRefusal(usualPart), isError: true }
      }
      const type = moving ? moving.type : value.appointment_type ? findTypeByName(offeredTypes, value.appointment_type) : undefined
      const checked = Boolean(type) && !value.for_name
      // As production: each time at the clinic named beside it, or at the only one it is free at.
      const namedAt = new Map(((value.times as { date?: string; time?: string; clinic?: string }[]) ?? []).map((raw) => [`${raw.date} ${raw.time}`, raw.clinic]))
      const whereOf = new Map<string, string>()
      for (const slot of several && !moving && type ? slots : []) {
        const key = `${slot.date} ${slot.time}`
        const clinic = clinicNamed(namedAt.get(key))
        if (clinic && 'error' in clinic) return { content: clinic.error, isError: true }
        const at = freeClinics(type!, slot.date, slot.time, clinic?.id)
        if (at.length > 1) return { content: `Not offered: free at more than one clinic: ${key} (${at.map((c) => c.name).join(', ')}). Call offer_times again with clinic on each time -- the one they want; if they have not said, ask which clinic suits them instead of offering.`, isError: true }
        if (at.length) whereOf.set(key, at[0]!.name)
      }
      const clinicOf = (slot: { date: string; time: string }) => whereOf.get(`${slot.date} ${slot.time}`)
      const free = checked ? slots.filter((slot) => (several && !moving ? Boolean(clinicOf(slot)) : freeAt(type!, slot.date, slot.time))) : slots
      if (!free.length) return { content: `None of those times is free for ${type!.name}. Do not offer them: look at the Booking list or call find_free_times again, and offer times that are listed.`, isError: true }
      // As production: a new visit, with nothing said about when, starts with the first free times.
      if (checked && !moving && !lateOfferRefused && !stillBooked.length && new Set(free.map(clinicOf)).size === 1 && !saysWhen(theirWords, today)) {
        const at = theirClinics.find((c) => c.name === clinicOf(free[0]!))
        const days = Math.round((Date.parse(firstDayOf(free)) - Date.parse(today)) / 86_400_000)
        const before = days > 0 ? availability([type!], NOW, days, own, diaryAt(at?.id)) : null
        const skipped = earlierTimesSkipped(free, (before?.groups ?? []).flatMap((g) => g.days.flatMap((d) => d.times.map((time) => ({ date: d.date, time: time.replace(/\*+$/, '') })))), asksPartOfDay(theirWords) ?? usualPart)
        if (skipped.length) {
          lateOfferRefused = true
          return { content: lateOfferRefusal(skipped), isError: true }
        }
      }
      const whoAt = (slot: { date: string; time: string }) => (type?.dutyStarts ? null : own || clinicOf(slot) === 'Centro' ? 'Marta Ríos' : 'Laura Vidal')
      const deposit = !moving && type ? depositOf(type) : null
      onOffered(free, { slots: free.map((slot) => ({ ...slot, practitionerName: checked ? whoAt(slot) : null, ...(clinicOf(slot) ? { clinicName: clinicOf(slot) } : {}) })), typeName: moving ? null : type?.name ?? null, moveVisitOn: moving ? stamp(moving.startsAt) : null, pinned: false, anyChiropractor: false, auto: checked, ...(deposit ? { deposit } : {}) })
      const depositLine = deposit ? ` ${depositOfferLine(type!.name, deposit)}` : ''
      return { content: `These ${free.length === 1 ? 'time goes' : `${free.length} times go`} under your reply as buttons to tap, with "another day" after them.${checked && type?.dutyStarts ? ON_DUTY_OFFER_NOTE : checked ? ` They are: ${free.map((slot) => `${slot.date} ${slot.time} with ${whoAt(slot)}${clinicOf(slot) ? ` at ${clinicOf(slot)}` : ''}`).join('; ')}. If you say who a time is with, say exactly that.${whereOf.size ? ' Say which clinic each one is at.' : ''}` : ''}${bookedWeekDroppedNote(weekDropped)}${depositLine} Write the reply: name the same times in words, and ask which they prefer. Do not say there are buttons.`, isError: false }
    },
    waitlist: async () => ({ content: 'On the waiting list. Tell them the clinic will let them know if a time frees up; do not promise one.', isError: false }),
    stopFollowUps: async () => ({ content: 'Done: no more follow-ups. Say goodbye in one short sentence.', isError: false }),
    maxTimesPerReply: config.slotsPerReply,
    standingTimes: standingClockTimes(booked, TIME_ZONE),
    questionsFirst: Boolean(first?.ask.length),
    internalNotes: internalNotes(config),
    teamNames: team,
    logLabel: 'eval',
  })

  const sent = scenario.usText ? replyAsSms(toUsWords(run.text)) : run.text
  return { text: sent, refused: run.refused, handedOver: run.handedOver, tools: run.toolUses, run }
}

function patientFacts(scenario: Scenario, booked: { startsAt: string; type: SlotType }[]): PatientReplyFacts {
  return {
    firstName: 'Paula',
    upcoming: booked.map((b) => ({ startsAt: b.startsAt, typeName: b.type.name, practitionerName: 'Marta Ríos' })),
    cancelledAhead: [],
    lastVisitAt: scenario.returning ? '2026-11-09T17:00:00Z' : null,
    lastVisitType: scenario.returning ? 'Ajuste Quiropractico' : null,
    plan: null,
    bono: null,
    outstandingCents: null,
    history: null,
  }
}

/** The clock times ("H:MM") a reply mentions. */
export function timesIn(text: string): string[] {
  return [...text.matchAll(/\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b/g)].map((m) => `${Number(m[1])}:${m[2]}`)
}
