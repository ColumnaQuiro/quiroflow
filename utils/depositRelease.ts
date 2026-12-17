// A deposit that frees the slot when it is not paid
// (20261210062226_deposit_releases_the_slot.sql says why).
//
// What is decided here, with no database: when an unpaid deposit releases its
// visit, what the 15-minute step does next with a visit that owes one, and
// the words the patient reads -- in their language, Spanish or English, as
// everything a clinic sends (patients.preferred_language).
//
// Pure, with no `~` imports: the app auto-imports this directory too, and in
// its build `~` resolves to mobile/.
//
// Amounts are in the account's currency (accounts.region): every function
// that writes one takes an optional `currency`, euros when it is left out, and
// the server passes the account's (server/utils/accountMoney.ts).

import type { AccountRegion, MoneyCurrency } from './money'
import { regionalLocale } from './uiLanguage'
import { clockHourOptions } from './regionalClock'

/** Less time than this left to pay, and the visit gets no deadline at all. */
export const DEPOSIT_MIN_HOURS_TO_PAY = 1
/** Released no later than this before the visit, so the time is still worth something to somebody else. */
export const DEPOSIT_RELEASE_BEFORE_VISIT_HOURS = 2
/** What a type gets when a clinic first switches the release on. */
export const DEPOSIT_DEFAULT_HOURS_TO_PAY = 24
export const DEPOSIT_DEFAULT_REMINDER_HOURS = 6
/** A reminder that would go this soon after the booking is not sent: they have just had the link. */
export const DEPOSIT_REMINDER_MIN_GAP_HOURS = 1

const HOUR_MS = 3600_000

/**
 * When an unpaid deposit releases a visit booked at `bookedAt` for
 * `startsAt`: `hours` after booking, never later than two hours before the
 * visit; null when that leaves under an hour to pay, or the type has no
 * release. public.deposit_due_at says the same in SQL.
 */
export function depositDueAt(bookedAt: Date, startsAt: Date, hours: number | null | undefined): Date | null {
  if (hours == null || !Number.isFinite(hours) || hours <= 0) return null
  const due = Math.min(bookedAt.getTime() + hours * HOUR_MS, startsAt.getTime() - DEPOSIT_RELEASE_BEFORE_VISIT_HOURS * HOUR_MS)
  if (due < bookedAt.getTime() + DEPOSIT_MIN_HOURS_TO_PAY * HOUR_MS) return null
  return new Date(due)
}

/** When the reminder goes: `reminderHours` before the release, or null when there is none or it would crowd the booking. */
export function depositRemindAt(bookedAt: Date, dueAt: Date, reminderHours: number | null | undefined): Date | null {
  if (!reminderHours || reminderHours <= 0) return null
  const at = dueAt.getTime() - reminderHours * HOUR_MS
  if (at < bookedAt.getTime() + DEPOSIT_REMINDER_MIN_GAP_HOURS * HOUR_MS) return null
  return new Date(at)
}

/** A visit that owes a deposit, as the 15-minute step reads it. */
export interface DepositVisit {
  status: string
  deletedAt: string | null
  checkedInAt: string | null
  /** When it was booked: what the reminder is kept clear of. */
  createdAt: string
  dueAt: string
  remindedAt: string | null
  /** The deposit invoice's status; null when it is gone. */
  invoiceStatus: string | null
  /** What has been paid on that invoice. */
  paidCents: number
  /** appointment_types.deposit_reminder_hours. */
  reminderHours: number | null
}

/**
 * What to do now with a visit that owes a deposit:
 * - 'paid'    -- the deposit is in (or the desk took payment on it): the
 *                deadline goes, and they are thanked if the link reached them;
 * - 'gone'    -- nothing is owed any more: the visit was cancelled, moved to
 *                the bin, attended, or its deposit voided by hand;
 * - 'release' -- past due and unpaid: cancelled, the time freed, they are told;
 * - 'remind'  -- time for the one reminder;
 * - 'wait'    -- nothing yet.
 */
export type DepositStep = 'paid' | 'gone' | 'release' | 'remind' | 'wait'

export function depositStep(visit: DepositVisit, now: Date): DepositStep {
  if (visit.paidCents > 0 || visit.invoiceStatus === 'paid') return 'paid'
  if (visit.invoiceStatus === 'void') return 'gone'
  if (visit.status !== 'booked' || visit.deletedAt || visit.checkedInAt) return 'gone'
  const due = new Date(visit.dueAt)
  if (now.getTime() >= due.getTime()) return 'release'
  if (!visit.remindedAt) {
    const remindAt = depositRemindAt(new Date(visit.createdAt), due, visit.reminderHours)
    if (remindAt && now.getTime() >= remindAt.getTime()) return 'remind'
  }
  return 'wait'
}

