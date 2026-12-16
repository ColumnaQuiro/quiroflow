import { useBonoDebts } from './useBonoOwedPayments'
import { bonoDueNowCents, type BonoOwedPayment } from '../utils/bonoOwed'
import { installmentPlanOf } from '../utils/bonoInstallments'

export interface UnpaidBono {
  id: string
  owedCents: number
  patients: { first_name: string; last_name: string | null } | null
}

interface PurchaseRow {
  id: string
  price_cents: number
  invoice_id: string | null
  owed_cents: number | null
  sessions_total: number
  sessions_used: number
  installments: number | null
  installment_cents: number | null
  installment_amounts?: number[] | null
  external_reference: string | null
  patients: { first_name: string; last_name: string | null } | null
}

// The bonos with money still due now, most owed first: what the dashboard's
// Debtors widget lists and the Panel's "Para mirar" counts. Same answer as the
// Debtors report and the patient's Billing tab, because it is the same
// function (utils/bonoOwed) -- see there for why a bono sold here and one
// migrated from PracticeHub record their debt differently. A bono on an
// instalment schedule owes only once a payment is past due.
export function useUnpaidBonos() {
  const loadBonoDebts = useBonoDebts()
  return async function loadUnpaidBonos(): Promise<UnpaidBono[]> {
    const debts = await loadBonoDebts('id')
    const payments = debts.payments as BonoOwedPayment[]
    const owedCentsFor = (p: PurchaseRow) => {
      const inv = p.invoice_id ? debts.invoicesById.get(p.invoice_id) : null
      return bonoDueNowCents({
        purchaseId: p.id,
        invoiceId: p.invoice_id,
        priceCents: p.price_cents,
        owedCents: p.owed_cents,
        bonoExternalReference: p.external_reference ?? null,
        invoice: inv ? { status: inv.status, total_cents: inv.total_cents } : null,
        payments,
        plan: installmentPlanOf(p),
      })
    }
    return (debts.purchases as unknown as PurchaseRow[])
      .map((p) => ({ p, owed: owedCentsFor(p), schedule: debts.schedulesByPurchase.get(p.id) as { status: string } | undefined }))
      .filter(({ owed, schedule }) => owed > 0 && (!schedule || schedule.status === 'past_due'))
      .map(({ p, owed }) => ({ id: p.id, owedCents: owed, patients: p.patients }))
      .sort((a, b) => b.owedCents - a.owedCents)
  }
}
