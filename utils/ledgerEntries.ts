import { ledgerMoney, type LedgerRow } from './ledgerRows'

// One line per movement, for the web's account ledger and the app's list.
//
// A receipt and the payments that pay it are ONE line: the payments are listed
// inside it, each with its own actions, and the line says how it was paid
// ("Efectivo 20,00 € + Tarjeta 25,00 €"). It used to be a row for the receipt
// and another for every payment, so an ordinary visit took two lines and a
// split one three, and the desk had to pair them up by eye. A payment only
// stands alone when there is no receipt to put it in: money on account, a
// bono bought, a refund with no rectificativa, a receipt since deleted. A
// top-up's credit row and the payment that brought its money in are one line
// the same way.
export interface FoldedLedgerRow {
  key: string
  row: LedgerRow
  /** The payments shown inside this row, oldest first. */
  payments: LedgerRow[]
}

export function foldLedgerRows(rows: LedgerRow[]): FoldedLedgerRow[] {
  const byInvoice = new Map<string, LedgerRow[]>()
  const byPaymentId = new Map<string, LedgerRow>()
  for (const r of rows) if (r.paymentId) byPaymentId.set(r.paymentId, r)
  const invoiceIds = new Set(rows.filter((r) => r.invoiceId).map((r) => r.invoiceId!))
  const folded = new Set<string>()
  for (const r of rows) {
    if (!r.paymentId || !r.paymentInvoiceId || !invoiceIds.has(r.paymentInvoiceId)) continue
    const list = byInvoice.get(r.paymentInvoiceId) ?? []
    list.push(r)
    byInvoice.set(r.paymentInvoiceId, list)
    folded.add(r.key)
  }
  const creditPayment = new Map<string, LedgerRow>()
  for (const r of rows) {
    if (r.kind !== 'credit' || !r.creditPaymentId) continue
    const p = byPaymentId.get(r.creditPaymentId)
    if (!p || folded.has(p.key)) continue
    creditPayment.set(r.key, p)
    folded.add(p.key)
  }
  const oldestFirst = (a: LedgerRow, b: LedgerRow) => new Date(a.date).getTime() - new Date(b.date).getTime()
  return rows
    .filter((r) => !folded.has(r.key))
    .map((row) => ({
      key: row.key,
      row,
      payments: row.invoiceId ? [...(byInvoice.get(row.invoiceId) ?? [])].sort(oldestFirst) : creditPayment.has(row.key) ? [creditPayment.get(row.key)!] : [],
    }))
}

/** The amount as the ledger prints it: money in with a plus, money back with a minus, a dash when none moved. */
export function ledgerEntryAmount(row: LedgerRow): string {
  if (row.noMoneyMoved) return '—'
  if (row.voided) return '—'
  if (row.debitCents > 0) return ledgerMoney(row.kind === 'paymentOut' ? -row.debitCents : row.debitCents)
  if (row.creditCents > 0) return row.kind === 'refundReceipt' ? ledgerMoney(-row.creditCents) : `+${ledgerMoney(row.creditCents)}`
  return ''
}

/** How it was paid: one method, several with their amounts, the bono, or what the note says. */
export function ledgerPaidWith(row: LedgerRow, payments: LedgerRow[], words: { t: (en: string, es: string) => string; method: (key: string) => string }): string {
  const moved = payments.filter((p) => (p.paymentAmountCents ?? 0) !== 0)
  if (moved.length === 1) return words.method(moved[0]!.paymentMethod ?? '')
  if (moved.length > 1) return moved.map((p) => `${words.method(p.paymentMethod ?? '')} ${ledgerMoney(Math.abs(p.paymentAmountCents ?? 0))}`).join(' + ')
  if (row.paymentId) return words.method(row.paymentMethod ?? '')
  if (row.kind === 'bonoVisit' || row.kind === 'bono') return row.bonoName ?? words.t('Bono', 'Bono')
  // Paid with no payment of its own: from someone else's bono, or settled by
  // the imported history. The note says which.
  if (row.invoiceId && (row.invoiceOpenCents ?? 0) === 0 && row.note) return row.note.replace(/\.$/, '')
  return '—'
}