/** Whether a type asks for a deposit when `source` books it: online always when it takes payment; the receptionist and the desk only when it says so. */
export function typeAsksForDeposit(
  type: { online_payment_required?: boolean | null; deposit_on_every_booking?: boolean | null; online_deposit_cents?: number | null; default_price_cents?: number | null },
  source: 'online' | 'receptionist' | 'staff',
): boolean {
  if (!type.online_payment_required) return false
  if (source !== 'online' && !type.deposit_on_every_booking) return false
  return (type.online_deposit_cents ?? type.default_price_cents ?? 0) > 0
}

// --- Words ------------------------------------------------------------------

export type DepositLanguage = 'es' | 'en'

/** The language they are written to in: English for an English record, Spanish otherwise. */
export function depositLanguage(preferred: string | null | undefined): DepositLanguage {
  return (preferred ?? '').toLowerCase().startsWith('en') ? 'en' : 'es'
}

/** "5 €", "52,50 €"; in English "€5", "€52.50"; in dollars "$5", "$52.50" either way. */
export function depositAmount(cents: number, language: DepositLanguage, currency: MoneyCurrency = 'EUR'): string {
  const units = cents / 100
  const whole = Number.isInteger(units)
  if (currency === 'USD') return `$${whole ? units : units.toFixed(2)}`
  if (language === 'en') return `€${whole ? units : units.toFixed(2)}`
  return `${whole ? units : units.toFixed(2).replace('.', ',')} €`
}

/**
 * "lunes 15 de diciembre a las 10:00" / "Monday 15 December at 10:00", on the
 * clinic's clock; for a clinic in the United States (accounts.region)
 * "Monday December 15 at 10:00 AM".
 */
export function depositWhen(at: string | Date, timeZone: string, language: DepositLanguage, region: AccountRegion = 'eu'): string {
  const date = new Date(at)
  const locale = regionalLocale(language === 'en' ? 'en-GB' : 'es-ES', region)
  const day = date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone }).replace(/^(\p{L}+),\s*/u, '$1 ')
  const time = date.toLocaleTimeString(locale, { ...clockHourOptions(region), minute: '2-digit', timeZone })
  return language === 'en' ? `${day} at ${time}` : `${day} a las ${time}`
}

function hoursWords(hours: number, language: DepositLanguage): string {
  if (language === 'en') return hours === 1 ? '1 hour' : `${hours} hours`
  return hours === 1 ? '1 hora' : `${hours} horas`
}

/** Whether a message told them about a deposit: what the receptionist's consent rests on. */
export function mentionsDeposit(text: string | null | undefined): boolean {
  return /dep[oó]sito|señal|\bdeposit\b|\bfianza\b/i.test(text ?? '')
}

export interface TypeDeposit {
  amountCents: number
  hoursToPay: number | null
  /** The account's currency; euros when left out. */
  currency?: MoneyCurrency
}

/**
 * Whether book_appointment must ask before booking a type with a deposit:
 * neither the clinic's last message nor what they wrote since says a word
 * about one. Accepting times offered with the deposit beside them is
 * accepting the deposit.
 */
export function depositNeedsConsent(deposit: TypeDeposit | null | undefined, clinicLastWords: string | null | undefined, theirWords: string[] | null | undefined): boolean {
  if (!deposit) return false
  return !mentionsDeposit(clinicLastWords) && !(theirWords ?? []).some((words) => mentionsDeposit(words))
}

/** book_appointment's refusal while they have not been told about the deposit. */
export function depositConsentRefusal(typeName: string, date: string, time: string, deposit: TypeDeposit): string {
  const ask = (language: DepositLanguage) => depositAskText({ ...deposit, language })
  return `${typeName} asks for a deposit before it is booked, and they have not been told yet. Do not book it and do not say it is booked. Tell them ${time} on ${date} is free and ask, in their language, as in: "${ask('es')}" (in English: "${ask('en')}"). Book it once they say yes.`
}

/** offer_times' line for times of a type with a deposit: said with the times. */
export function depositOfferLine(typeName: string, deposit: TypeDeposit): string {
  return `Booking ${typeName} asks for a deposit of ${depositAmount(deposit.amountCents, 'en', deposit.currency)}, paid through a link once it is booked, which comes off the price of the visit${deposit.hoursToPay ? `; unpaid after ${deposit.hoursToPay} hours, the time is released` : ''}: say so with the times.`
}

