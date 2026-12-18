import { bonoRemainingValueCents } from './visitCharging'

// What a patient owes right now.
//
// Not the balance. The balance is paid minus invoiced over everything that has
// ever happened to them, and it answers a different question -- how the
// account stands -- which is why it is right for exports and recalls and wrong
// for "does this person owe us money?".
//
// The two come apart wherever the money that settled a charge does not sit on
// the same patient row as the charge. That is not an edge case here:
//
//   * A family bono. settle_imported_invoices() pools payments and invoices
//     across the sharing graph (20260915183351), so a child's visits are
//     correctly marked paid out of a parent's money -- while the child's own
//     paid-minus-invoiced still reads as debt. One child showed
//     "174,00 EUR due" for four visits drawn on a parent's bonos, and
//     their Money tab printed that figure directly above "Nothing outstanding."
//   * A bono sale raises no invoice on purpose (20260914150556), so the money
//     paid for it sits in the balance until the sessions are used.
//   * PracticeHub links no payment to an invoice at all, so 3,262 imported
//     payments are unallocated by nature.
//
// Measured on the live account: 49 patients and 6,326 EUR read as owing from
// the balance; 10 patients and 508 EUR have an invoice that is actually
// unpaid.
//
// So owing is read off the invoices, which is where the settlement -- the only
// thing that knows about families -- already wrote its answer. `paid` is
// settled however it got there; `void` was cancelled; anything else is owed,
// less whatever payments are allocated to it, because a part-paid invoice owes
// only the remainder.
//
// Refunds are left out. A refund invoice is money going the other way (0128:
// is_refund, negative total), and counting it here would either cancel real
// debt or, with the per-invoice floor below, quietly do nothing.
export interface OwingInvoice {
  id: string
  status: string
  total_cents: number
  is_refund?: boolean | null
}

export interface OwingPayment {
  invoice_id: string | null
  amount_cents: number
  method?: string | null
  /** The bono it was paid towards, if any. */
  package_purchase_id?: string | null
}

/** A bono, as much of it as tells what its sessions have spent so far. */
export interface OwingBono {
  id: string
  price_cents: number
  sessions_total: number
  sessions_used: number
  charged_at_purchase?: boolean | null
  is_closed?: boolean | null
}

/**
 * Money paid towards a bono sold here that its sessions have not spent yet.
 *
 * A bono sold here raises no invoice (20260914150556): what is paid for it
 * goes into the balance, and each session's charge takes its share back out.
 * Until a session is drawn, that money belongs to the bono -- it is not
 * money on account that can settle some other charge. Counted as such, it did:
 * a patient owing 90,00 for two visits bought a 420,00 bono, paid 180,00
 * towards it, and both visits turned "Pagado" on their record although nobody
 * had paid them -- the 180,00 had made the money term read nothing owed.
 *
 * Only money on account counts (a payment naming no receipt), and only for a
 * bono that was not invoiced when sold: a bono that was is paid through its
 * own invoice, which is in the invoices already. What its sessions have spent
 * is its price less what its remaining sessions are worth, last-session
 * remainder included (utils/visitCharging), whoever had the visits.
 *
 * And never more than those remaining sessions are worth, nor anything once
 * the bono is closed: a refund (utils/bonoRefund) takes sessions off or
 * closes it and hands money back without touching what was paid in, and
 * whatever was not handed back is credit, as committedBonoCents already
 * reads it. Counted as still held, a patient refunded 200,00 of a 228,00
 * bono with a 45,00 visit unpaid read 45,00 owed instead of 17,00.
 */
export function bonoMoneyHeldCents(payments: OwingPayment[], bonos: OwingBono[]): number {
  if (bonos.length === 0) return 0
  const paidIn = new Map<string, number>()
  for (const p of payments) {
    if (!p.package_purchase_id || p.invoice_id || p.method === 'credit') continue
    paidIn.set(p.package_purchase_id, (paidIn.get(p.package_purchase_id) ?? 0) + p.amount_cents)
  }
  let held = 0
  const seen = new Set<string>()
  for (const b of bonos) {
    if (seen.has(b.id) || b.charged_at_purchase || b.is_closed) continue
    seen.add(b.id)
    const paid = paidIn.get(b.id) ?? 0
    if (paid <= 0) continue
    const remaining = bonoRemainingValueCents(b)
    const spent = b.price_cents - remaining
    held += Math.max(0, Math.min(paid - spent, remaining))
  }
  return held
}

