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
}
