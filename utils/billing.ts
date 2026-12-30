import { screenRegion, uiLocaleTag, uses12HourClock, type UiLanguage } from './uiLanguage'
import { formatMoney, moneyCurrency, type AccountRegion, type MoneyCurrency } from './money'
// Money and dates, for the whole app.
//
// Every screen that shows a euro amount comes through here. It did not use
// to: each call site built its own string, and the result was `€45.00` on the
// patient record and calendar -- symbol first, dot decimal, which is English
// convention -- next to `45,00 €` on the subscription page. The same patient's
// balance read differently depending on which screen you were standing on.
//
// Cents in, formatted string out. The only exceptions are input values and
// CSV cells, which stay machine-readable and say so where they are.
//
// The rule that matters most here is the separation between what a plan
// COSTS PER MONTH and what the NEXT CHARGE will be. They are different
// numbers on an annual plan -- the charge is twelve months at once -- and
// they were once produced by the same helper, so an annual customer was told
// their next payment was 44,00 € while Stripe took 528,00 €. There is
// deliberately no function here that can be asked for "the price" without
// saying which of the two it means.

/** Spain is the only market today; both formats are fixed to it deliberately. */
const LOCALE = 'es-ES'

export const MONTHS_PER_YEAR = 12

/**
 * Spanish IVA on QuiroFlow's own subscription. Only for figures that are
 * labelled as derived from a price ("118,00 € + IVA · 142,78 € con IVA"):
 * what Stripe will actually take comes from its upcoming invoice, which knows
 * the customer's real tax rate.
 */
export const SUBSCRIPTION_IVA_RATE = 0.21

let resolvePaysIva: () => boolean = () => true

/** plugins/money-currency.ts sets it from useSubscriptionIva(). */
export function setSubscriptionIvaResolver(fn: () => boolean) {
  resolvePaysIva = fn
}

/**
 * The tax QuiroFlow adds to its own subscription: Spanish IVA for a clinic in
 * Europe, none for one in the United States (a service sold from Spain to a
 * business outside the EU carries no IVA) or in the Canaries, which are
 * outside the IVA's territory (utils/subscriptionTax.ts).
 */
export function subscriptionTaxRate(currency: MoneyCurrency = moneyCurrency()): number {
  return currency === 'USD' || !resolvePaysIva() ? 0 : SUBSCRIPTION_IVA_RATE
}

/** A price ex-IVA with IVA added, to the cent; unchanged for a clinic that pays none. */
export function withIva(cents: number, currency: MoneyCurrency = moneyCurrency()): number {
  return Math.round(cents * (1 + subscriptionTaxRate(currency)))
}

/**
 * Dollars per euro for QuiroFlow's own prices to a clinic in the United
 * States. Fixed, not live: a price list that moved with the market every day
 * would bill the same plan differently each month. Set on 17 Dec 2026 from
 * the ECB rate of the week (about 1.07); scripts/stripe-usd-prices.mjs writes
 * the same figures into Stripe, so change both together.
 */
export const USD_PER_EUR = 1.07

/**
 * One of QuiroFlow's prices, stored in euro cents (plans, addons, the
 * receptionist's block), in the currency the clinic is billed in: as it is
 * for Europe; for the United States converted at USD_PER_EUR and rounded UP
 * to the whole dollar, so 45 € is $49 and 19 € is $21. Per unit, before any
 * multiplying -- exactly what Stripe holds for each price, so a total worked
 * out on screen is the total Stripe charges.
 */
export function planPriceIn(eurCents: number, currency: MoneyCurrency = moneyCurrency()): number {
  if (currency !== 'USD') return eurCents
  return Math.ceil((eurCents * USD_PER_EUR) / 100) * 100
}

/** A row of QuiroFlow prices (plans, addons) with every `*_price_cents` in the billing currency. */
export function billingPrices<T extends object>(row: T, currency: MoneyCurrency = moneyCurrency()): T {
  if (currency !== 'USD') return row
  const out = { ...row } as Record<string, unknown>
  for (const [key, value] of Object.entries(out)) {
    if (key.endsWith('_price_cents') && typeof value === 'number') out[key] = planPriceIn(value, currency)
  }
  return out as T
}