export function outstandingCentsOf(invoices: OwingInvoice[], payments: OwingPayment[], bonos: OwingBono[] = []): number {
  const allocated = new Map<string, number>()
  let paidCents = 0
  for (const p of payments) {
    // Allocation and the money term treat a 'credit' payment differently, and
    // both readings are right.
    //
    // Against a particular invoice it really did settle that charge, wholly or
    // in part, so it belongs in `allocated` -- a 50,00 invoice half paid out of
    // credit owes 25,00, not 50,00.
    //
    // It is not money arriving, though: it moves euros the patient already
    // handed over, counted once when they did (see
    // 20260924095218_credit_payment_is_never_money.sql). Adding it to paidCents
    // as well would let spending credit on a BONO shrink the money term and
    // quietly cancel an unpaid invoice it never touched.
    if (p.method !== 'credit') paidCents += p.amount_cents
    if (!p.invoice_id) continue
    allocated.set(p.invoice_id, (allocated.get(p.invoice_id) ?? 0) + p.amount_cents)
  }

  let unpaidCents = 0
  let invoicedCents = 0
  for (const i of invoices) {
    if (i.status === 'void' || i.is_refund) continue
    invoicedCents += i.total_cents
    if (i.status === 'paid') continue
    // Floored per invoice, not over the total: an overpayment on one charge is
    // credit on the account, not a discount on somebody else's unpaid visit.
    unpaidCents += Math.max(0, i.total_cents - (allocated.get(i.id) ?? 0))
  }

  // Two upper bounds on real debt, and the truth is the smaller of them.
  //
  // What the invoices say is unpaid overstates it wherever money arrived
  // without settling a particular charge -- which is every imported
  // PracticeHub payment and every bono sale. The settled patient in
  // owing-counts-unallocated-payments.cy.ts has a 50,00 invoice still marked
  // unpaid and 50,00 of unallocated cash: the invoice says they owe, the money
  // says they do not.
  //
  // What the money says -- invoiced minus paid -- overstates it wherever the
  // money sits on another patient's row, which is the family bono this was
  // written for.
  //
  // Neither term can be trusted alone and both err upwards, so a patient owes
  // only what BOTH agree on. Credit is deliberately not in the money term: an
  // unpaid invoice is still unpaid while the patient holds credit beside it,
  // because applying it is a decision somebody makes (see BillingTab's
  // spendableCreditCents), not something that has already happened. Nor is
  // money a bono's sessions have yet to spend (bonoMoneyHeldCents).
  paidCents -= bonoMoneyHeldCents(payments, bonos)
  return Math.min(unpaidCents, Math.max(0, invoicedCents - paidCents))
}

export interface OwedInvoice extends OwingInvoice {
  created_at: string
}

/**
 * What is really owed on each unpaid invoice -- outstandingCentsOf split by
 * receipt, so the receipts add up to what the patient owes. Anything not in
 * the map (paid, void, a refund) owes nothing.
 *
 * An invoice's own remainder (its total less the payments allocated to it)
 * overstates it wherever money arrived without naming a charge, which is every
 * imported PracticeHub payment. One patient paid 90,00 for a 45,00 visit and
 * then had a 50,00 visit: 5,00 owed, reported as 5,00 -- while that visit's
 * receipt, nothing allocated to it, offered "Collect 50,00" and "Write off
 * 50,00". Writing that off would have condoned 45,00 the patient had already
 * paid and left it on their account as credit.
 *
 * The money covering unpaid receipts without being allocated to them is the
 * gap between what they say is unpaid and what is really owed. It is spread
 * over them oldest first, which is how settle_imported_invoices() decides
 * PracticeHub's statuses and how a patient pays: last April's visit before
 * today's.
 */
export function owedByInvoice(invoices: OwedInvoice[], payments: OwingPayment[], bonos: OwingBono[] = []): Map<string, number> {
  const allocated = new Map<string, number>()
  for (const p of payments) {
    if (!p.invoice_id) continue
    allocated.set(p.invoice_id, (allocated.get(p.invoice_id) ?? 0) + p.amount_cents)
  }
  const unpaid = invoices
    .filter((i) => i.status !== 'void' && i.status !== 'paid' && !i.is_refund)
    .map((i) => ({ id: i.id, created_at: i.created_at, remainder: Math.max(0, i.total_cents - (allocated.get(i.id) ?? 0)) }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))

  const unpaidCents = unpaid.reduce((sum, i) => sum + i.remainder, 0)
  let coverCents = Math.max(0, unpaidCents - outstandingCentsOf(invoices, payments, bonos))
  const owed = new Map<string, number>()
  for (const i of unpaid) {
    const covered = Math.min(i.remainder, coverCents)
    coverCents -= covered
    owed.set(i.id, i.remainder - covered)
  }
  return owed
}

