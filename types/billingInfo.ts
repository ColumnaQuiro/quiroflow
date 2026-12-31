/** What /api/billing/billing-info answers, as the subscription page reads it. */
export interface BillingInfo {
  hasCustomer: boolean
  /** False for a clinic in the Canaries, whose invoices carry no IVA. */
  paysIva?: boolean
  name?: string | null
  email?: string | null
  country?: string | null
  taxId?: string | null
  address?: { line1: string | null; line2: string | null; postalCode: string | null; city: string | null } | null
  card?: { brand: string; last4: string | null; expMonth: number | null; expYear: number | null } | null
  nextPaymentDate?: string | null
  upcoming?: { totalCents: number; subtotalCents: number; taxCents: number; currency: string } | null
  pastDue?: {
    amountCents: number
    attemptedAt: string | null
    nextAttemptAt: string | null
    declineReason: string | null
    invoiceUrl: string | null
    cancelAt: string | null
  } | null
  /** Null for a clinic without an SMS number: all of those in Europe. */
  sms?: BillingInfoSms | null
}

/** What the clinic's SMS number adds to its bill (utils/smsBilling.ts). */
export interface BillingInfoSms {
  phoneNumber: string
  /** Texts sent this calendar month, as the network counts them. */
  sent: number
  /** That month, as its first day. */
  month: string
  /** The day they are charged; null while nothing is being charged. */
  billedOn: string | null
  /**
   * What the plan's next invoice carries for texts, or null when it carries
   * none. `inStripe`: already on Stripe's own preview, so not to be added.
   */
  nextInvoice: { month: string; sent: number; sentCents: number; feeCents: number; inStripe: boolean } | null
}
