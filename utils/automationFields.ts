// What a merge field in an automation resolves to: a WhatsApp template's
// {{n}} slot mapped to a source in the automation builder
// (components/automations/panels/WhatsAppPanel.vue), or a {{token}} in an automated
// email. Pure, so each value can be checked without sending anything.
//
// Appointment dates and times are written in the clinic's own time zone
// (clinics.timezone), the way its region writes them (a US clinic: month
// first, 12-hour clock), and the clinic's name, phone and address are fields of
// their own, so a clinic's template can say how to reach that location.
import type { EmailBranding } from './emailDesign'
import { earlierVisitLanguage, earlierVisitWhen } from './earlierVisitOffer'
import { mergeFieldSample } from './mergeFieldSamples'
import type { AccountRegion, MoneyCurrency } from './money'
import { regionalLocale } from './uiLanguage'
import { clockHourOptions } from './regionalClock'
import { appLinksText } from './appLinks'
import { depositLanguage, depositWhen } from './depositRelease'

export const DEFAULT_TIMEZONE = 'Europe/Madrid'

export interface MergeRecipient {
  firstName: string
  lastName: string | null
  email: string | null
}

export interface MergeContext {
  nextAppointmentAt?: string
  googleReviewUrl?: string
  /** The visit's "how did we do" page, /valorar/<token> (satisfaction_surveys). */
  satisfactionUrl?: string
  /** An online visit's link, /v/<code> (video_visits), and the code alone for a template's URL button. */
  videoUrl?: string
  videoCode?: string
  waitlistClaimLink?: string
  waitlistSlotDatetime?: string
  /**
   * An earlier time offered for a first visit (earlierVisitOffers.ts): the
   * time on offer and the visit they have, written in the language the
   * template goes out in.
   */
  earlierSlotAt?: string
  earlierVisitAt?: string
  /** An unpaid invoice's reminder (invoice.overdue): its number, what is owed, and /api/pay/<token>. */
  invoiceNumber?: string
  invoiceAmountOwed?: string
  invoicePayLink?: string
  /**
   * A deposit owed on a visit (utils/depositRelease.ts): the visit, and when
   * it is released if still unpaid, written in the language the template
   * goes out in.
   */
  depositVisitAt?: string
  depositDueAt?: string
  /**
   * An email step's form, /doc/<token>: the patient's own copy of the form the
   * step chose (config.doc_template_id), made when that email goes out.
   */
  formUrl?: string
  clinicName?: string
  clinicPhone?: string
  clinicAddress?: string
  clinicTimezone?: string
  /** The account's region (accounts.region): a US clinic writes dates month first and times on a 12-hour clock. Europe when left out. */
  region?: AccountRegion
  /** The clinic's logo (clinic-logos bucket), for an email step that shows it. */
  clinicLogoUrl?: string
  /** The account's online booking page, for an email step's booking button. */
  bookingUrl?: string
  /** accounts.email_branding: an email built from blocks takes its colours and typeface from it. */
  emailBranding?: EmailBranding
  /** The patient's default practitioner's first name; {{practitioner_first_name}} falls back to clinicName. */
  practitionerFirstName?: string
  /** The triggering appointment's practitioner's first name; {{appointment_practitioner_first_name}} falls back to clinicName. */
  appointmentPractitionerFirstName?: string
  /** When the patient's last completed visit started, for {{last_visit_month}} and {{time_since_last_visit}}. */
  lastVisitAt?: string
  /** The practitioner on the patient's record (patients.default_practitioner_id), full name, for {{usual_practitioner_name}}. */
  usualPractitionerName?: string
  /** Who saw them at their last completed visit, full name, for {{last_practitioner_name}}. */
  lastPractitionerName?: string
  /** The clinic's general email (clinics.email): an automated email's reply-to unless the step sets another. */
  clinicEmail?: string
  /** referral.visit_completed: the first name of the patient they referred, for {{referred_first_name}}. */
  referredFirstName?: string
  /** 'es' or 'en': the language the message goes out in, for month names. */
  language?: string
  /**
   * What a lead answered on the form they came in through (a Meta lead ad's
   * questions, stored on lead_events as a 'qualification' event). Each one is
   * a variable of its own, keyed by answerKey(question).
   */
  leadAnswers?: LeadAnswer[]
  /**
   * "Send test to me": fill a field that comes out empty with its example
   * value (utils/mergeFieldSamples.ts) instead. A test runs against the staff
   * member, with no appointment, invoice or visit behind it, and Meta refuses
   * a template whose parameter is empty. Never set for a real send, where an
   * empty value is the truth and the step's own fallback decides.
   */
  samples?: boolean
  /**
   * "Send test to me" again: the values to use whatever the recipient's own
   * are -- the example patient's, a real patient's, or the ones typed in the
   * dialog (utils/testSendValues.ts). Never set for a real send.
   */
  overrides?: Record<string, string>
  /** The account's currency, for the example amounts of a test send. Left out: euros. */
  sampleCurrency?: MoneyCurrency
}