/**
 * What a patient can put towards a charge as "credit on account": the credit
 * ledger in full, plus money paid ahead -- paid beyond what has been charged
 * and what their bonos have already committed.
 *
 * The ledger alone is what every charge screen but the patient's Billing tab
 * used to offer, and it counts only account_credits rows -- which an imported
 * PracticeHub payment never has. A patient who paid 50 EUR ahead in
 * PracticeHub showed +50 on their balance and no credit to spend on the
 * visit that money was for, so reception was asked for it again in full.
 *
 * The balance is read with the unpaid invoices added back (outstandingCents):
 * paying those is the main thing credit is FOR. Read straight off the
 * balance, the 50 EUR above vanished the moment the visit it was meant for
 * was invoiced -- 50 paid, 50 charged, 0 left -- on the one screen that had
 * offered it.
 *
 * The bonos' committed value still comes off: a balance carries prepaid bono
 * money, which buys the sessions and is not spendable twice (the double count
 * 0161 removed).
 */
export function spendableCreditOf(f: { creditLedgerCents: number; balanceCents: number; outstandingCents: number; bonoValueCents: number }): number {
  const paidAheadCents = Math.max(0, f.balanceCents + f.outstandingCents - f.creditLedgerCents - f.bonoValueCents)
  return Math.max(0, f.creditLedgerCents) + paidAheadCents
}

export interface BalanceCreditRow {
  amount_cents: number
  payment_id?: string | null
  is_spend?: boolean | null
  external_reference?: string | null
}

/**
 * What the account_credits rows add to the BALANCE: credit granted without a
 * payment, and nothing else.
 *
 *   balance = money in - charged + credit granted without a payment
 *
 * Spending credit moves nothing. Two kinds of row are left out:
 *
 *   * A row naming a payment (payment_id) restates it -- "Add credit" writes
 *     the money as a payment and again as credit -- and the payment is already
 *     in the money term (20260916160000).
 *   * A spend (is_spend): the negative row beside a 'credit' payment. That
 *     payment is not money (20260924095218), and the credit it spends was
 *     counted once already, when it came in. Counted here as well, every spend
 *     of ledger credit read as debt of the same size: paid 360, charged 360,
 *     balance -165 (20261118100728_credit_spend_moves_no_money).
 *
 * Everything else counts: goodwill credit, the PracticeHub cutover and
 * correction entries, and a transfer between patients, which really did move
 * the credit from one to the other. The cutover entries count even if they
 * name a payment, as patient_live_balances has it.
 *
 * The credit LEDGER (creditLedgerCents: what the patient can still direct) is
 * a different figure and keeps every row, spends included.
 */
export function balanceCreditCentsOf(rows: BalanceCreditRow[]): number {
  return rows.reduce((sum, c) => sum + (creditRowCountsInBalance(c) ? c.amount_cents : 0), 0)
}

/** One row of balanceCreditCentsOf: whether it moves the balance at all. */
export function creditRowCountsInBalance(c: BalanceCreditRow): boolean {
  if (c.external_reference?.startsWith('bono-cutover-')) return true
  return !c.payment_id && !c.is_spend
}

/** One row of the shared_bono_draws view, as patient_ledger returns it. */
export interface SharedBonoDrawRow {
  /** Who had the visit. */
  patient_id: string
  /** Whose bono paid for it. */
  owner_patient_id: string
  /** What the visit drew from the owner's prepayment: the receipt's part no payment covered. */
  amount_cents: number
}

/**
 * What visits on a SHARED bono move in this patient's balance, the term
 * patient_live_balances adds (20261205192418_shared_bono_visit_moves_the_balance).
 *
 * A family bono is paid on the owner's record; a relative's visit drawn from
 * it is charged on the relative's record and marked paid out of the family's
 * money. Without this, the charge counted against the relative and the money
 * for the owner -- phantom debt on one, phantom credit on the other, and the
 * owner's phantom credit offered as spendable (spendableCreditOf). So each
 * draw is added back to whoever had the visit and taken off the bono's owner:
 * paid 400 on a bono, a relative's three visits at 40 -> owner +280,
 * relative 0. The family's sum does not move.
 */
export function sharedBonoBalanceCentsOf(rows: SharedBonoDrawRow[], patientId: string): number {
  return rows.reduce((sum, d) => {
    if (d.patient_id === patientId && d.owner_patient_id !== patientId) return sum + d.amount_cents
    if (d.owner_patient_id === patientId && d.patient_id !== patientId) return sum - d.amount_cents
    return sum
  }, 0)
}

