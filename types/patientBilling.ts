// The rows the patient's Billing tab reads (patient_ledger), shared by the web
// tab and the app through composables/usePatientBilling.ts.
import type { usePatientBilling } from '../composables/usePatientBilling'

/** Everything usePatientBilling returns, for a component handed it by its parent. */
export type PatientBilling = ReturnType<typeof usePatientBilling>

export interface InvoiceRow {
  id: string
  invoice_number: string
  status: string
  total_cents: number
  created_at: string
  is_refund: boolean
  refunds_invoice_id: string | null
  refunds_payment_id: string | null
  /** The visit it is for: how the ledger pairs a bono visit's receipt with its session. */
  appointment_id?: string | null
}
export interface PackagePurchaseRow {
  id: string
  package_name: string
  sessions_total: number
  sessions_used: number
  price_cents: number
  purchased_at: string
  invoice_id: string | null
  // What PracticeHub said was still outstanding on this bono when it was
  // imported (0174). Null on a bono created here, where the invoice is the
  // record of what is owed.
  owed_cents: number | null
  // Set when the bono was imported (PracticeHub's id); null on one sold here.
  // utils/bonoOwed needs it: only an imported bono's owed_cents is already
  // net of the payments imported with it.
  external_reference?: string | null
  // Sold in plazos under one of its template's split options: how many, and
  // what each costs -- installment_cents when they are all the same,
  // installment_amounts when they differ. price_cents is their sum. Null:
  // paid at once.
  installments?: number | null
  installment_cents?: number | null
  installment_amounts?: number[] | null
  // PracticeHub has deactivated this bono. It keeps whatever was on its
  // counter, and it is still listed here -- the visits it paid for are real
  // history -- but it is not money the patient can draw on and no session
  // comes off it. See the is_closed migration.
  is_closed?: boolean
  // Bonos that expire (20261214161824): the first day it can no longer be
  // used, and the rule it was sold with. Past its date the database closes it
  // (is_closed), and the card says "Caducado" rather than "Cerrado".
  expires_at?: string | null
  expires_after_count?: number | null
  expires_after_unit?: string | null
  expires_from?: string | null
  // Invoiced in full when it was sold, so a session from it costs nothing
  // more (utils/visitCharging.bonoVisitChargeCents).
  charged_at_purchase?: boolean
  // Set only for a bono shared TO this patient (they're a beneficiary, not
  // the owner) -- see fetchLedger(). Owner-only actions (Share, Delete,
  // collecting payment against the owner's own invoice) are hidden for
  // these; only using a session is something a beneficiary can do too.
  shared?: boolean
  ownerName?: string
  /** The catalogue bono it was sold as. */
  package_id?: string | null
  /** «Regalar bono»: when, by whom and why. */
  gifted_at?: string | null
  gifted_by_name?: string | null
  gift_reason?: string | null
}
export interface PatientMembershipRow {
  id: string
  membership_name: string
  price_cents: number
  status: string
  started_at: string
  // The period this member signed up on, copied from the plan when the
  // membership was created -- so editing the plan later does not re-state
  // what existing members pay. The plan's own period is the fallback for a
  // row from before that copy existed.
  billing_interval: string | null
  billing_interval_count: number | null
  memberships: { billing_interval: string; billing_interval_count: number } | null
}
export interface MembershipPaymentRow {
  id: string
  patient_membership_id: string
  period_start: string
  amount_cents: number
  status: string
}
export interface StripeCustomerRow { stripe_customer_id: string; default_payment_method_id: string | null }
export interface PaymentScheduleRow {
  id: string
  package_purchase_id: string | null
  patient_membership_id: string | null
  interval: string
  interval_count: number
  installments_total: number | null
  installments_paid: number
  status: string
}
export interface StripeEventRow { id: string; payment_schedule_id: string; period_start: string; amount_cents: number; status: string }
export interface LedgerPaymentRow { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; package_purchase_id: string | null; external_reference: string | null; purpose: string | null; created_by: string | null; stripe_payment_intent_id: string | null; processor?: boolean; team_members: { full_name: string | null } | null }
// A payment linked to one of this patient's own bonos but taken
// on ANOTHER patient's record -- see fetchLedger(). Not part of this
// patient's ledger, only of what the bono has been paid.
export interface OtherBonoPaymentRow { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; package_purchase_id: string | null; external_reference: string | null; purpose: string | null; patient_id: string; patients: { first_name: string; last_name: string | null } | null }
export interface LedgerCreditRow { id: string; amount_cents: number; reason: string | null; method: string | null; invoice_id: string | null; payment_id: string | null; created_at: string }
