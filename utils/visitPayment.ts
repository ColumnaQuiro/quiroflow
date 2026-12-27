// How a visit was paid for.
//
// The appointment row has to say this, and the answer is not on the
// appointment: it is spread across four tables, and which one holds it
// depends on how the clinic took the money.
//
//   package_sessions   the visit drew down a bono
//   invoices           the visit was charged
//   payments           the charge was settled, and by what method
//   facturas           the settlement produced a fiscal document
//
// The order matters. A bono-drawn visit is checked first because it is the
// case that looks like "nothing happened" -- no invoice, no payment, no
// document -- while in fact the money changed hands when the pack was
// bought. Reading only the invoice tables would render every bono visit as
// unpaid, which is precisely the reading the ledger had to stop making.
//
// Pure, and exported on its own, so the rules can be tested without a
// browser or a seeded database -- the same reason utils/billing.ts is
// separate from the screens that print money.

import { bonoInUse, sortBonos, type OrderableBono } from './bonoOrder'

export interface VisitPaymentInput {
  /**
   * A package_sessions row for this appointment, if the visit drew on a bono.
   * `laterSessions` is how many sessions of the same pack were drawn after
   * this one, which is what turns the pack's balance today into its balance
   * right after this visit.
   */
  session?: { amount_cents: number; external_reference: string | null; laterSessions?: number } | null
  /** The package_purchases row that session belongs to. */
  purchase?: { package_name: string; sessions_total: number; sessions_used: number; external_reference: string | null } | null
  /** An invoices row for this appointment, if it was charged. */
  invoice?: { invoice_number: string; total_cents: number; status: string } | null
  /** payments settling that invoice. */
  payments?: { method: string; amount_cents: number }[]
  /** factura numbers issued against those payments. */
  facturaNumbers?: string[]
}

export type VisitPayment =
  | { kind: 'bono'; packageName: string; remaining: number; total: number; reference: string | null }
  /** `methods` is empty when the invoice is paid but no payment row says how. */
  | { kind: 'settled'; methods: string[]; facturaNumber: string | null; invoiceNumber: string }
  | { kind: 'unpaid'; invoiceNumber: string; totalCents: number }
  | { kind: 'void'; invoiceNumber: string }
  | { kind: 'none' }

export function resolveVisitPayment(input: VisitPaymentInput): VisitPayment {
  // A drawn bono session is the whole answer, even when an invoice also
  // exists: the invoice in that case is the bono's own sale, not a charge
  // for this visit, and showing its number here would invite someone to
  // chase a payment that was taken months ago.
  if (input.session) {
    const purchase = input.purchase
    // Left after THIS visit, not left today. The pack's counter is its
    // balance now, so every visit drawn from one pack printed the same
    // figure -- a finished Bono 12 read "0 of 12 left" on its eleventh
    // session as on its twelfth. Handing back the sessions drawn since is
    // what makes each row describe its own visit.
    const remainingNow = purchase ? purchase.sessions_total - purchase.sessions_used : 0
    const remaining = purchase ? Math.min(purchase.sessions_total, Math.max(0, remainingNow + (input.session.laterSessions ?? 0))) : 0
    return {
      kind: 'bono',
      packageName: purchase?.package_name ?? 'Bono',
      remaining,
      total: purchase?.sessions_total ?? 0,
      // The clinic's own reference for the pack, when the import carried
      // one -- staff quote it, PracticeHub printed it.
      reference: input.session.external_reference ?? purchase?.external_reference ?? null,
    }
  }

  const invoice = input.invoice
  if (!invoice) return { kind: 'none' }

  // A voided charge is not an unpaid one, and saying "unpaid" of it would
  // put the visit on a debtors list it was deliberately taken off.
  if (invoice.status === 'void') return { kind: 'void', invoiceNumber: invoice.invoice_number }

  const payments = input.payments ?? []
  if (payments.length === 0) {
    // The invoice's own status decides, not the absence of a payment row.
    // PracticeHub's history arrives as invoices already marked paid -- by
    // card, by cash, from a bono -- with the money it took imported apart
    // from them, so none has a payment attached. Reading "no payment" as
    // "unpaid" put ~7,000 settled visits on the rows as owed.
    if (invoice.status === 'paid') {
      return { kind: 'settled', methods: [], facturaNumber: null, invoiceNumber: invoice.invoice_number }
    }
    return { kind: 'unpaid', invoiceNumber: invoice.invoice_number, totalCents: invoice.total_cents }
  }

  // Distinct methods, in the order they were taken: a split payment is one
  // visit settled two ways and the row should say so rather than pick one.
  const methods: string[] = []
  for (const p of payments) if (!methods.includes(p.method)) methods.push(p.method)

  return {
    kind: 'settled',
    methods,
    // At most one number is shown. A split settled by two payments can
    // produce two facturas; the row names the first and the Money tab
    // carries the full picture, because a row cannot hold both and stay a
    // row.
    facturaNumber: input.facturaNumbers?.[0] ?? null,
    invoiceNumber: invoice.invoice_number,
  }
}

export interface VisitBono {
  packageName: string
  remaining: number
  total: number
  /** true once this visit has drawn its session; false while it is still to come. */
  drawn: boolean
  /**
   * How many live bonos a visit still to come could draw from: the patient's
   * own and any shared with them. Two or more and the block and hover card
   * name none of them -- which one pays is the front desk's choice at
   * checkout -- and the fields above describe the first of them in
   * sortBonos order, for a screen that still names one. 1 once drawn.
   */
  choices: number
}

/**
 * The bono a calendar block and the hover card name for a visit.
 *
 * A drawn session is resolveVisitPayment's own answer and is used as is. A
 * visit that has not happened yet has drawn nothing, so resolveVisitPayment
 * rightly says `none` -- but the front desk still wants to see "Bono 3/10" on
 * tomorrow's block, because that is the pack the visit is going to come out
 * of. So, and only while the visit is neither drawn nor charged, the
 * patient's packs stand in: their own and those shared with them (a family
 * bono), whichever are still live -- open, sessions left; a bono PracticeHub
 * closed keeps the sessions on its counter and is not one of them. One is
 * named; with two or more, `choices` says how many and the block names none. A visit that was charged
 * instead is paid the other way, and naming a bono beside it would say it
 * was paid twice.
 */
export function bonoForVisit(
  payment: VisitPayment,
  packages: readonly (OrderableBono & { package_name: string })[] | null | undefined,
): VisitBono | null {
  if (payment.kind === 'bono') return { packageName: payment.packageName, remaining: payment.remaining, total: payment.total, drawn: true, choices: 1 }
  if (payment.kind !== 'none') return null
  const live = sortBonos((packages ?? []).filter(bonoInUse))
  const first = live[0]
  if (!first) return null
  return { packageName: first.package_name, remaining: first.sessions_total - first.sessions_used, total: first.sessions_total, drawn: false, choices: live.length }
}

/** The receipt a visit is judged by: the one that stands. A visit can carry a
 *  voided receipt and the one raised after it, and they are read in no
 *  particular order. */
export function standingInvoice<I extends { status: string }>(invoices: readonly I[]): I | null {
  return invoices.find((i) => i.status !== 'void') ?? invoices[0] ?? null
}
