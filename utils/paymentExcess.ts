// More money handed over than the receipt owes.
//
// It used to be recorded against the receipt whole. On 9 Dec 2026 somebody
// paid 432 EUR towards a bono with a 60 EUR visit's receipt open: the receipt
// kept all of it, and the bono went on reading as owed, ready to be asked for
// again. So the receipt takes what it owes, the rest stays as the patient's
// credit -- as in PracticeHub -- and the screen offers to put it on a bono
// they still owe (components/patients/ExcessCreditNotice).
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.

export interface PaymentPart {
  method: string
  cents: number
}

export interface PaymentSplit {
  receipt: PaymentPart[]
  account: PaymentPart[]
  accountCents: number
  /** Credit alone is more than is due: spending credit to get credit is nothing. */
  creditOver: boolean
}

/**
 * What each method pays of the receipt, and what is left over. Credit goes on
 * the receipt first, then the others in the order they were entered.
 */
export function splitAtDue(parts: PaymentPart[], dueCents: number): PaymentSplit {
  const paying = parts.filter((p) => p.cents > 0)
  const ordered = [...paying.filter((p) => p.method === 'credit'), ...paying.filter((p) => p.method !== 'credit')]
  const receipt: PaymentPart[] = []
  const account: PaymentPart[] = []
  let left = Math.max(0, dueCents)
  for (const { method, cents } of ordered) {
    const here = Math.min(cents, left)
    left -= here
    if (here > 0) receipt.push({ method, cents: here })
    if (cents > here) account.push({ method, cents: cents - here })
  }
  return { receipt, account, accountCents: account.reduce((sum, p) => sum + p.cents, 0), creditOver: account.some((p) => p.method === 'credit') }
}

/** The payments of a split, for one insert: all of it is taken or none is. */
export function paymentRowsOf(split: PaymentSplit, on: { accountId: string; patientId: string; invoiceId: string; paidAt?: string | null }) {
  const row = (p: PaymentPart, invoiceId: string | null, purpose: 'visit' | 'on_account') => ({
    account_id: on.accountId,
    patient_id: on.patientId,
    invoice_id: invoiceId,
    amount_cents: p.cents,
    method: p.method,
    purpose,
    // Spread, not `paid_at: undefined`: an array insert names every key any
    // row has as a column, and a named column with no value is written as null
    // rather than taking the default.
    ...(on.paidAt ? { paid_at: on.paidAt } : {}),
  })
  return [...split.receipt.map((p) => row(p, on.invoiceId, 'visit')), ...split.account.map((p) => row(p, null, 'on_account'))]
}

/**
 * The credit each on-account payment gives the patient. payment_id says the
 * row restates that payment, or the balance counts the same euros twice (see
 * CreditPanel). Returns why it failed, or null.
 */
export async function creditTheExcess(
  supabase: any,
  payments: { id: string; amount_cents: number; method: string; invoice_id: string | null }[],
  by: { accountId: string; patientId: string; teamMemberId: string | null },
  reason: string | null = null,
): Promise<string | null> {
  const excess = payments.filter((p) => !p.invoice_id)
  if (!excess.length) return null
  const { error } = await supabase.from('account_credits').insert(
    excess.map((p) => ({
      account_id: by.accountId,
      patient_id: by.patientId,
      amount_cents: p.amount_cents,
      reason,
      method: p.method,
      payment_id: p.id,
      created_by: by.teamMemberId,
    })),
  )
  return error ? error.message : null
}

/** How much of the excess can go on a bono: never more than it owes, or than there is to spend. */
export function excessForBonoCents(excessCents: number, owedCents: number, spendableCents: number): number {
  return Math.max(0, Math.min(excessCents, owedCents, spendableCents))
}