/** book_appointment's line once a visit with a deposit is booked: the link, to give exactly. */
export function depositBookedLine(opts: { amountCents: number; link: string; dueAt: string | null; timeZone: string; currency?: MoneyCurrency }): string {
  return `A deposit of ${depositAmount(opts.amountCents, 'en', opts.currency)} is owed on it: give them this link to pay it, exactly as it is: ${opts.link} Say it comes off the price of the visit${opts.dueAt ? `, and that if it is not paid by ${depositWhen(opts.dueAt, opts.timeZone, 'en')} the time is released` : ''}.`
}

/**
 * Asked before the receptionist books a type with a deposit (book_appointment
 * refuses until a message of the clinic's has said it): the deposit, that it
 * comes off the price, the time to pay, and the question.
 */
export function depositAskText(opts: { amountCents: number; hoursToPay: number | null; language: DepositLanguage; currency?: MoneyCurrency }): string {
  const amount = depositAmount(opts.amountCents, opts.language, opts.currency)
  if (opts.language === 'en') {
    return `To book it there is a ${amount} deposit, paid through a link, which comes off the price of the visit.${opts.hoursToPay ? ` You have ${hoursWords(opts.hoursToPay, 'en')} to pay it, or the time is released.` : ''} Shall I book it?`
  }
  return `Para reservarla hay que pagar un depósito de ${amount} por un enlace, que se descuenta del precio de la visita.${opts.hoursToPay ? ` Tienes ${hoursWords(opts.hoursToPay, 'es')} para pagarlo; si no, la hora se libera.` : ''} ¿Te la reservo?`
}

/** Added to an offer of times for a type with a deposit, when the reply did not say it: accepting one of them is then agreeing to it. */
export function depositOfferNote(opts: { amountCents: number; hoursToPay: number | null; language: DepositLanguage; currency?: MoneyCurrency }): string {
  const amount = depositAmount(opts.amountCents, opts.language, opts.currency)
  if (opts.language === 'en') {
    return `To book, there is a ${amount} deposit paid through a link, which comes off the price of the visit${opts.hoursToPay ? ` (${hoursWords(opts.hoursToPay, 'en')} to pay it)` : ''}.`
  }
  return `Para reservar hay que pagar un depósito de ${amount} por un enlace, que se descuenta del precio de la visita${opts.hoursToPay ? ` (${hoursWords(opts.hoursToPay, 'es')} para pagarlo)` : ''}.`
}

/** The link, right after a booking: what they pay, where, and by when. */
export function depositLinkText(opts: { amountCents: number; link: string; dueAt: string | null; timeZone: string; language: DepositLanguage; currency?: MoneyCurrency; region?: AccountRegion }): string {
  const amount = depositAmount(opts.amountCents, opts.language, opts.currency)
  const due = opts.dueAt ? depositWhen(opts.dueAt, opts.timeZone, opts.language, opts.region) : null
  if (opts.language === 'en') {
    return `To confirm it, pay the ${amount} deposit here: ${opts.link} It comes off the price of the visit.${due ? ` If it is not paid by ${due}, the time is released.` : ''}`
  }
  return `Para confirmarla, paga el depósito de ${amount} aquí: ${opts.link} Se descuenta del precio de la visita.${due ? ` Si no está pagado antes del ${due}, la hora se libera.` : ''}`
}

function greeting(firstName: string | null | undefined, language: DepositLanguage): string {
  const name = (firstName ?? '').trim().split(/\s+/)[0] ?? ''
  if (language === 'en') return name ? `Hi ${name},` : 'Hi,'
  return name ? `Hola ${name},` : 'Hola,'
}

/** The reminder before the release, as free text (inside WhatsApp's 24 hours, or in the app). */
export function depositReminderText(opts: { firstName: string | null; amountCents: number; link: string; visitAt: string; dueAt: string; timeZone: string; language: DepositLanguage; currency?: MoneyCurrency; region?: AccountRegion }): string {
  const amount = depositAmount(opts.amountCents, opts.language, opts.currency)
  const visit = depositWhen(opts.visitAt, opts.timeZone, opts.language, opts.region)
  const due = depositWhen(opts.dueAt, opts.timeZone, opts.language, opts.region)
  if (opts.language === 'en') {
    return `${greeting(opts.firstName, 'en')} we have not received the ${amount} deposit for your visit on ${visit} yet. You can pay it here: ${opts.link} If it is not paid by ${due}, the visit will be cancelled and the time released.`
  }
  return `${greeting(opts.firstName, 'es')} aún no hemos recibido el depósito de ${amount} de tu cita del ${visit}. Puedes pagarlo aquí: ${opts.link} Si no está pagado antes del ${due}, la cita se cancelará y la hora quedará libre.`
}

