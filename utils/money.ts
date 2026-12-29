// The clinic's money: which currency it is in, and how it is written.
//
// An account works in Europe or in the United States (accounts.region, chosen
// in the sign-up), and every amount a clinic charges, shows or sends is in
// that region's currency: euros or US dollars. QuiroFlow's own prices (the
// subscription, the add-ons) are not the clinic's money and stay in euros;
// they go through formatEur in utils/billing.ts, which never changes currency.
//
// On a screen, formatMoney finds the account's currency by itself, through the
// resolver plugins/money-currency.ts installs. Server code has no such thing
// -- one process answers for every account at once -- so on the server
// formatMoney is always told the currency (server/utils/accountMoney.ts), and
// without it falls back to euros.

/** The largest amount the database holds (an integer of cents, some 21 million). */
export const MAX_AMOUNT_CENTS = 2_147_483_647

export type AccountRegion = 'eu' | 'us'
export type MoneyCurrency = 'EUR' | 'USD'

export function currencyForRegion(region: string | null | undefined): MoneyCurrency {
  return region === 'us' ? 'USD' : 'EUR'
}

/** The region an account is in, from what is stored; anything else is Europe. */
export function accountRegion(value: string | null | undefined): AccountRegion {
  return value === 'us' ? 'us' : 'eu'
}

// How each currency is written where it is used: "1274,00 €" in Spain (four
// digits are not grouped in Spanish, on purpose) and "$1,274.00" in the US.
const MONEY_LOCALE: Record<MoneyCurrency, string> = { EUR: 'es-ES', USD: 'en-US' }

let resolveCurrency: () => MoneyCurrency = () => 'EUR'

/** Installed once by plugins/money-currency.ts. */
export function setMoneyCurrencyResolver(fn: () => MoneyCurrency) {
  resolveCurrency = fn
}

/** The currency of the account on screen; euros where none is known. */
export function moneyCurrency(): MoneyCurrency {
  try {
    return resolveCurrency()
  } catch {
    return 'EUR'
  }
}

/** "€" or "$", for a price field's suffix or prefix. */
export function currencySymbol(currency: MoneyCurrency = moneyCurrency()): string {
  return currency === 'USD' ? '$' : '€'
}

/** Whether the sign goes before the number ("$45") or after it ("45 €"). */
export function currencySymbolFirst(currency: MoneyCurrency = moneyCurrency()): boolean {
  return currency === 'USD'
}

/** Stripe's lower-case code for the currency: 'eur' or 'usd'. */
export function stripeCurrency(currency: MoneyCurrency): 'eur' | 'usd' {
  return currency === 'USD' ? 'usd' : 'eur'
}

export interface MoneyFormatOptions {
  /** Rounded to the unit, no decimals: for a tile total or a chart axis. */
  whole?: boolean
  /** Decimals dropped when they are zero, kept otherwise: "45 €", "45,50 €". */
  trimZeroCents?: boolean
  /** Which currency; the account's own when left out. */
  currency?: MoneyCurrency
}

// Note for anyone writing a test against this: Intl puts a NON-BREAKING
// space before the euro sign, which is correct Spanish typography and stops
// "€" being orphaned on its own line in a narrow table cell. Cypress's
// cy.contains() normalises that to a plain space before matching, while
// .should('contain', …) compares the raw text and does not -- so the two
// assertion styles need different strings for the same amount.
export function formatMoney(cents: number, opts: MoneyFormatOptions = {}): string {
  const currency = opts.currency ?? moneyCurrency()
  const locale = MONEY_LOCALE[currency]
  if (opts.whole || (opts.trimZeroCents && cents % 100 === 0)) {
    return Math.round(cents / 100).toLocaleString(locale, { style: 'currency', currency, maximumFractionDigits: 0, minimumFractionDigits: 0 })
  }
  return (cents / 100).toLocaleString(locale, { style: 'currency', currency })
}

/**
 * For the few call sites that already hold units rather than cents -- a
 * per-visit average, an imported balance. Rounds to the cent.
 */
export function formatMoneyFromAmount(amount: number, opts: MoneyFormatOptions = {}): string {
  return formatMoney(Math.round(amount * 100), opts)
}

/**
 * An amount with no currency sign, as a price field shows it: "60,00" in
 * euros, "60.00" in dollars. No thousands separator, so it parses back.
 */
export function formatMoneyPlain(cents: number, currency: MoneyCurrency = moneyCurrency()): string {
  return (cents / 100).toLocaleString(MONEY_LOCALE[currency], { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })
}

/**
 * A label written with the euro sign -- t('Amount (€)', 'Importe (€)') -- in
 * the currency on screen: "Amount ($)" for a US clinic. Lets the strings keep
 * one wording, and their Portuguese and German entries, for both currencies.
 */
export function withCurrencySymbol(text: string, currency: MoneyCurrency = moneyCurrency()): string {
  return currency === 'EUR' ? text : text.replace(/€/g, currencySymbol(currency))
}