export interface LeadAnswer {
  question: string
  answer: string
}

/**
 * Form answers are variables named after their question:
 * "¿Cuál sería el motivo de tu consulta?" is {{answer_cual_seria_el_motivo_de_tu_consulta}}.
 *
 * Only letters, digits and underscores, because an email's {{token}} is
 * matched with \w+ (runAutomationActions: mergePlain/mergeHtml) and has to
 * survive being typed or pasted. Accents are folded rather than dropped, so
 * the key still reads as the question; capped so a long question does not
 * make an unwieldy token.
 */
export const ANSWER_PREFIX = 'answer_'

/**
 * What a form-answer variable sends when the lead left that question blank
 * (or came in through a form without it) and the step sets no fallback of
 * its own. Never empty: Meta refuses the whole message over an empty
 * parameter, so a lead who skipped the question would get nothing at all.
 */
export const DEFAULT_ANSWER_FALLBACK = 'tu consulta'

/** A template variable's value, with a form answer's fallback applied. */
export function withAnswerFallback(source: string, value: string, fallback?: string | null): string {
  if (!source.startsWith(ANSWER_PREFIX) || value.trim()) return value
  return (fallback ?? '').trim() || DEFAULT_ANSWER_FALLBACK
}

export function answerKey(question: string): string {
  const slug = question
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 60)
    .replace(/^_+|_+$/g, '')
  return slug ? ANSWER_PREFIX + slug : ''
}

/**
 * A multiple-choice answer as Meta hands it over is the option's key, not its
 * text: "Lumbalgia (dolor lumbar)" arrives as `lumbalgia_(dolor_lumbar)` and
 * "10: Lo antes posible" as `10:_lo_antes_posible`. Underscores go back to
 * spaces -- the same thing humanise() does to the question -- but only when
 * the answer has no space of its own, since anything a person typed does.
 * Meta's lowercasing cannot be undone, and does not need to be: the answer
 * fills the middle of a sentence ("molestias de lumbalgia (dolor lumbar)").
 */
