// QuiroFlow's fee on a card taken in person (Tap to Pay), from the clinic's
// row in platform_payment_fees: basis points of the charge plus a fixed
// amount, rounded to the cent. Taken as a Stripe application fee
// (server/api/terminal/payment-intent.post.ts), so it can never be the whole
// charge: Stripe refuses an application fee that leaves the clinic nothing,
// and a fee that large would be a mistake in the row, not a price.

export interface InPersonFeeTerms {
  in_person_bps: number
  in_person_fixed_cents: number
}

export function inPersonPlatformFeeCents(amountCents: number, terms: InPersonFeeTerms | null | undefined): number {
  if (!terms || amountCents <= 0) return 0
  const bps = Math.max(0, terms.in_person_bps || 0)
  const fixed = Math.max(0, terms.in_person_fixed_cents || 0)
  const fee = Math.round((amountCents * bps) / 10000) + fixed
  // At most half the charge: anything more is a misconfigured row.
  return Math.min(fee, Math.floor(amountCents / 2))
}

/** "0,5 % + 0,10 €" for Settings > Payments; '' when there is no fee. */
export function inPersonFeeParts(terms: InPersonFeeTerms | null | undefined): { percent: string; fixedCents: number } | null {
  if (!terms || (terms.in_person_bps <= 0 && terms.in_person_fixed_cents <= 0)) return null
  const percent = (terms.in_person_bps / 100).toFixed(2).replace(/\.?0+$/, '')
  return { percent, fixedCents: terms.in_person_fixed_cents }
}