/**
 * How much of a credit spend comes off the credit LEDGER -- the size of the
 * negative account_credits row (is_spend) to write beside the 'credit'
 * payment. The rest was money paid ahead (spendableCreditOf) and needs no row
 * at all.
 *
 * The balance no longer depends on this: a spend row stays out of it either
 * way (balanceCreditCentsOf). The ledger does. A row for the whole amount
 * would take the ledger below zero for money it never held, and
 * spendableCreditOf, which reads the ledger, would then offer the paid-ahead
 * money a second time.
 */
export function ledgerDrawCents(spendCents: number, creditLedgerCents: number): number {
  return Math.max(0, Math.min(spendCents, creditLedgerCents))
}

// The one figure a patient row has room for, signed the way the balance is:
// negative is what they owe, positive what they have in credit.
//
// Owing comes from the invoices (outstanding_cents), as everywhere else above;
// credit comes from the balance. Reading both off the balance is what made the
// patient list call a family bono's beneficiary a debtor. One patient sharing
// a relative's Bono 30 read "237,36 € pendiente" in the list while her own
// record said she owed nothing -- every visit was paid out of the family's
// money, which sits on the relative's row, and the "Con deuda" filter already
// left her out.
export function owingPillCents(balanceCents: number, outstandingCents: number): number {
  if (outstandingCents > 0) return -outstandingCents
  return Math.max(0, balanceCents)
}

export interface OwedReceiptLine {
  id: string
  number: string
  at: string
  leftCents: number
}

/**
 * What "Owed now" is made of, oldest first: each unpaid receipt with what the
 * payments against it leave on it. Money that settled no receipt in particular
 * (a bono sale, an imported payment) is not taken off any of them, so these
 * can add up to more than outstandingCentsOf -- the Billing tab shows the
 * difference as a line of its own.
 */
export function owedReceiptsOf(
  invoices: { id: string; invoice_number: string; created_at: string; status: string; is_refund: boolean; total_cents: number }[],
  payments: { invoice_id: string | null; amount_cents: number }[],
): OwedReceiptLine[] {
  const allocated = new Map<string, number>()
  for (const p of payments) if (p.invoice_id) allocated.set(p.invoice_id, (allocated.get(p.invoice_id) ?? 0) + p.amount_cents)
  return invoices
    .filter((i) => i.status === 'unpaid' && !i.is_refund)
    .map((i) => ({ id: i.id, number: i.invoice_number, at: i.created_at, leftCents: Math.max(0, i.total_cents - (allocated.get(i.id) ?? 0)) }))
    .filter((r) => r.leftCents > 0)
    .sort((a, b) => a.at.localeCompare(b.at))
}

/**
 * Where credit that has already been spent went: "35,00 € de crédito aplicado
 * a R-0012, R-0015 y 2 más." "The credit is gone" and "the credit paid for
 * something" look identical in a balance, and the second is the one staff are
 * usually trying to confirm. Null when none has been applied to a charge.
 */
export function appliedCreditNote(
  credits: { amount_cents: number; invoice_id: string | null }[],
  invoices: { id: string; invoice_number: string }[],
  t: (en: string, es: string) => string,
  money: (cents: number) => string,
): string | null {
  const applied = credits.filter((c) => c.amount_cents < 0 && c.invoice_id)
  if (applied.length === 0) return null
  const total = applied.reduce((sum, c) => sum + Math.abs(c.amount_cents), 0)
  const refs = applied.map((c) => invoices.find((i) => i.id === c.invoice_id)?.invoice_number).filter((n): n is string => !!n)
  if (refs.length === 0) return `${money(total)} ${t('of credit has been applied to charges.', 'de crédito se ha aplicado a cargos.')}`
  const shown = refs.slice(0, 2).join(', ')
  const more = refs.length > 2 ? ` ${t('and', 'y')} ${refs.length - 2} ${t('more', 'más')}` : ''
  return `${money(total)} ${t('of credit applied to', 'de crédito aplicado a')} ${shown}${more}.`
}

/**
 * How much of a receipt money naming no receipt -- every imported PracticeHub
 * payment -- has already paid: its total, less the payments made against it,
 * less what is still owed on it (owedByInvoice). A receipt is settled once its
 * own payments and that money cover it, so a visit PracticeHub money left 5,00
 * short is settled by collecting or writing off 5,00, not 50,00. 0 for a
 * receipt that is not owed on.
 */
export function receiptCoveredElsewhereCents(
  invoice: { id: string; total_cents: number } | undefined,
  payments: { invoice_id: string | null; amount_cents: number }[],
  owedCents: number | undefined,
): number {
  if (!invoice || owedCents === undefined) return 0
  const allocated = payments.filter((p) => p.invoice_id === invoice.id).reduce((sum, p) => sum + p.amount_cents, 0)
  return Math.max(0, invoice.total_cents - allocated - owedCents)
}