/** Told once the visit is released. */
export function depositReleasedText(opts: { firstName: string | null; visitAt: string; timeZone: string; language: DepositLanguage; region?: AccountRegion }): string {
  const visit = depositWhen(opts.visitAt, opts.timeZone, opts.language, opts.region)
  if (opts.language === 'en') {
    return `${greeting(opts.firstName, 'en')} we have not received the deposit for your visit on ${visit}, so we have had to release the time. If you still want to come, write to us and we will find you another.`
  }
  return `${greeting(opts.firstName, 'es')} no hemos recibido el pago del depósito de tu cita del ${visit}, así que hemos tenido que liberar la hora. Si aún quieres venir, escríbenos y te buscamos otro horario.`
}

/** Once it is paid. */
export function depositPaidText(opts: { firstName: string | null; visitAt: string; timeZone: string; language: DepositLanguage; region?: AccountRegion }): string {
  const visit = depositWhen(opts.visitAt, opts.timeZone, opts.language, opts.region)
  const name = (opts.firstName ?? '').trim().split(/\s+/)[0] ?? ''
  if (opts.language === 'en') return `Perfect${name ? `, ${name}` : ''}: we have received your payment. Your visit on ${visit} is confirmed.`
  return `¡Perfecto${name ? `, ${name}` : ''}! Hemos recibido tu pago. Tu cita del ${visit} está confirmada.`
}

// --- WhatsApp templates -----------------------------------------------------
//
// Outside WhatsApp's 24 hours only an approved template may start a
// conversation. Each clinic creates these in its own WhatsApp account
// (Settings › WhatsApp, or WhatsApp Manager), category Utility, in Spanish
// and English under one name each. Until they are approved, a reminder or a
// notice that has to be a template is not sent -- the release still happens:
// the deadline was in the message with the link.

export const DEPOSIT_TEMPLATES = {
  /** The link and the deadline: sent by the desk's booking, and as the reminder. */
  pending: 'senal_pendiente',
  /** The visit was released. */
  released: 'senal_cita_liberada',
  /** Paid: the visit is confirmed. */
  paid: 'senal_recibida',
} as const

export type DepositTemplate = keyof typeof DEPOSIT_TEMPLATES

/**
 * The bodies to submit to Meta (category Utility), {{n}} in order: pending -- first name, the visit,
 * the amount, the link, the deadline; released and paid -- first name, the
 * visit. The automation runner fills them from these sources.
 */
export const DEPOSIT_TEMPLATE_BODIES: Record<DepositTemplate, { body: { es: string; en: string }; sources: string[] }> = {
  pending: {
    // Sent to the patient in Spanish or English (preferred_language): not interface text.
    body: {
      es: 'Hola {{1}}, tu cita del {{2}} está reservada. Para confirmarla, paga el depósito de {{3}} aquí: {{4}} Se descuenta del precio de la visita. Si no está pagado antes del {{5}}, la cita se cancelará y la hora quedará libre.',
      en: 'Hi {{1}}, your visit on {{2}} is booked. To confirm it, pay the {{3}} deposit here: {{4}} It comes off the price of the visit. If it is not paid by {{5}}, the visit will be cancelled and the time released.',
    },
    sources: ['first_name', 'deposit_visit_datetime', 'invoice_amount_owed', 'invoice_pay_link', 'deposit_due_datetime'],
  },
  released: {
    // Sent to the patient in Spanish or English (preferred_language): not interface text.
    body: {
      es: 'Hola {{1}}, no hemos recibido el pago del depósito de tu cita del {{2}}, así que hemos tenido que liberar la hora. Si aún quieres venir, escríbenos y te buscamos otro horario.',
      en: 'Hi {{1}}, we have not received the deposit for your visit on {{2}}, so we have had to release the time. If you still want to come, write to us and we will find you another.',
    },
    sources: ['first_name', 'deposit_visit_datetime'],
  },
  paid: {
    // Sent to the patient in Spanish or English (preferred_language): not interface text.
    body: {
      es: 'Hola {{1}}, hemos recibido tu pago. Tu cita del {{2}} está confirmada. ¡Te esperamos!',
      en: 'Hi {{1}}, we have received your payment. Your visit on {{2}} is confirmed. See you then!',
    },
    sources: ['first_name', 'deposit_visit_datetime'],
  },
}
