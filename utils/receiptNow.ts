// What a receipt still takes, read at the moment of writing to it.
//
// Every screen that takes money worked out what was due when it opened. With
// the same receipt open twice -- two computers at the desk, or its own page
// and the patient's ledger -- the second one still showed it as unpaid, and
// recorded the payment, and its factura, a second time without a word.
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.
import { formatMoney } from './money'
import { invoiceDueCents } from './settleInvoice'

type T = (en: string, es: string) => string

/** What this receipt can still take: 0 once paid, void or deleted; null when it could not be read. */
export async function receiptDueNow(supabase: any, invoiceId: string): Promise<number | null> {
  const [{ data: invoice, error }, { data: payments, error: paymentsError }] = await Promise.all([
    supabase.from('invoices').select('status, total_cents').eq('id', invoiceId).maybeSingle(),
    supabase.from('payments').select('amount_cents').eq('invoice_id', invoiceId),
  ])
  if (error || paymentsError) return null
  return Math.max(0, invoiceDueCents(invoice, (payments ?? []).reduce((sum: number, p: { amount_cents: number }) => sum + p.amount_cents, 0)))
}

/**
 * Why `cents` must not go on this receipt now, or null when it can. Compared
 * with what fits, not with what the screen showed: a receipt partly covered by
 * money that names none (utils/owing receiptCoveredElsewhereCents) shows less
 * due than it can take.
 */
export async function receiptRefusal(supabase: any, invoiceId: string, cents: number, t: T): Promise<string | null> {
  const due = await receiptDueNow(supabase, invoiceId)
  if (due === null) return t('Could not check what is still owed, so nothing was recorded. Try again.', 'No se ha podido comprobar lo que queda pendiente, así que no se ha registrado nada. Inténtalo de nuevo.')
  if (cents <= due) return null
  return due === 0
    ? t('Nothing is left to pay on this receipt: it changed while you had it open. Nothing was recorded.', 'A este recibo ya no le queda nada por pagar: ha cambiado mientras lo tenías abierto. No se ha registrado nada.')
    : t(`Only ${formatMoney(due)} is left to pay on this receipt: it changed while you had it open. Nothing was recorded.`, `A este recibo solo le quedan ${formatMoney(due)} por pagar: ha cambiado mientras lo tenías abierto. No se ha registrado nada.`)
}