/**
 * An amount of QuiroFlow's own billing -- a price already passed through
 * billingPrices/planPriceIn, or a charge Stripe reports -- in the currency
 * the clinic is billed in. formatEur is for what is euros everywhere.
 */
export function formatBilling(cents: number, opts: { whole?: boolean; trimZeroCents?: boolean; currency?: MoneyCurrency } = {}): string {
  return formatMoney(cents, { ...opts, currency: opts.currency ?? moneyCurrency() })
}

/**
 * A subscription label as a clinic that pays no IVA reads it: "/mo + IVA"
 * becomes "/mo", "IVA included" goes. Lets the strings keep one wording, and
 * their Portuguese and German entries, for everyone.
 */
export function withoutIva(text: string, currency: MoneyCurrency = moneyCurrency()): string {
  if (subscriptionTaxRate(currency) > 0) return text
  return text
    .replace(/\s*(Amounts include IVA\.|Los importes incluyen IVA\.)/g, '')
    .replace(/,?\s*(IVA included|IVA incluido|incl\. IVA|con IVA)/g, '')
    .replace(/\s*\+\s*IVA\b/g, '')
    .replace(/^\s*·\s*/, '')
    .trim()
}

/**
 * An amount in euros, whatever the account's region: for QuiroFlow's OWN
 * prices -- the subscription, its add-ons, a referral reward -- which are
 * charged in euros everywhere. A clinic's money (its prices, charges,
 * balances, reports) goes through formatMoney in utils/money.ts, which is in
 * the account's currency.
 */
export function formatEur(cents: number, opts: { whole?: boolean } = {}): string {
  return formatMoney(cents, { ...opts, currency: 'EUR' })
}

/**
 * A share as a whole percentage, "42%", or "—" when there is nothing to take
 * a share of. `part` of `whole` (default 100, for a value that already is a
 * percentage); pass whole = 1 for a ratio. 27 screens wrote their own, with
 * "42%" and "42 %" and two different dashes; the reports' "42%" is the one
 * most of them used.
 */
export function formatPercent(part: number | null | undefined, whole = 100): string {
  if (part == null || Number.isNaN(part) || !(whole > 0)) return '—'
  return `${Math.round((part / whole) * 100)}%`
}

/**
 * How far along something is, 0 to 100, for the width of a bar and the figure
 * beside it: a whole number, never past 100, 0 while there is nothing to do.
 * formatPercent writes a share as text; this is the number.
 */
export function percentDone(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
}

/** formatEur for a figure already in euros rather than cents. */
export function formatEurFromAmount(euros: number): string {
  return formatEur(Math.round(euros * 100))
}

// Dates, unlike amounts, follow the language they are read in. The helpers
// below were fixed to Spanish too, and a staff member using QuiroFlow in
// English read "Patient since 16 de junio de 2025" beside "Sat 8 Aug". Each
// takes the reader's language; Spanish when none is given, which is what the
// server-side callers (documents, messages to patients) want. A component gets
// them bound to the staff member's language from useDates().
export type DateLanguage = UiLanguage
const dateLocale = (lang: DateLanguage) => uiLocaleTag(lang)

// A plain day, "2026-12-23" -- a birthday, a due date, the end of an
// absence -- is that day wherever it is read. new Date() takes it as midnight
// UTC, which west of Greenwich is still the day before: in a clinic in New York
// every date of birth read one day early. Noon here is the same day everywhere.
function readDate(iso: string | Date): Date {
  if (typeof iso !== 'string') return iso
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso)
}

/** "21 de octubre de 2026" / "21 October 2026". */
export function formatLongDate(iso: string | Date, lang: DateLanguage = 'es'): string {
  const date = readDate(iso)
  return date.toLocaleDateString(dateLocale(lang), { year: 'numeric', month: 'long', day: 'numeric' })
}

