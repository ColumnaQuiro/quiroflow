import { addMonthsToDate } from './clinicClock'

// What a clinic with its own SMS number pays for it, on top of its plan:
// $12 a month for the number, and 3 cents for each text it sends
// (canvas VifiR37gfdTYHw4LD6p3G1, 31 Dec 2026).
//
// The fee is for the month ahead and the texts are for the month that ended,
// both put on the plan's invoice on the 1st (server/utils/smsCharges.ts). A
// long text counts as the two or more the network charges for it
// (sms_monthly_usage's sent_segments); the ones a clinic receives are free.
//
// In dollars, not converted from euros: only clinics in the United States
// have a number. One place for the figures, so the screen cannot show one
// price while the invoice charges another.
export const SMS_MONTHLY_FEE_CENTS = 1200
export const SMS_PRICE_CENTS = 3

export function smsSentCents(sent: number): number {
  return Math.max(0, sent) * SMS_PRICE_CENTS
}

/** Midnight UTC of the day after the 1st: the monthly charge runs all through the 1st, UTC. */
const chargedBy = (monthAfter: string) => Date.parse(`${monthAfter.slice(0, 8)}02T00:00:00Z`)

/**
 * The day the texts of `month` (YYYY-MM-01) are charged. A monthly plan that
 * will renew: its first renewal once the month is over. Any other: the 1st,
 * on an invoice of their own.
 */
export function smsBilledOn(month: string, nextPayment: string | null, onPlanInvoice: boolean): string {
  const after = addMonthsToDate(month, 1)
  if (!onPlanInvoice || !nextPayment) return after
  let date = nextPayment
  // Two renewals at most separate "now" from the month after this one.
  for (let i = 0; i < 3 && Date.parse(date) < chargedBy(after); i++) {
    date = `${addMonthsToDate(date.slice(0, 10), 1)}${date.slice(10)}`
  }
  return date
}

/** Whether the plan's very next invoice is the one that carries the texts of `month`. */
export function smsOnNextInvoice(month: string, nextPayment: string | null, onPlanInvoice: boolean): boolean {
  return onPlanInvoice && !!nextPayment && smsBilledOn(month, nextPayment, true) === nextPayment
}
