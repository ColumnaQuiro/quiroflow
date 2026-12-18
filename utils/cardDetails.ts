// A saved payment card in words, as Stripe describes it
// (server/api/stripe/card-details): brand, last four, expiry.

/** "visa" → "Visa": the brand capitalised the way the issuer writes it. */
export function cardBrandName(brand: string): string {
  return brand.charAt(0).toUpperCase() + brand.slice(1)
}

/** "Visa •••• 4242". */
export function cardLabelText(card: { brand: string; last4: string }): string {
  return `${cardBrandName(card.brand)} •••• ${card.last4}`
}

/** "04/27"; null without both a month and a year. */
export function cardExpiryText(expMonth: number | null | undefined, expYear: number | null | undefined): string | null {
  if (!expMonth || !expYear) return null
  return `${String(expMonth).padStart(2, '0')}/${String(expYear).slice(-2)}`
}