/**
 * "in 21 days" / "today" / "3 days ago", from whole days between the two
 * dates. Intl.RelativeTimeFormat rather than a hand-rolled table so the
 * Spanish reads correctly ("dentro de 21 días") when the UI is in Spanish.
 */
export function formatRelativeDays(iso: string | Date, language: DateLanguage, now = new Date()): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso
  const startOfDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000)
  if (days === 0) return language === 'es' ? 'hoy' : language === 'en' ? 'today' : new Intl.RelativeTimeFormat(uiLocaleTag(language), { numeric: 'auto' }).format(0, 'day')
  return new Intl.RelativeTimeFormat(uiLocaleTag(language), { numeric: 'auto' }).format(days, 'day')
}

/** "28 oct 2026" / "28 Oct 2026" -- a row date that may be from another year (a ledger, a list of facturas). */
export function formatShortDateYear(iso: string | Date, lang: DateLanguage = 'es'): string {
  const date = readDate(iso)
  return date.toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "13 sept" / "13 Sept" -- the compact form a date block or a row uses. */
export function formatShortDate(iso: string | Date, lang: DateLanguage = 'es'): string {
  const date = readDate(iso)
  return date.toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short' })
}

// One formatter, built once: toLocaleTimeString with options builds a new
// Intl.DateTimeFormat on every call, and the calendar formats every block's
// times whenever its appointments change.
const TIME_FORMAT = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false })
const TIME_FORMAT_12 = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })

/**
 * "10:06", 24-hour, because Spain writes it that way; "10:06 AM" for a
 * clinic in the United States (accounts.region). "" for no time.
 */
export function formatTime(iso: string | Date | null | undefined, region: AccountRegion = screenRegion()): string {
  if (!iso) return ''
  const date = typeof iso === 'string' ? new Date(iso) : iso
  // format() throws on an invalid date where toLocaleTimeString said
  // "Invalid Date" -- and a half-typed time in the booking form is one.
  if (Number.isNaN(date.getTime())) return 'Invalid Date'
  return (uses12HourClock(region) ? TIME_FORMAT_12 : TIME_FORMAT).format(date)
}

/** "23 dic 2026, 15:30" / "23 Dec 2026, 15:30" -- a moment, on the region's clock. */
export function formatDateTime(iso: string | Date, lang: DateLanguage = 'es'): string {
  return `${formatShortDateYear(iso, lang)}, ${formatTime(iso)}`
}

