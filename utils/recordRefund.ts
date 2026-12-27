import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { refundDescription } from './billingDescriptions'

// Writing a refund down: its receipt, its line and the money going out, and
// then the rectificativa that corrects the factura. The web's Dinero tab and
// the app's «Anular factura» both do it, so the order and the way back out
// live here once.
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.
type Client = SupabaseClient<Database>

export interface RefundInput {
  accountId: string
  patientId: string
  /** The receipt it was paid on, if any. */
  invoice: { id: string; invoice_number: string } | null
  /** The one payment it gives back; null for a refund of the whole receipt. */
  paymentId: string | null
  /** What goes back to the patient. */
  amountCents: number
  /** How much of it corrects a charge; the rest was money on account (utils/paymentRefund onAccountShareCents). */
  chargeCorrectionCents: number
  method: string
  /** For the receipt's line. */
  reason: string
}

/**
 * The refund receipt with its line, and the payment of minus the amount. All
 * three or none: a step the database refuses takes the earlier ones back out,
 * because a refund receipt with no payment lowers what was charged and leaves
 * a phantom credit.
 */
export async function writeRefund(supabase: Client, input: RefundInput): Promise<{ invoiceId: string; paymentId: string } | { error: { message?: string } | null }> {
  // Its own series, so a refund no longer consumes an invoice number.
  const { data: invoiceNumber, error: numberError } = await supabase.rpc('next_invoice_number', { p_account_id: input.accountId, p_prefix: 'REF-' })
  if (!invoiceNumber) return { error: numberError }

  const { data: refund, error: refundError } = await supabase
    .from('invoices')
    .insert({
      account_id: input.accountId,
      patient_id: input.patientId,
      invoice_number: invoiceNumber,
      status: 'paid',
      total_cents: -input.chargeCorrectionCents,
      is_refund: true,
      // Both, when there is a receipt behind the payment: the two caps read
      // different columns, and a refund missing from either one is a refund
      // the other cap will happily let you make a second time.
      refunds_invoice_id: input.invoice?.id ?? null,
      refunds_payment_id: input.paymentId,
    })
    .select('id')
    .single()
  if (!refund) return { error: refundError }

  const { error: lineError } = await supabase.from('invoice_line_items').insert({
    account_id: input.accountId,
    invoice_id: refund.id,
    description: refundDescription(input.invoice?.invoice_number ?? null, input.reason),
    quantity: 1,
    price_cents: -input.chargeCorrectionCents,
  })
  if (lineError) {
    await supabase.from('invoices').delete().eq('id', refund.id)
    return { error: lineError }
  }

  // Without this, the refund never showed up as money leaving in
  // usePatientFinancialSummary's balanceCents (paidCents - invoicedCents):
  // invoicedCents drops by the correction via the refund invoice above, but
  // nothing dropped paidCents to match, leaving a phantom credit on the
  // patient's balance for money that had already gone back to them. Same
  // gap in reports/income.vue's Total paid/By payment method, which read
  // only from `payments` and never saw a refund at all.
  const { data: payment, error: paymentError } = await supabase
    .from('payments')
    .insert({ account_id: input.accountId, patient_id: input.patientId, invoice_id: refund.id, amount_cents: -input.amountCents, method: input.method })
    .select('id')
    .single()
  if (paymentError || !payment) {
    await supabase.from('invoices').delete().eq('id', refund.id)
    return { error: paymentError }
  }
  return { invoiceId: refund.id, paymentId: payment.id }
}

/**
 * The one factura a refund corrects. Naming a payment resolves it exactly --
 * facturas carry payment_id -- which is the case the receipt-wide lookup has
 * to give up on: a visit settled in parts has several documents behind it and
 * no single "the" one being corrected. Null then, and when there is none.
 */
export async function facturaBehindRefund(supabase: Client, input: { paymentId: string | null; invoiceId: string | null }): Promise<{ id: string; number: string } | null> {
  let paymentIds: string[] = []
  if (input.paymentId) {
    paymentIds = [input.paymentId]
  } else if (input.invoiceId) {
    const { data } = await supabase.from('payments').select('id').eq('invoice_id', input.invoiceId)
    paymentIds = (data ?? []).map((p) => p.id)
  }
  if (!paymentIds.length) return null
  const { data: facturas } = await supabase.from('facturas').select('id, number').in('payment_id', paymentIds)
  return facturas?.length === 1 ? facturas[0]! : null
}
