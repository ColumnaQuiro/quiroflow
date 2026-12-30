// Money handed over to keep on account: the payment, its factura, and the
// credit the patient can then draw on. One implementation for the Billing
// tab's credit panel and for a payment added from a visit
// (composables/useAddPayment.ts), web and app.
//
// Money in is a payment, and a payment gets a factura -- whatever the method,
// whatever the reason. The credit panel once wrote the credit row alone, so
// cash handed over there reached no payments ledger and no fiscal document,
// and spending that credit issues no factura either, on the grounds that the
// money was documented when it was paid in.
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.
import { creditTheExcess } from './paymentExcess'
import { paymentRefusedMessage } from './paymentReceipts'

type T = (en: string, es: string) => string

export interface OnAccountDeps {
  issueFactura: (input: { accountId: string; patientId: string; paymentId: string; amountCents: number; purpose: 'on_account' }) => Promise<unknown>
  t: T
}

export interface OnAccountInput {
  accountId: string
  patientId: string
  teamMemberId: string | null
  amountCents: number
  method: string
  reason?: string | null
  /** Only when the money came in on an earlier day (utils/paymentDate). */
  paidAt?: string
}

/**
 * `paymentId` null: nothing was recorded, and `problem` says why. Set with a
 * `problem`: the money is recorded, but the patient's credit is not.
 */
export async function recordOnAccountPayment(supabase: any, { issueFactura, t }: OnAccountDeps, input: OnAccountInput): Promise<{ paymentId: string | null; problem: string | null }> {
  const { data: payment, error } = await supabase
    .from('payments')
    .insert({
      account_id: input.accountId,
      patient_id: input.patientId,
      invoice_id: null,
      amount_cents: input.amountCents,
      method: input.method,
      purpose: 'on_account',
      ...(input.paidAt ? { paid_at: input.paidAt } : {}),
    })
    .select('id')
    .single()
  // No payment, no credit: the credit row restates the payment, and written
  // alone it is money the patient never handed over.
  if (error || !payment) return { paymentId: null, problem: paymentRefusedMessage(error, t) }
  const paymentId = (payment as { id: string }).id
  const creditProblem = await creditTheExcess(
    supabase,
    [{ id: paymentId, amount_cents: input.amountCents, method: input.method, invoice_id: null }],
    { accountId: input.accountId, patientId: input.patientId, teamMemberId: input.teamMemberId },
    input.reason ?? null,
  )
  // The money did arrive, so its factura is issued whether or not the credit
  // row went in.
  await issueFactura({ accountId: input.accountId, patientId: input.patientId, paymentId, amountCents: input.amountCents, purpose: 'on_account' })
  return {
    paymentId,
    problem: creditProblem ? t('The payment was recorded but the credit could not be added', 'El pago se registró, pero no se pudo añadir el crédito') + `: ${creditProblem}` : null,
  }
}
