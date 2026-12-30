// How much of each receipt was settled by a set of payments, for "By service"
// (Income & Payments, on the web and the app, and the report blocks).
//
// Its figures are the lines of the receipts a period's payments settle. Taking
// each line whole counted a receipt paid in two months in full in both: 20 €
// in November and 80 € in December of a 100 € visit read as 200 €. Each line
// now counts for the part of its receipt that was paid in the period.

interface PaymentPart { invoice_id: string | null; amount_cents: number }
interface LinePart { invoice_id: string; price_cents: number; quantity: number }

/** invoice id -> the share of it these payments settle: 1 when paid whole, never more. */
export function paidShareByInvoice(payments: PaymentPart[], lines: LinePart[]): Map<string, number> {
  const total = new Map<string, number>()
  for (const li of lines) total.set(li.invoice_id, (total.get(li.invoice_id) ?? 0) + li.price_cents * li.quantity)
  const paid = new Map<string, number>()
  for (const p of payments) if (p.invoice_id) paid.set(p.invoice_id, (paid.get(p.invoice_id) ?? 0) + p.amount_cents)
  const share = new Map<string, number>()
  for (const [id, cents] of paid) {
    const of = total.get(id) ?? 0
    // A refund's own receipt has a negative total and a negative payment.
    if (of !== 0) share.set(id, Math.max(-1, Math.min(1, cents / of)))
  }
  return share
}
