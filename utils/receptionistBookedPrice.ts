import type { MoneyCurrency } from './money'
import { promptAmount, type PromptType } from './receptionistTypes'

/**
 * The price of a first visit someone already has booked is the price of THAT
 * visit's type, not the clinic's regular first visit.
 *
 * A new patient the desk had just booked on the 50 € first-visit offer asked
 * "¿Precio de la sesión?" and was told "La primera visita cuesta 70 €" -- the
 * regular first visit, which is what "What you can offer" lists for someone
 * who did not come from an ad (17 Dec 2026). The visit in the diary was the
 * offer, and that is what they will pay.
 *
 * So a reply is checked in code (misstatedBookedPrice): when they have a
 * first visit booked and the reply gives the price of another first-visit
 * type without ever saying the booked one, it goes back once with the right
 * price, and the second time the amount is put right in the text.
 */
export interface BookedPriceCheck {
  /** What their booked first visits cost, in cents. */
  booked: number[]
  /** The other first-visit prices the clinic has, in cents: the ones a reply must not give them instead. */
  regular: number[]
  currency?: MoneyCurrency
}

function isFirstVisit(type: PromptType): boolean {
  return Boolean(type.stage?.startsWith('first_visit'))
}

function pricesOf(types: PromptType[]): number[] {
  return [...new Set(types.filter((t) => isFirstVisit(t) && (t.priceCents ?? 0) > 0).map((t) => t.priceCents as number))]
}

/**
 * What the check needs, or null when there is nothing to check: no first
 * visit booked with a price, or no other first-visit price to confuse it with.
 */
export function bookedPriceCheck(bookedTypes: PromptType[], offeredTypes: PromptType[]): BookedPriceCheck | null {
  const booked = pricesOf(bookedTypes)
  if (booked.length === 0) return null
  const regular = pricesOf(offeredTypes).filter((cents) => !booked.includes(cents))
  if (regular.length === 0) return null
  return { booked, regular, currency: bookedTypes.find((t) => t.currency)?.currency }
}

const EURO_AMOUNT = /(\d{1,4}(?:[.,]\d{1,2})?)\s?(?:€|euros?\b|eur\b)/gi
const DOLLAR_AMOUNT = /\$\s?(\d{1,4}(?:[.,]\d{1,2})?)|(\d{1,4}(?:\.\d{1,2})?)\s?(?:dollars?\b|usd\b)/gi

function toCents(raw: string): number {
  return Math.round(Number.parseFloat(raw.replace(',', '.')) * 100)
}

function amountPattern(currency: MoneyCurrency | undefined): RegExp {
  return new RegExp((currency === 'USD' ? DOLLAR_AMOUNT : EURO_AMOUNT).source, 'gi')
}

/** The amounts of money a text gives, in cents. */
export function amountsIn(text: string, currency?: MoneyCurrency): number[] {
  return [...text.matchAll(amountPattern(currency))].map((m) => toCents(m[1] ?? m[2] ?? '0'))
}

// "¿Y sin la oferta cuánto sería?": the regular price is what they asked for.
const ASKS_OTHER_PRICE = /\b(?:oferta|normal|habitual|descuento|sin\s+promo\w*|promoci[oó]n|offer|regular|usual|discount|full\s+price)\b/i

/**
 * The other first-visit price a reply gives them in place of their booked
 * visit's (in cents), or null. A reply that also says the booked price
 * ("50 € en lugar de 70 €") is fine, and so is any reply to someone who asked
 * about the offer or the regular price themselves.
 */
export function misstatedBookedPrice(text: string, check: BookedPriceCheck, lastInbound?: string | null): number | null {
  if (lastInbound && ASKS_OTHER_PRICE.test(lastInbound)) return null
  const amounts = amountsIn(text, check.currency)
  if (amounts.length === 0 || amounts.some((cents) => check.booked.includes(cents))) return null
  return amounts.find((cents) => check.regular.includes(cents)) ?? null
}

/** What is said to the model when its reply gives their booked first visit the wrong price. */
export function bookedPriceNote(wrongCents: number, check: BookedPriceCheck): string {
  const booked = check.booked.map((cents) => promptAmount(cents, check.currency)).join(' or ')
  return `[Note from the clinic system, not from the patient] Your reply gives ${promptAmount(wrongCents, check.currency)}, but the first visit they already have booked costs ${booked}: that is the price of the visit in the diary, and what they will pay. When they ask what their visit or session costs, give that price. Do not name the type of appointment. Write only the message.`
}

/**
 * The reply with the wrong price put right, when there is one booked price
 * to put; otherwise unchanged.
 */
export function withBookedPrice(text: string, wrongCents: number, check: BookedPriceCheck): string {
  if (check.booked.length !== 1) return text
  const right = promptAmount(check.booked[0]!, check.currency)
  return text.replace(amountPattern(check.currency), (match, a?: string, b?: string) => (toCents(a ?? b ?? '0') === wrongCents ? right : match))
}