/** "mié 23 sept" / "Wed 23 Sept" -- a day as the calendar names it in a header or a panel. */
export function formatWeekdayDate(iso: string | Date, lang: DateLanguage = 'es'): string {
  const date = readDate(iso)
  return date.toLocaleDateString(dateLocale(lang), { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
}

/** "miércoles, 23 sept" / "Wednesday 23 Sept" -- the day view's title. */
export function formatLongWeekdayDate(iso: string | Date, lang: DateLanguage = 'es'): string {
  const date = readDate(iso)
  return date.toLocaleDateString(dateLocale(lang), { weekday: 'long', day: 'numeric', month: 'short' })
}

/** The day and the month, split, for a two-line date block. */
export function dateBlock(iso: string | Date, lang: DateLanguage = 'es'): { day: string; month: string } {
  const date = readDate(iso)
  return {
    day: date.toLocaleDateString(dateLocale(lang), { day: 'numeric' }),
    month: date.toLocaleDateString(dateLocale(lang), { month: 'short' }).replace('.', ''),
  }
}

export type BillingInterval = 'monthly' | 'annual'

export interface PlanPricing {
  monthlyPriceCents: number
  annualPriceCents: number
  extraProfessionalPriceCents: number | null
  /** What one location beyond the plan's own costs; null on a plan that does not sell them. */
  extraClinicPriceCents?: number | null
}

export interface AddonPricing {
  monthlyPriceCents: number
  annualPriceCents: number
}

export interface SubscriptionShape {
  interval: BillingInterval
  extraProfessionals: number
  /** Locations bought on top of the plan's own (Clinic only). */
  extraClinics?: number
  /** Whether the add-on is actually bought AND billed as its own line. */
  growthBilled: boolean
  /** Clinic locations billed the VeriFactu fee (0 until the clinic is live). */
  verifactuLocations?: number
  /** The AI receptionist bought on its own, as its own line (never alongside Growth). */
  receptionistBilled?: boolean
  /** The clinic's own brand in the patient app, bought as its own line. */
  brandingBilled?: boolean
  /** Blind Spot bought as an add-on (never on the Blind Spot plan, which includes it). */
  blindSpotBilled?: boolean
}

/**
 * What one month of this configuration costs, ex-IVA.
 *
 * On an annual subscription this is the discounted per-month figure -- the
 * number a plan card shows next to "/mo". It is NEVER what gets charged on an
 * annual plan; see nextChargeTotal.
 */
export function pricePerMonth(
  plan: PlanPricing,
  subscription: SubscriptionShape,
  addon: AddonPricing | null,
  verifactuFee: AddonPricing | null = null,
  receptionist: AddonPricing | null = null,
  branding: AddonPricing | null = null,
  blindSpot: AddonPricing | null = null,
): number {
  const annual = subscription.interval === 'annual'
  const base = annual ? plan.annualPriceCents : plan.monthlyPriceCents
  const seats = subscription.extraProfessionals * (plan.extraProfessionalPriceCents ?? 0)
  const locations = (subscription.extraClinics ?? 0) * (plan.extraClinicPriceCents ?? 0)
  const growth = subscription.growthBilled && addon ? (annual ? addon.annualPriceCents : addon.monthlyPriceCents) : 0
  const verifactu = verifactuFee ? (subscription.verifactuLocations ?? 0) * (annual ? verifactuFee.annualPriceCents : verifactuFee.monthlyPriceCents) : 0
  const receptionistLine = subscription.receptionistBilled && receptionist ? (annual ? receptionist.annualPriceCents : receptionist.monthlyPriceCents) : 0
  const brandingLine = subscription.brandingBilled && branding ? (annual ? branding.annualPriceCents : branding.monthlyPriceCents) : 0
  const blindSpotLine = subscription.blindSpotBilled && blindSpot ? (annual ? blindSpot.annualPriceCents : blindSpot.monthlyPriceCents) : 0
  return base + seats + locations + growth + verifactu + receptionistLine + brandingLine + blindSpotLine
}

/**
 * What the next invoice will be for, ex-IVA -- twelve times the per-month
 * figure on an annual plan, and equal to it on a monthly one.
 *
 * This is a LOCAL ESTIMATE. Prefer the amount Stripe reports on the upcoming
 * invoice whenever it is available (billing-info returns it): Stripe knows
 * about prorations, credits, coupons and the exact tax rate, and this
 * function knows about none of them. Use this only as the fallback for an
 * account whose Stripe customer cannot be read.
 */
export function nextChargeTotal(
  plan: PlanPricing,
  subscription: SubscriptionShape,
  addon: AddonPricing | null,
  verifactuFee: AddonPricing | null = null,
  receptionist: AddonPricing | null = null,
  branding: AddonPricing | null = null,
  blindSpot: AddonPricing | null = null,
): number {
  const perMonth = pricePerMonth(plan, subscription, addon, verifactuFee, receptionist, branding, blindSpot)
  return subscription.interval === 'annual' ? perMonth * MONTHS_PER_YEAR : perMonth
}

/**
 * How much cheaper a month is on annual billing, as a whole percentage --
 * "save 10%". Rounded rather than floored so 39 -> 35 reads as the 10% it
 * nearly is, not 11% or 9%.
 */
export function annualSavingPercent(pricing: AddonPricing): number {
  if (pricing.monthlyPriceCents <= 0) return 0
  return Math.round(((pricing.monthlyPriceCents - pricing.annualPriceCents) / pricing.monthlyPriceCents) * 100)
}

/**
 * Stripe refuses a Checkout Session whose `subscription_data.trial_end` is
 * less than 48 hours away. Half a day of headroom on top, so a trial that is
 * just over the line when the owner opens /subscription is not under it by
 * the time they press the button.
 */
export const CHECKOUT_MIN_TRIAL_SECONDS = 60 * 60 * 60

/**
 * When the Stripe subscription started from Checkout should first charge, as
 * the Unix timestamp Checkout's `trial_end` takes -- or null to charge now.
 *
 * The trial the clinic is already on carries over. The subscription page
 * tells a trialing owner to "add a card before then and nothing is
 * interrupted" and that the first payment "lands on" the trial's end date;
 * without this, Checkout billed the moment the card went in, and a clinic
 * adding one on day 3 of 30 paid that day and forfeited the other 27.
 *
 * Null (charge now) when there is no trial left to keep: the row is locked or
 * cancelled, the date has passed, or it is inside Stripe's 48-hour floor --
 * the last day or two of a trial is the one case where adding a card still
 * starts billing immediately. Never for a comped account, which carries
 * status 'trialing' with no real trial behind it.
 */
export function checkoutTrialEnd(
  row: { status: string; trial_ends_at: string | null; comped: boolean } | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!row || row.comped || row.status !== 'trialing' || !row.trial_ends_at) return null
  const endsAt = Math.floor(new Date(row.trial_ends_at).getTime() / 1000)
  if (!Number.isFinite(endsAt)) return null
  const nowSeconds = Math.floor(now.getTime() / 1000)
  return endsAt - nowSeconds >= CHECKOUT_MIN_TRIAL_SECONDS ? endsAt : null
}

/**
 * Stripe subscription statuses whose items can still be changed in place.
 *
 * The others are ended or never started. `canceled` and `incomplete_expired`
 * are final: Stripe refuses any update to them, so an owner whose
 * subscription had ended got a 500 from every attempt to pay again, for as
 * long as the dead id sat on the row. `incomplete` is a first payment still
 * waiting on the customer (3-D Secure left unfinished, usually), whose items
 * Stripe will not change either. For all three, the way to pay is a new
 * Checkout Session -- which is what the customer would have to do anyway.
 */
const CHANGEABLE_STRIPE_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused'])

export function canChangeInPlace(stripeStatus: string): boolean {
  return CHANGEABLE_STRIPE_STATUSES.has(stripeStatus)
}

/**
 * Whether a customer.subscription.* event describes a subscription the
 * account has already moved on from, and must be ignored.
 *
 * Once an account can subscribe again after cancelling, it has more than one
 * Stripe subscription over its life, and Stripe delivers their events in no
 * promised order. The row mirrors one of them -- the id it holds. An event
 * about a DIFFERENT subscription that is itself over (deleted, cancelled,
 * expired before its first payment, or not yet paid for) must not write:
 * otherwise a late `deleted` for last year's subscription lands after this
 * month's `created` and locks an account that is paying.
 *
 * An event for a different subscription that IS live is the account moving
 * on to it, and is applied. With no id on the row yet, everything applies --
 * that is how the first subscription gets recorded at all.
 */
export function isSupersededSubscriptionEvent(opts: {
  rowSubscriptionId: string | null | undefined
  eventSubscriptionId: string
  eventStatus: string
  deleted: boolean
}): boolean {
  if (!opts.rowSubscriptionId || opts.rowSubscriptionId === opts.eventSubscriptionId) return false
  return opts.deleted || !canChangeInPlace(opts.eventStatus)
}

/** The six states a subscription can be in, as the UI names them. */
export type SubscriptionState = 'trialing' | 'active' | 'past_due' | 'locked' | 'canceled' | 'comped'

/**
 * Status plus the comped flag collapsed into the one value every pill, banner
 * and guard reads. Comped wins over the row's own status: a complimentary
 * account carries status 'trialing' forever and must never be told its trial
 * is ending.
 */
export function subscriptionState(status: string, comped: boolean): SubscriptionState {
  if (comped) return 'comped'
  if (status === 'trialing' || status === 'active' || status === 'past_due' || status === 'locked' || status === 'canceled') {
    return status
  }
  // An unrecognised status is not silently treated as healthy.
  return 'locked'
}

// ------------------------------------------------------------ trial's end
//
// A trial with no card on file does not stop on the day it ends. It runs on
// for a grace week -- everything working, the app saying every day that it
// has ended -- and then trial-expiry-cron sets 'locked', which is READ-ONLY,
// not locked out: every screen still opens, exports still work, and changing
// anything asks for a card (20261120184541_trial_grace_then_read_only.sql).

/** Days a trial with no card keeps working after it ends. */
export const TRIAL_GRACE_DAYS = 7

const DAY_MS = 86_400_000

/** When an ended trial turns read-only: trial_ends_at plus the grace week. */
export function trialGraceEndsAt(trialEndsAt: string | Date): Date {
  const ends = typeof trialEndsAt === 'string' ? new Date(trialEndsAt) : trialEndsAt
  return new Date(ends.getTime() + TRIAL_GRACE_DAYS * DAY_MS)
}

/**
 * Where a subscription row stands against the end of its trial, for the rows
 * that still have one to end: 'trial' (days left), 'grace' (ended, still
 * working), or null for everything else -- a comped account, a card already
 * on file (Stripe decides what happens then), or a row that is not trialing.
 */
export function trialPhase(
  row: { status: string | null; trial_ends_at: string | null; comped: boolean; has_stripe_subscription: boolean } | null | undefined,
  now: Date = new Date(),
): 'trial' | 'grace' | null {
  if (!row || row.comped || row.has_stripe_subscription || row.status !== 'trialing' || !row.trial_ends_at) return null
  return new Date(row.trial_ends_at).getTime() > now.getTime() ? 'trial' : 'grace'
}

function addMonthsClamped(date: Date, months: number): Date {
  const out = new Date(date.getTime())
  const day = out.getUTCDate()
  out.setUTCDate(1)
  out.setUTCMonth(out.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate()
  out.setUTCDate(Math.min(day, lastDay))
  return out
}

/**
 * Paying for the grace week, not getting it free.
 *
 * A card added during the grace week must not start the paid period on the
 * day it was added: the clinic has been using the app since the trial ended,
 * and starting from today would hand it those days for nothing and move its
 * billing date every time someone waits. The period starts when the trial
 * ended instead.
 *
 * Checkout cannot start a subscription in the past (backdate_start_date is a
 * Subscriptions API parameter; in Checkout it is preview-only), so the same
 * result is built from two parts Checkout does take: the billing cycle is
 * anchored one period after the trial ended -- which Stripe prorates, charging
 * from now to that anchor -- and the days already used since the trial ended
 * go on the first invoice as a one-off line (graceCatchUpCents). Together
 * they are one full period from the end of the trial, and every renewal after
 * lands on that date.
 *
 * Null when there is nothing to make up: still inside the trial (Checkout
 * carries it over instead, checkoutTrialEnd), comped, a card already there,
 * past the grace week -- an account that turned read-only could not work in
 * the meantime, so it pays from the day it comes back -- or an anchor too
 * close for Stripe to accept.
 */
export function graceBackdate(
  row: { status: string; trial_ends_at: string | null; comped: boolean; stripe_subscription_id?: string | null } | null | undefined,
  interval: BillingInterval,
  now: Date = new Date(),
): { periodStart: number; anchor: number } | null {
  if (!row || row.comped || row.stripe_subscription_id || row.status !== 'trialing' || !row.trial_ends_at) return null
  const ended = new Date(row.trial_ends_at)
  if (!Number.isFinite(ended.getTime()) || ended.getTime() > now.getTime()) return null
  if (now.getTime() - ended.getTime() > (TRIAL_GRACE_DAYS + 1) * DAY_MS) return null
  const anchor = addMonthsClamped(ended, interval === 'annual' ? MONTHS_PER_YEAR : 1)
  // Stripe wants the anchor in the future; a day of headroom so a page left
  // open does not cross it.
  if (anchor.getTime() - now.getTime() < DAY_MS) return null
  return { periodStart: Math.floor(ended.getTime() / 1000), anchor: Math.floor(anchor.getTime() / 1000) }
}

/**
 * The one-off charge for the days used since the trial ended: the period's
 * price, in the proportion of the period that has already gone. Stripe's own
 * proration charges the rest, from now to the anchor, by the same
 * seconds-over-period rule.
 */
export function graceCatchUpCents(periodCents: number, backdate: { periodStart: number; anchor: number }, now: Date = new Date()): number {
  const span = backdate.anchor - backdate.periodStart
  if (span <= 0 || periodCents <= 0) return 0
  const used = Math.max(0, Math.floor(now.getTime() / 1000) - backdate.periodStart)
  return Math.round((periodCents * used) / span)
}

/** Whole days until a date, rounded up, never below zero: "3 days left" on the morning of the third. */
export function daysUntil(when: string | Date, now: Date = new Date()): number {
  const at = typeof when === 'string' ? new Date(when) : when
  return Math.max(0, Math.ceil((at.getTime() - now.getTime()) / DAY_MS))
}

/**
 * Why a write was refused for unpaid billing: the database's `detail`
 * (refuse_writes_while_read_only) and the server's `data.reason`
 * (requireActiveAccount), so the app can tell it from every other refusal.
 */
export const ACCOUNT_READ_ONLY = 'account_read_only'

/** What a call site that prints the error shows. Spanish, as the database says it. */
export const READ_ONLY_MESSAGE_ES = 'Tu cuenta está en modo solo lectura. Añade un método de pago en Suscripción para seguir trabajando.'

/** Whether an account only reads: 'locked' (an ended trial, past its grace week) or 'canceled'. Never comped. */
export function isReadOnlyAccount(status: string | null | undefined, comped: boolean): boolean {
  return !comped && (status === 'locked' || status === 'canceled')
}

// Non-GET routes a read-only account may still call: ones that only read or
// export -- having its data is exactly what read-only promises -- and the
// ones for talking to us and to colleagues.
const READ_ONLY_ALLOWED_PATHS = [
  /^\/api\/patients\/[^/]+\/gdpr-export(\?|$)/,
  /^\/api\/patient-invoices\/pdf-link(\?|$)/,
  /^\/api\/automations\/segment-preview(\?|$)/,
  /^\/api\/support\//,
  /^\/api\/help\//,
  /^\/api\/team-messages\//,
]

/** Whether requireActiveAccount lets a read-only account through to this request. */
export function readOnlyAllowsRequest(method: string, path: string): boolean {
  const m = method.toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true
  return READ_ONLY_ALLOWED_PATHS.some((re) => re.test(path))
}

// ------------------------------------------------- data leaving QuiroFlow
//
// A free trial cannot take its data out: no exports, no public API, no AI
// assistant connection. The trial is for trying QuiroFlow, and without this
// rule it doubles as a free migration bridge -- import from a system that
// will not let a clinic go (our importers do exactly that), then export or
// pull it all through the API into a third one, without ever paying.

/**
 * Why an export, an API call or an assistant was refused: the server's
 * `data.reason` and the public API's error `code`, so the app can tell it
 * from every other refusal.
 */
export const TRIAL_NO_DATA_EXPORT = 'trial_no_data_export'

/**
 * Whether this account may not take its data out of QuiroFlow.
 *
 * True for a free trial (still 'trialing', card or not: nothing has been paid
 * yet) and for a trial that ended without ever paying and turned read-only
 * ('locked' or 'canceled' with no Stripe subscription ever made). Without the
 * second, the bridge is only delayed: wait out the trial and the grace week,
 * then export from the read-only account.
 *
 * Never a comped account, and never one that has paid: 'locked' from a failed
 * renewal and 'canceled' after paying keep their exports, which is what
 * read-only promises a clinic that was a customer.
 *
 * No row at all fails open, as requireActiveAccount does.
 */
export function dataExportBlocked(
  row: { status?: string | null; comped?: boolean | null; has_stripe_subscription?: boolean | null } | null | undefined,
): boolean {
  if (!row || row.comped) return false
  if (row.status === 'trialing') return true
  return (row.status === 'locked' || row.status === 'canceled') && !row.has_stripe_subscription
}

/**
 * Whether the plan's practitioner and location caps are lifted: a comped
 * account, or a free trial nobody has put a card on yet. The same rule as
 * practitioner_seat_allowance() and clinic_location_allowance() in the
 * database (20260924100032), so the page never prints a limit the database
 * does not enforce, or the reverse.
 *
 * Also an account on grandfathered terms while it is on the plan they were
 * granted for (subscriptions.limits_waived_on_plan, 20261125062215).
 */
export function planLimitsWaived(
  row: { status: string; comped: boolean; stripe_subscription_id: string | null; plan_id?: string | null; limits_waived_on_plan?: string | null } | null | undefined,
): boolean {
  if (!row) return false
  return row.comped || limitsGrandfathered(row) || (row.status === 'trialing' && !row.stripe_subscription_id)
}

/** On the plan its grandfathered terms were granted for, so that plan's practitioner and location limits do not apply. */
export function limitsGrandfathered(row: { plan_id?: string | null; limits_waived_on_plan?: string | null } | null | undefined): boolean {
  return !!row?.limits_waived_on_plan && row.limits_waived_on_plan === row.plan_id
}

/**
 * Seat ceiling for a plan, or null for "no limit".
 *
 * Comped accounts and open trials genuinely have no ceiling --
 * practitioner_seat_allowance() returns null for them -- so printing "3 of 1
 * seats in use" claimed a limit that does not exist. `waived` is
 * planLimitsWaived().
 */
export function seatAllowance(
  includedProfessionals: number | null | undefined,
  extraProfessionals: number,
  waived: boolean,
): number | null {
  if (waived) return null
  if (includedProfessionals === null || includedProfessionals === undefined) return null
  return includedProfessionals + extraProfessionals
}

/**
 * Location ceiling for a plan, or null for "no limit": the plan's own plus
 * any bought on top. The same rule as clinic_location_allowance() in the
 * database -- bought locations count only on a plan that sells them, so a
 * row that has just left Clinic is not credited with the ones it had there.
 */
export function clinicAllowance(
  plan: { included_clinics: number | null; extra_clinic_price_cents: number | null } | null | undefined,
  extraClinics: number,
  waived: boolean,
): number | null {
  if (waived || !plan) return null
  if (plan.included_clinics === null) return null
  return plan.included_clinics + (plan.extra_clinic_price_cents === null ? 0 : extraClinics)
}

/** "19,8 GB" -- two decimals below 10 GB, one above, so small numbers stay legible. */
export function formatGb(gb: number): string {
  return `${gb.toLocaleString(LOCALE, { minimumFractionDigits: gb < 10 ? 2 : 1, maximumFractionDigits: gb < 10 ? 2 : 1 })} GB`
}

/** 0-100, clamped. Storage is headroom, so going over does not change the tone. */
export function meterPercent(used: number, allowance: number | null): number | null {
  if (!allowance) return null
  return Math.min(100, Math.max(0, Math.round((used / allowance) * 100)))
}

/**
 * "visa ·· 4242", "SEPA ·· 1234", or just "Link": how the method QuiroFlow
 * charges reads on /subscription. Link has no card number to show.
 */
export function billingMethodLabel(method: { brand: string; last4: string | null }): string {
  return method.last4 ? `${method.brand} ·· ${method.last4}` : method.brand
}
