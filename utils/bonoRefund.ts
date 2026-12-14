import { isReceipt } from './paymentReceipts'
import { refundedAgainstPaymentCents, type LedgerPayment, type RefundInvoice } from './paymentRefund'
import { bonoPerSessionCents, bonoRemainingValueCents } from './visitCharging'

// Refunding a bono (canvas «Reembolsar bono», 14 Dec 2026).
//
// A payment made towards a bono could not be refunded at all
// (utils/paymentRefund isLoosePayment): giving the money back on its own left
// the bono with sessions paid for by money that had gone back. So a bono
// refund always changes the bono in the same step, one of two ways:
//
//   * it CLOSES: the sessions still on it can no longer be drawn. Up to what
//     they are worth goes back; whatever of that is not handed back stays
//     the patient's, as credit on the account. The clinic never keeps any of
//     it (owner, 14 Dec 2026: no cancellation charge).
//   * it keeps going with FEWER sessions: each one taken off goes back at the
//     bono's own per-session rate, and its price drops by the same amount, so
//     the sessions left are worth exactly what they were.
//
// What was used never goes back: it paid for visits that happened.
//
// How the patient's balance comes out right. A bono sold here is charged
// session by session, so its money sits in the balance until a visit spends
// it: handing back money nobody has been charged for corrects no charge, and
// the refund invoice carries 0 while its payment carries the whole amount. A
// bono invoiced in full when it was sold (charged_at_purchase, imported) had
// its unused sessions charged already, so the refund invoice takes the value
// of the sessions coming off the bono back off that charge. Either way the
// balance ends at what the patient really has: 0 after a full refund, the
// part not handed back after a partial one, and the sessions left on a bono
// that keeps going are still covered by its money.
//
// A closed bono's value stops counting as committed (BillingTab
// committedBonoCents leaves closed bonos out), which is what turns the part
// not handed back into spendable credit with nothing more written.

export interface BonoRefundBono {
  id: string
  price_cents: number
  sessions_total: number
  sessions_used: number
  is_closed?: boolean | null
  charged_at_purchase?: boolean | null
  /** A bono shared TO this patient: only its owner's record refunds it. */
  shared?: boolean
}

export interface BonoRefundPayment {
  id: string
  invoice_id: string | null
  amount_cents: number
  method: string
  purpose?: string | null
  package_purchase_id?: string | null
}

export interface BonoRefundPlan {
  /** The payment the refund names: the one it was opened from, else the one with the most left on it. */
  paymentId: string
  method: string
  /** What one session of this bono is worth. */
  rateCents: number
  sessionsLeft: number
  /** Paid towards the bono on this patient's record. */
  paidCents: number
  /** Already handed back against those payments. */
  refundedCents: number
  usedValueCents: number
  /** What the sessions still on the bono are worth. */
  unusedValueCents: number
  /** The most one refund can hand back: the unused value, and no more than is left on the payment it names. */
  capCents: number
}

export interface BonoRefundContext {
  /** Still owed on the bono (utils/bonoOwed). A bono not fully paid is settled first. */
  owedCents: number
  expired: boolean
  /** This patient's payments, refund payments included. */
  payments: (BonoRefundPayment & LedgerPayment)[]
  invoices: RefundInvoice[]
  /** The payment the action was opened from, when it was opened from one. */
  preferPaymentId?: string | null
}

/** The money a bono was paid with, on this patient's record: receipts only, never top-ups. */
export function bonoReceiptPayments<P extends BonoRefundPayment>(bonoId: string, payments: P[]): P[] {
  return payments.filter((p) => p.package_purchase_id === bonoId && p.amount_cents > 0 && isReceipt(p.method) && p.purpose !== 'on_account')
}

/**
 * Whether this bono can be refunded, and how far. Null when it cannot: shared
 * to this patient, already closed or expired, not fully paid, nothing left on
 * it, or no payment of this patient's that still has money on it.
 */
export function bonoRefundPlan(bono: BonoRefundBono, ctx: BonoRefundContext): BonoRefundPlan | null {
  if (bono.shared || bono.is_closed || ctx.expired || ctx.owedCents > 0) return null
  const sessionsLeft = Math.max(0, bono.sessions_total - bono.sessions_used)
  if (sessionsLeft <= 0) return null
  const unusedValueCents = bonoRemainingValueCents(bono)
  if (unusedValueCents <= 0) return null

  const rooms = bonoReceiptPayments(bono.id, ctx.payments).map((p) => {
    const refunded = refundedAgainstPaymentCents(p.id, ctx.invoices, ctx.payments)
    return { payment: p, refunded, room: Math.max(0, p.amount_cents - refunded) }
  })
  const withRoom = rooms.filter((r) => r.room > 0)
  if (!withRoom.length) return null
  const preferred = withRoom.find((r) => r.payment.id === ctx.preferPaymentId)
  const chosen = preferred ?? withRoom.reduce((best, r) => (r.room > best.room ? r : best))

  return {
    paymentId: chosen.payment.id,
    method: chosen.payment.method,
    rateCents: bonoPerSessionCents(bono),
    sessionsLeft,
    paidCents: rooms.reduce((s, r) => s + r.payment.amount_cents, 0),
    refundedCents: rooms.reduce((s, r) => s + r.refunded, 0),
    usedValueCents: Math.max(0, bono.price_cents - unusedValueCents),
    unusedValueCents,
    capCents: Math.min(unusedValueCents, chosen.room),
  }
}

export type BonoRefundMode = 'close' | 'fewer'

export type BonoRefundUpdate = { is_closed: true } | { sessions_total: number; price_cents: number }

/**
 * The bono after the refund, and what the sessions coming off it are worth.
 *
 * Fewer sessions: the price becomes the per-session rate times the sessions it
 * keeps, so a session drawn later is still charged at the rate it was sold at
 * (a 460 EUR bono of 10 that drops 2 becomes 368 EUR for 8, still 46 each).
 * Closing touches neither: the bono keeps its history, sessions used of
 * sessions sold, and is_closed is what stops it being drawn on or counted as
 * value the patient holds. Null for a number of sessions that cannot come off.
 */
export function bonoAfterRefund(bono: BonoRefundBono, mode: BonoRefundMode, sessionsRemoved: number): { removedValueCents: number; update: BonoRefundUpdate } | null {
  const left = bono.sessions_total - bono.sessions_used
  if (left <= 0) return null
  if (mode === 'close') return { removedValueCents: bonoRemainingValueCents(bono), update: { is_closed: true } }
  if (!Number.isInteger(sessionsRemoved) || sessionsRemoved < 1 || sessionsRemoved >= left) return null
  const sessionsTotal = bono.sessions_total - sessionsRemoved
  const priceCents = bonoPerSessionCents(bono) * sessionsTotal
  return { removedValueCents: bono.price_cents - priceCents, update: { sessions_total: sessionsTotal, price_cents: priceCents } }
}

/** What the refund invoice takes off what the patient was charged: see the top of this file. */
export function bonoRefundChargeCorrectionCents(bono: BonoRefundBono, removedValueCents: number): number {
  return bono.charged_at_purchase ? removedValueCents : 0
}

/**
 * Whether an amount is one this refund may hand back. Closing: anything above
 * 0 up to the cap. Fewer sessions: exactly the value of the sessions coming
 * off, which must itself fit under the cap.
 */
export function bonoRefundAmountValid(plan: BonoRefundPlan, mode: BonoRefundMode, amountCents: number, removedValueCents: number): boolean {
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > plan.capCents) return false
  return mode === 'close' || amountCents === removedValueCents
}
