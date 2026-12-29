import { settleInvoiceIfCovered } from '../../utils/settleInvoice'
import { receiptRefusal } from '../../utils/receiptNow'
import { recordBonoSale } from '../../utils/bonoSale'
import { owedByInvoice, type OwingBono } from '../../utils/owing'

/** An unpaid charge, with what is really owed on it (utils/owing owedByInvoice). */
export interface OwedReceipt {
  id: string
  invoice_number: string
  created_at: string
  total_cents: number
  dueCents: number
  /** Already paid by money that names no receipt (imported PracticeHub payments): settleInvoiceIfCovered's coveredCents. */
  coveredCents: number
}

// Taking money at the desk from a patient's record, in the app: paying an
// unpaid invoice, and selling a bono. Step for step what the web's patient
// Billing tab does (components/patients/BillingTab.vue takePayment and
// sellPackage / recordPackagePayment, both now utils/bonoSale), because each of those steps is there
// for a reason written up beside it -- the factura per payment, settling the
// invoice from what was actually paid, no invoice for a bono sale (its price is
// owed on the purchase, so visits drawn from it are not billed twice).
//
// Paying WITH credit is left to the web: it writes the credit ledger and has
// its own limits (spendable credit vs. prepaid bono value), and the payment
// methods offered here (usePaymentMethods) never include it.
export function useRecordMoney(opts: { patientId: () => string; accountId: () => string | null | undefined; teamMemberId: () => string | null | undefined }) {
  const supabase = useSupabaseClient()
  const { issueFactura } = useFacturas()
  const t = useT()
  // An owner's widget shows the month's takings and bonos sold.
  const homeWidget = useStaffHomeWidget()

  const refused = (error: { message?: string } | null) => t('The payment could not be recorded', 'No se pudo registrar el pago') + (error?.message ? `: ${error.message}` : '.')

  /**
   * The patient's unpaid charges, oldest first, with what is really owed on
   * each -- null when they could not be read. Every invoice and payment is
   * read, not only the unpaid ones and the allocated money: what an imported
   * PracticeHub payment covers is worked out from all of them, the same way
   * the record's "pendiente" figure is (usePatientFinancialSummary). Read off
   * the allocated payments alone, a visit PracticeHub money had paid all but
   * 5,00 of was listed at 50,00.
   */
  async function loadOwedReceipts(): Promise<OwedReceipt[] | null> {
    const [inv, pays, bonosRead] = await Promise.all([
      supabase.from('invoices').select('id, invoice_number, created_at, total_cents, status, is_refund').eq('patient_id', opts.patientId()),
      supabase.from('payments').select('invoice_id, amount_cents, method, package_purchase_id').eq('patient_id', opts.patientId()),
      // Money paid towards a bono that its sessions have not spent pays no
      // visit (utils/owing bonoMoneyHeldCents).
      supabase.from('package_purchases').select('id, price_cents, sessions_total, sessions_used, charged_at_purchase, is_closed').eq('patient_id', opts.patientId()),
    ])
    if (inv.error || pays.error || bonosRead.error) return null
    const invoices = (inv.data as { id: string; invoice_number: string; created_at: string; total_cents: number; status: string; is_refund: boolean }[]) ?? []
    const payments = (pays.data as { invoice_id: string | null; amount_cents: number; method: string; package_purchase_id: string | null }[]) ?? []
    const bonos = (bonosRead.data as OwingBono[]) ?? []
    const owed = owedByInvoice(invoices, payments, bonos)
    const allocated = new Map<string, number>()
    for (const p of payments) if (p.invoice_id) allocated.set(p.invoice_id, (allocated.get(p.invoice_id) ?? 0) + p.amount_cents)
    return invoices
      .filter((i) => (owed.get(i.id) ?? 0) > 0)
      .map((i) => {
        const dueCents = owed.get(i.id) ?? 0
        return { id: i.id, invoice_number: i.invoice_number, created_at: i.created_at, total_cents: i.total_cents, dueCents, coveredCents: Math.max(0, i.total_cents - (allocated.get(i.id) ?? 0) - dueCents) }
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  /**
   * Condones what is still owed on a charge: settles it without collecting
   * money, as the web's Billing tab "Write off" does -- a 'write_off' payment,
   * no factura (nothing was paid), and the invoice marked paid. Returns why it
   * failed, or null.
   */
  async function writeOffInvoice(receipt: Pick<OwedReceipt, 'id' | 'dueCents' | 'coveredCents'>): Promise<string | null> {
    const accountId = opts.accountId()
    const failed = (error: { message?: string } | null) => t('Could not write it off', 'No se ha podido condonar') + (error?.message ? `: ${error.message}` : '.')
    if (!accountId || receipt.dueCents <= 0) return failed(null)
    // Paid on another screen since this one opened (utils/receiptNow).
    const refusal = await receiptRefusal(supabase, receipt.id, receipt.dueCents, t)
    if (refusal) return refusal
    const { error } = await supabase
      .from('payments')
      .insert({ account_id: accountId, patient_id: opts.patientId(), invoice_id: receipt.id, amount_cents: receipt.dueCents, method: 'write_off', purpose: 'visit' } as never)
    if (error) return failed(error)
    try {
      await settleInvoiceIfCovered(supabase, receipt.id, receipt.coveredCents)
    } catch (err: any) {
      return t('The write-off was recorded, but the charge could not be marked as paid.', 'La condonación se ha registrado, pero no se ha podido marcar el cargo como pagado.') + (err?.message ? ` (${err.message})` : '')
    }
    return null
  }

  /** Pays (part of) an unpaid invoice. Returns why it failed, or null. */
  async function payInvoice(invoiceId: string, amountCents: number, method: string, coveredCents = 0): Promise<string | null> {
    const accountId = opts.accountId()
    if (!accountId || amountCents <= 0) return refused(null)
    // Paid on another screen since this one opened (utils/receiptNow).
    const refusal = await receiptRefusal(supabase, invoiceId, amountCents, t)
    if (refusal) return refusal
    const { data: payment, error } = await supabase
      .from('payments')
      .insert({ account_id: accountId, patient_id: opts.patientId(), invoice_id: invoiceId, amount_cents: amountCents, method, purpose: 'visit' } as never)
      .select('id, amount_cents')
      .single()
    if (error || !payment) return refused(error)
    await issueFactura({ accountId, patientId: opts.patientId(), paymentId: (payment as { id: string }).id, amountCents, purpose: 'visit' })
    if (await settleInvoiceIfCovered(supabase, invoiceId, coveredCents)) {
      // As the web: an invoice paid off is emailed when the patient opted in.
      const { data: p } = await supabase.from('patients').select('invoice_email_enabled, email').eq('id', opts.patientId()).maybeSingle()
      const patient = p as { invoice_email_enabled: boolean; email: string | null } | null
      if (patient?.invoice_email_enabled && patient.email) useStaffFetch(`/api/invoices/${invoiceId}/send`, { method: 'POST' }).catch(() => {})
    }
    homeWidget.refresh({ force: true })
    return null
  }

  /**
   * Sells a bono and records what was paid now (may be less than its price;
   * the rest stays owed on the purchase). Returns why the payment failed, or
   * null -- the bono is sold either way, as on the web. `priceCents` is a
   * special price for this sale (utils/bonoSale specialBonoPriceCents), null
   * for the bono's own. `installments` is 1 for at once, or one of the bono's
   * split options (utils/bonoInstallments); `optionGone` when the clinic has
   * removed that option since the list was read. `paidAt` only when the money
   * came in on an earlier day (utils/paymentDate). The same steps as the
   * web's Billing tab and the visit checkout: utils/bonoSale.
   */
  async function sellBono(packageId: string, amountCents: number, method: string, priceCents: number | null = null, installments = 1, paidAt?: string): Promise<{ error: string | null; sold: boolean; optionGone?: boolean }> {
    const accountId = opts.accountId()
    if (!accountId) return { error: refused(null), sold: false }
    const { purchase, error, optionGone } = await recordBonoSale(supabase, { issueFactura, t }, {
      accountId,
      patientId: opts.patientId(),
      teamMemberId: opts.teamMemberId() ?? null,
      packageId,
      installments,
      amountCents,
      // A special price (a discount) for this sale, or null for the bono's
      // own. At once only: a split option has its own price.
      priceCents,
      method,
      paidAt,
      // Never 'credit' here (see the header), so nothing to check or draw.
      spendableCreditCents: 0,
      creditLedgerCents: 0,
    })
    if (purchase) homeWidget.refresh({ force: true })
    return { error, sold: !!purchase, optionGone }
  }

  return { loadOwedReceipts, payInvoice, writeOffInvoice, sellBono }
}