export function readableAnswer(answer: string): string {
  if (/\s/.test(answer) || !answer.includes('_')) return answer
  return answer.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * The shortest question key the loose match in findLeadAnswer accepts, in
 * words after the prefix: "motivo" alone is too generic to stand for a longer
 * question, "cual sería el motivo de tu visita" is not.
 */
const LOOSE_MATCH_MIN_WORDS = 4

/**
 * What a lead answered to the question `key` names -- the one lookup behind
 * both a {{answer_…}} variable and a branch on a form answer, so the message
 * and the branch before it cannot disagree.
 *
 * The exact question wins. Failing that, the same question with words added
 * or removed at the END: a clinic that copies its form and tidies a question
 * -- "¿Cuál sería el motivo de tu visita? (alguna molestia...)" became "¿Cuál
 * sería el motivo de tu visita?" -- would otherwise silently send every new
 * lead the fallback, while leads from ads still on the old form keep
 * answering the old wording. A later answer wins, as everywhere else.
 */
export function findLeadAnswer(answers: LeadAnswer[], key: string | null | undefined): string | undefined {
  if (!key) return undefined
  const exact = answers.filter((a) => answerKey(a.question) === key).pop()
  const match =
    exact ??
    answers
      .filter((a) => {
        const k = answerKey(a.question)
        if (!k || k === key) return false
        const [shorter, longer] = k.length < key.length ? [k, key] : [key, k]
        return longer.startsWith(shorter + '_') && shorter.slice(ANSWER_PREFIX.length).split('_').length >= LOOSE_MATCH_MIN_WORDS
      })
      .pop()
  return match ? readableAnswer(match.answer) : undefined
}

/** Every answer across a lead's form events, oldest first; a later answer to the same question wins. */
export function leadAnswersFromEvents(events: { body?: unknown }[]): LeadAnswer[] {
  const out: LeadAnswer[] = []
  for (const event of events) {
    const answers = (event.body as { answers?: unknown } | null)?.answers
    if (!Array.isArray(answers)) continue
    for (const a of answers) {
      if (a && typeof a.question === 'string' && typeof a.answer === 'string') out.push({ question: a.question, answer: a.answer })
    }
  }
  return out
}

export function automationFieldValue(recipient: MergeRecipient, source: string, context?: MergeContext): string {
  const override = context?.overrides?.[source]
  if (override) return override
  const value = fieldValue(recipient, source, context)
  // A lead's answer is left to withAnswerFallback: the step's own fallback
  // ("lo que nos contaste") reads better in a test than "[answer_…]".
  if (value || !context?.samples || source.startsWith(ANSWER_PREFIX)) return value
  return mergeFieldSample(source, context.language, context.sampleCurrency)
}

function fieldValue(recipient: MergeRecipient, source: string, context?: MergeContext): string {
  const timeZone = context?.clinicTimezone || DEFAULT_TIMEZONE
  const region = context?.region ?? 'eu'
  if (source === 'first_name') return recipient.firstName ?? ''
  if (source === 'last_name') return recipient.lastName ?? ''
  if (source === 'email') return recipient.email ?? ''
  if (source === 'google_review_link') return context?.googleReviewUrl ?? ''
  if (source === 'satisfaction_link') return context?.satisfactionUrl ?? ''
  if (source === 'video_link') return context?.videoUrl ?? ''
  if (source === 'video_code') return context?.videoCode ?? ''
  if (source === 'waitlist_claim_link') return context?.waitlistClaimLink ?? ''
  if (source === 'waitlist_slot_datetime') return context?.waitlistSlotDatetime ?? ''
  if (source === 'earlier_slot_datetime' || source === 'earlier_visit_datetime') {
    const at = source === 'earlier_slot_datetime' ? context?.earlierSlotAt : context?.earlierVisitAt
    return at ? earlierVisitWhen(at, timeZone, earlierVisitLanguage(context?.language), region) : ''
  }
  if (source === 'invoice_number') return context?.invoiceNumber ?? ''
  if (source === 'invoice_amount_owed') return context?.invoiceAmountOwed ?? ''
  if (source === 'invoice_pay_link') return context?.invoicePayLink ?? ''
  if (source === 'deposit_visit_datetime' || source === 'deposit_due_datetime') {
    const at = source === 'deposit_visit_datetime' ? context?.depositVisitAt : context?.depositDueAt
    return at ? depositWhen(at, timeZone, depositLanguage(context?.language), region) : ''
  }
  if (source === 'form_link') return context?.formUrl ?? ''
  // The clinic's online booking page -- what a "come back" message asks them to use.
  if (source === 'booking_link') return context?.bookingUrl ?? ''
  if (source === 'clinic_name') return context?.clinicName ?? ''
  if (source === 'clinic_phone') return context?.clinicPhone ?? ''
  // "Soy Léa" -- and "Soy Clínica Centro" for a patient with no practitioner
  // on their record, because Meta refuses a message with an empty parameter
  // and a recall that never goes out helps nobody.
  if (source === 'referred_first_name') return (context?.referredFirstName ?? '').trim()
  if (source === 'practitioner_first_name') return (context?.practitionerFirstName ?? '').trim() || context?.clinicName || ''
  if (source === 'appointment_practitioner_first_name') return (context?.appointmentPractitionerFirstName ?? '').trim() || context?.clinicName || ''
  // "desde junio": the month of the last completed visit, in the language
  // the message goes out in. Empty for someone who has never completed one.
  if (source === 'last_visit_month') {
    if (!context?.lastVisitAt) return ''
    const locale = (context.language ?? 'es').toLowerCase().startsWith('en') ? 'en-GB' : 'es-ES'
    return new Date(context.lastVisitAt).toLocaleString(locale, { month: 'long', timeZone })
  }
  // "4 meses": how long since the last completed visit, in the message's language.
  if (source === 'time_since_last_visit') return context?.lastVisitAt ? timeSinceLastVisit(context.lastVisitAt, context.language) : ''
  // The clinic's name when there is nobody, like {{practitioner_first_name}}:
  // Meta refuses a message with an empty parameter.
  if (source === 'usual_practitioner_name') return (context?.usualPractitionerName ?? '').trim() || context?.clinicName || ''
  if (source === 'last_practitioner_name') return (context?.lastPractitionerName ?? '').trim() || context?.clinicName || ''
  // The patient app in both stores. The same for every clinic: it is one app.
  if (source === 'app_links') return appLinksText()
  // One line: a template variable cannot hold a line break.
  if (source === 'clinic_address') return (context?.clinicAddress ?? '').replace(/\s*\n\s*/g, ', ')
  if (source === 'next_appointment') {
    if (!context?.nextAppointmentAt) return ''
    return new Date(context.nextAppointmentAt).toLocaleString(regionalLocale('es-ES', region), { day: 'numeric', month: 'long', year: 'numeric', ...clockHourOptions(region), minute: '2-digit', timeZone })
  }
  // Split date/time -- some WhatsApp templates (Meta's own approved
  // "appointment_reminder" among them) have separate {{n}} slots for the
  // date and the time rather than one combined string like next_appointment.
  if (source === 'appointment_date') {
    if (!context?.nextAppointmentAt) return ''
    return new Date(context.nextAppointmentAt).toLocaleString(regionalLocale('es-ES', region), { day: 'numeric', month: 'long', year: 'numeric', timeZone })
  }
  if (source === 'appointment_time') {
    if (!context?.nextAppointmentAt) return ''
    return new Date(context.nextAppointmentAt).toLocaleString(regionalLocale('es-ES', region), { ...clockHourOptions(region), minute: '2-digit', timeZone })
  }
  if (source.startsWith(ANSWER_PREFIX)) {
    const answer = findLeadAnswer(context?.leadAnswers ?? [], source)
    // One line, for the same reason as the address: Meta refuses a template
    // parameter with a line break in it, and a free-text answer can have one.
    return (answer ?? '').trim().replace(/\s*\n\s*/g, ', ')
  }
  return ''
}

/**
 * {{time_since_last_visit}}: "4 meses", "2 semanas", "1 año y 3 meses".
 *
 * Calendar months rather than 30-day blocks, so a visit on 10 March is
 * "4 meses" on 10 July and not a day before. Under two weeks it counts days,
 * under eight weeks weeks, and from a year it says years and months -- the
 * words a person would use in "han pasado … desde tu última visita".
 */
export function timeSinceLastVisit(lastVisitAt: string, language?: string | null, now: Date = new Date()): string {
  const from = new Date(lastVisitAt)
  if (Number.isNaN(from.getTime())) return ''
  const en = (language ?? 'es').toLowerCase().startsWith('en')
  const word = (n: number, one: [string, string], many: [string, string]) => `${n} ${en ? (n === 1 ? one[0] : many[0]) : n === 1 ? one[1] : many[1]}`
  const days = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 86_400_000))
  if (days < 14) return word(Math.max(1, days), ['day', 'día'], ['days', 'días'])
  if (days < 56) return word(Math.floor(days / 7), ['week', 'semana'], ['weeks', 'semanas'])
  let months = (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + (now.getUTCMonth() - from.getUTCMonth())
  if (now.getUTCDate() < from.getUTCDate()) months--
  months = Math.max(1, months)
  if (months < 12) return word(months, ['month', 'mes'], ['months', 'meses'])
  const years = Math.floor(months / 12)
  const rest = months % 12
  const y = word(years, ['year', 'año'], ['years', 'años'])
  return rest ? `${y} ${en ? 'and' : 'y'} ${word(rest, ['month', 'mes'], ['months', 'meses'])}` : y
}

