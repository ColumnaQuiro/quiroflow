// What is still owed on a bono, in one place.
//
// This was written three times -- the patient's Billing tab, the Debtors
// report, and the dashboard's Debtors widget -- and the three did not agree.
// Billing read owed_cents; the other two read the bono's sale invoice and
// nothing else, so with 518 of 522 bonos carrying no invoice, Debtors was
// reporting almost nothing while 21,930 EUR sat outstanding on migrated
// bonos.
//
// There are two ways a bono records what it costs, and the rule differs:
//
//  - MIGRATED from PracticeHub or Quirocitas (external_reference set).
//    owed_cents is the old system's own outstanding figure, already net of
//    everything paid over there -- including payments that came across into
//    this ledger. So only money taken on THIS side comes off it; subtracting
//    an imported payment as well would clear a debt that is real. Until
//    21 Dec 2026 only PracticeHub's payments were recognised as imported, so
//    every Quirocitas bono had its first plazo taken off a second time: one
//    clinic's open bonos read 7,831 EUR owed where Quirocitas said 24,152.
//
//  - SOLD here. owed_cents is the full price and every payment against the
//    bono comes off it -- one imported from PracticeHub too: nothing was
//    netted from this bono's figure, so a PracticeHub payment linked to it
//    (a patient's money on account, carried over to the bono that replaced an
//    imported one) pays it like any other. Until 16 Dec 2026 imported
//    payments were left out on every bono, and linking one did nothing.
//    There is no sale invoice: raising one would charge the patient a second
//    time, because each visit drawn from the bono is charged as it happens.
//
// A bono with neither owed_cents nor a valid invoice owes nothing. That is
// deliberate: "we have no record of a charge" and "they have not paid" are
// different things, and treating the first as the second once put 210,147 EUR
// of invented debt on 427 migrated bonos.
//
// Money taken ON ACCOUNT never counts towards a bono, even when it is linked
// to one. Adding credit writes a payment AND an account_credits row for the
// same euros -- the payment records that the money arrived, the credit row is
// what the patient can still direct somewhere -- so letting it pay down a
// bono as well spends it twice: one patient's 115 EUR read as 115 of loose
// credit and 115 off their bono at the same time, and "available" came out
// 292 where they had 177. It buys bono sessions when somebody actually spends it,
// through Collect with method 'credit', which draws the credit row down and
// writes a payment with purpose 'bono'.
//
// A bono sold in plazos (utils/bonoInstallments) owes all of this, but only
// the plazos already due are a DEBT. bonoOwedCents stays the first figure --
// what the patient can draw on is net of it -- and bonoDueNowCents is the
// second, which is what Debtors and its widget list.
import { bonoDueCents, type BonoInstallmentPlan } from './bonoInstallments'

export interface BonoOwedPayment {
  amount_cents: number
  invoice_id: string | null
  package_purchase_id: string | null
  external_reference: string | null
  purpose: string | null
}

export interface BonoOwedInput {
  purchaseId: string
  invoiceId: string | null
  priceCents: number
  owedCents: number | null
  /**
   * The bono's own external_reference: set when it was imported from
   * PracticeHub. Only then are imported payments already in owedCents.
   */
  bonoExternalReference: string | null
  /** The bono's own sale invoice, where one exists. Void counts as none. */
  invoice: { status: string; total_cents: number } | null
  /**
   * Every payment that could touch the bono; this picks out the relevant ones.
   * The patient's own ledger is NOT enough on its own for a shared bono: see
   * BONO_PAYMENTS_EMBED.
   */
  payments: BonoOwedPayment[]
}

// A bono's payments read through the bono itself, for embedding in a
// package_purchases select.
//
// A shared bono is paid by whoever is at the desk, and each payment is taken
// on THEIR record and linked to the bono. Reading one patient's payments and
// filtering by package_purchase_id therefore misses every one taken on the
// other's: a couple's 1,200 EUR family bono, paid 60 + 60 + 600, read "660
// paid" on the owner's card, because the beneficiary's 60 sat on the
// beneficiary's record. The Debtors report never had this problem -- it reads
// every linked payment in the account -- so the two disagreed about the same
// bono. Anything that works out what a bono is owed from one patient's
// screen needs this embed as well as that patient's ledger.
export const BONO_PAYMENTS_EMBED =
  'payments!payments_package_purchase_id_fkey(id, invoice_id, amount_cents, method, paid_at, package_purchase_id, external_reference, purpose, patient_id, patients!payments_patient_id_fkey(first_name, last_name))' as const

/**
 * The references a payment brought in by an importer carries, for the
 * importers whose bonos come with the old system's own owed figure:
 * PracticeHub (`phpay-`) and Quirocitas (`QC-pay-`). An importer that writes
 * owed_cents net of payments it also imports belongs here, or every bono it
 * brings in reads its imported payments off twice. The home widget restates
 * this in SQL (get_home_widget, bonos_owed_cents).
 */
// A pattern rather than a two-string list, which the i18n extractor would
// read as a t(en, es) pair.
const IMPORTED_PAYMENT_REFERENCE = /^(?:phpay-|QC-pay-)/

/** A payment that came across from another system rather than one taken here. */
export function wasImportedPayment(payment: { external_reference: string | null }): boolean {
  return IMPORTED_PAYMENT_REFERENCE.test(payment.external_reference ?? '')
}

export function bonoOwedCents(input: BonoOwedInput): number {
  const invoiceIsValid = !!input.invoice && input.invoice.status !== 'void'

  const importedBono = !!input.bonoExternalReference
  let paidCents = 0
  let paidHereCents = 0
  let hasAnyLinkedPayment = false
  for (const p of input.payments) {
    if (p.purpose === 'on_account') continue
    const countsViaInvoice = invoiceIsValid && input.invoiceId !== null && p.invoice_id === input.invoiceId
    const countsViaBono = p.package_purchase_id === input.purchaseId
    if (!countsViaInvoice && !countsViaBono) continue
    paidCents += p.amount_cents
    hasAnyLinkedPayment = true
    if (!importedBono || !wasImportedPayment(p)) paidHereCents += p.amount_cents
  }

  if (input.owedCents !== null && input.owedCents !== undefined) {
    return Math.max(0, input.owedCents - paidHereCents)
  }
  if (!invoiceIsValid && !hasAnyLinkedPayment) return 0
  // Measured against what was actually invoiced, never the bono's price: a
  // migrated bono's invoice covered only the part still owed at migration, so
  // the price overstated the debt by 18,647 EUR across 84 bonos.
  const chargedCents = invoiceIsValid && input.invoice ? input.invoice.total_cents : input.priceCents
  return Math.max(0, chargedCents - paidCents)
}

/** What is owed on a bono and already due: bonoOwedCents less any plazos still to come. */
export function bonoDueNowCents(input: BonoOwedInput & { plan: BonoInstallmentPlan | null }): number {
  return bonoDueCents(bonoOwedCents(input), input.plan)
}