/**
 * Who signs a recall ({{practitioner_first_name}}): the patient's own
 * practitioner, unless they are away. Léa's patients were still sent "Hola,
 * soy Léa" through her maternity leave (recorded since 2 Oct), and answered
 * "Ok, Lea" to someone who was not there to read it (20 Oct 2026).
 *
 * Away, it is whoever of the rest saw them most recently, else the first
 * practitioner who is in -- someone the patient can actually be booked
 * with. Null when nobody is (the field falls back to the clinic's name).
 */
export function recallSignerId(opts: {
  usual: string | null
  /** Practitioners of their past visits, most recent first. */
  recentWith: string[]
  /** Practitioners with an approved absence covering today. */
  away: Set<string>
  /** Every active practitioner, in a stable order. */
  practitioners: string[]
}): string | null {
  if (opts.usual && !opts.away.has(opts.usual)) return opts.usual
  const active = new Set(opts.practitioners)
  return opts.recentWith.find((id) => active.has(id) && !opts.away.has(id))
    ?? opts.practitioners.find((id) => !opts.away.has(id))
    ?? null
}

/** How far back a cancellation or a handover holds an automated recall. */
export const RECALL_HOLD_DAYS = 7

/**
 * Why an automated recall should not go out now, or null to send it.
 *
 * A recall asks "¿te busco un hueco?". On 30 Oct 2026 one went to a parent
 * six hours after they had cancelled their own visit to see a trauma
 * specialist -- a case the receptionist had just handed to the chiropractor
 * -- and went twice, once for each child, to the same phone. Each of the
 * three is a reason to hold it:
 *
 * - someone in the conversation cancelled a visit due within the last
 *   RECALL_HOLD_DAYS or still ahead: they have just said they are not
 *   coming, and why is the team's to follow up, not a template's;
 * - the conversation was handed to a person in that time: a person is
 *   dealing with it;
 * - this phone already got this template in the last day.
 */
export function recallHoldReason(facts: { cancelledRecently: boolean; handedOver: boolean; alreadySentToPhone: boolean }): string | null {
  if (facts.cancelledRecently) return `Recall held: an appointment due in the last ${RECALL_HOLD_DAYS} days or still ahead was cancelled.`
  if (facts.handedOver) return `Recall held: the conversation was handed to a person in the last ${RECALL_HOLD_DAYS} days.`
  if (facts.alreadySentToPhone) return 'Recall held: this phone already received this template in the last day.'
  return null
}
