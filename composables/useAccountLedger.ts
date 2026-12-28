import { isReceipt } from '../utils/paymentReceipts'
import { dateKeyFor } from '../utils/businessHours'
import type { OwingBono } from '../utils/owing'
import { foldLedgerRows, ledgerEntryAmount, ledgerPaidWith } from '../utils/ledgerEntries'
import { buildLedgerRows, ledgerMoney, type LedgerRow, type LedgerSharedBonoDraw, type LedgerSourceCredit, type LedgerSourceInvoice, type LedgerSourcePayment, type LedgerSourceSession, type LedgerStatusTone } from '../utils/ledgerRows'
import type { LedgerActionGroup } from '../types/accountLedger'

// A patient's account ledger without its layout: the lines, what each one lets
// staff do and under which conditions, and the dialogs those actions open. The
// web draws it as a table (components/patients/AccountLedger.vue), the app as a
// list with a sheet per movement (mobile/components/PatientMovements.vue). The
// writes are the caller's: composables/usePatientBilling.ts has them.
interface AccountLedgerSource {
  readonly patientId: string
  readonly invoices: LedgerSourceInvoice[]
  readonly lineItemDescriptions: Record<string, string[]>
  readonly lineItemBonoIds?: Record<string, (string | null)[]>
  readonly payments: LedgerSourcePayment[]
  readonly gocardlessPaymentIds?: string[]
  readonly gocardlessPaymentRefs?: Record<string, string>
  readonly credits: LedgerSourceCredit[]
  readonly packageSessions: LedgerSourceSession[]
  readonly bonos?: OwingBono[]
  readonly sharedBonoDraws?: LedgerSharedBonoDraw[]
  readonly spendableCreditCents: number
  readonly sendingInvoiceId: string
  readonly sendResultInvoiceId: string
  readonly sendResultMessage: string
  readonly canDeleteInvoices: boolean
  readonly canDeletePayments: boolean
  readonly canChangePaymentMethod: boolean
  readonly canWriteOff: boolean
  readonly canRefund: boolean
  readonly bonoRefundPaymentIds?: string[]
  readonly canTakePayments: boolean
}
interface AccountLedgerActs {
  takePayment: (target: { invoiceId: string; amountCents: number }) => void
  sendInvoice: (invoiceId: string) => void
  deleteInvoice: (invoiceId: string) => void
  deletePayment: (payload: { paymentId: string; invoiceId: string | null; amountCents: number }) => void
  changePaymentMethod: (payload: { paymentId: string; method: string }) => void
  correctPaymentAmount: (paymentId: string) => void
  changePaymentDate: (payload: { paymentId: string; paidOn: string }) => void
  writeOffInvoice: (invoiceId: string) => void
  refundInvoice: (payload: { invoiceId: string | null; paymentId: string | null; amountCents: number; reason: string; method: string; restock: { productId: string; units: number }[] }) => void
  refundBono: (paymentId: string) => void
  creditsChanged: () => void
  /** The screen's own menu, closed as an action starts. */
  closeMenu?: () => void
}

export function useAccountLedger(props: AccountLedgerSource, act: AccountLedgerActs) {
  const t = useT()
  // "Send receipt by WhatsApp" beside "Email receipt" on each receipt row.
  const whatsapp = useInvoiceWhatsApp(() => props.patientId)
  const { defaultMethod, labelFor: methodLabel } = usePaymentMethods()
  // In the staff member's language. toLocaleDateString(undefined) took the
  // browser's, so a Spanish front desk on an English-language Mac read "28 Oct".
  const { formatShortDateYear } = useDates()
  const money = ledgerMoney

  const rows = computed<LedgerRow[]>(() =>
    buildLedgerRows(
      {
        patientId: props.patientId,
        invoices: props.invoices,
        payments: props.payments,
        credits: props.credits,
        packageSessions: props.packageSessions,
        lineItemDescriptions: props.lineItemDescriptions,
        lineItemBonoIds: props.lineItemBonoIds,
        bonos: props.bonos,
        sharedBonoDraws: props.sharedBonoDraws,
        gocardlessPaymentRefs: props.gocardlessPaymentRefs,
      },
      { t, date: formatShortDateYear, method: methodLabel },
    ),
  )

  // One line per receipt, with the payments that pay it inside (utils/ledgerEntries).
  const STATUS_CLASS: Record<LedgerStatusTone, string> = {
    danger: 'font-medium text-danger-text',
    success: 'text-ink-700',
    neutral: 'text-ink-muted',
    info: 'text-ink-muted',
  }
  const entries = computed(() =>
    foldLedgerRows(rows.value).map((e) => ({
      ...e,
      amountText: ledgerEntryAmount(e.row),
      paidWith: ledgerPaidWith(e.row, e.payments, { t, method: methodLabel }),
      statusClass: STATUS_CLASS[e.row.statusTone],
    })),
  )

  // --- Actions ----------------------------------------------------------------
  // One list per row, drawn twice: as buttons in the expanded panel and as the
  // row's "…" menu. They used to be faint text links in the panel only, set in
  // the same grey as the facts above them, so a person looking for "Change
  // method" read straight past it -- and a collapsed row showed none of them.
  // Each one appears under exactly the conditions it always did.
  function actionGroups(row: LedgerRow): LedgerActionGroup[] {
    const groups: LedgerActionGroup[] = []
    const push = (g: LedgerActionGroup) => {
      if (g.actions.length > 0) groups.push(g)
    }

    // The visit a bono row is for. Its session is given back from there --
    // cancelling or deleting the visit, or undoing a completed one -- which is
    // where return_visit_bono_session and undo_visit already run; the ledger
    // offered no way to do it before and does not grow a second one now. On a
    // receipt it sits with the receipt's documents, before the delete.
    const openVisit = (): LedgerActionGroup => ({
      key: 'visit',
      actions: row.appointmentId ? [{ key: 'visit', label: t('Open visit', 'Abrir cita'), icon: 'calendar', to: `/calendar?appointment=${row.appointmentId}`, dataCy: 'ledger-open-visit' }] : [],
    })

    if (row.paymentId) {
      const paymentId = row.paymentId
      push({
        key: 'correct',
        actions: [
          ...(props.canChangePaymentMethod && row.paymentMethodChangeable
            ? [{ key: 'method', label: t('Change method…', 'Cambiar método…'), icon: 'swap' as const, dataCy: 'payment-change-method', run: () => openMethodModal(paymentId, row.paymentMethod ?? '') }]
            : []),
          ...(props.canChangePaymentMethod && row.paymentAmountCorrectable
            ? [{ key: 'amount', label: t('Correct amount…', 'Corregir importe…'), icon: 'pencil' as const, dataCy: 'payment-correct-amount', run: () => { act.closeMenu?.(); act.correctPaymentAmount(paymentId) } }]
            : []),
          // Same gate as changing the method: both correct a payment already
          // received, and change_payment_date() checks the same two permissions.
          ...(props.canChangePaymentMethod && row.paymentDateChangeable
            ? [{ key: 'date', label: t('Change date…', 'Cambiar fecha…'), icon: 'calendar' as const, dataCy: 'payment-change-date', run: () => openDateModal(paymentId, row.date, row.paymentMethod ?? '', row.paymentAmountCents ?? 0) }]
            : []),
        ],
      })
      // Refunds THIS payment: capped at what came in on it and pre-set to the
      // method it came in on. Removing a payment says it never happened and
      // reopens the receipt; this says it happened and went back.
      // A payment towards a bono is never refundable on its own -- the bono
      // would keep sessions paid for by money that went back -- so its row
      // refunds the bono with it (utils/bonoRefund).
      push({
        key: 'refund',
        actions:
          props.canRefund && (row.paymentRefundableCents ?? 0) > 0
            ? [{ key: 'refund', label: t('Refund…', 'Reembolsar…'), icon: 'refund', amount: money(row.paymentRefundableCents ?? 0), run: () => openPaymentRefundModal(paymentId, row.paymentInvoiceId ?? null, row.paymentRefundableCents ?? 0, row.paymentMethod ?? '') }]
            : props.canRefund && props.bonoRefundPaymentIds?.includes(paymentId)
              ? [{ key: 'refund-bono', label: t('Refund bono…', 'Reembolsar bono…'), icon: 'refund', dataCy: 'payment-refund-bono', run: () => { act.closeMenu?.(); act.refundBono(paymentId) } }]
              : [],
      })
      push({
        key: 'remove',
        danger: true,
        hint: t('Refunds nothing. The receipt reopens if it is no longer fully paid.', 'No reembolsa nada. El recibo se reabre si deja de estar pagado.'),
        actions: props.canDeletePayments && row.paymentDeletable
          ? [{ key: 'remove', label: t('Remove payment', 'Eliminar pago'), icon: 'trash', tone: 'danger', run: () => act.deletePayment({ paymentId, invoiceId: row.paymentInvoiceId ?? null, amountCents: row.paymentAmountCents ?? 0 }) }]
          : [],
      })
    }

    if (row.invoiceId) {
      const invoiceId = row.invoiceId
      const open = row.invoiceOpenCents ?? 0
      push({
        key: 'collect',
        actions:
          props.canTakePayments && !row.voided && !row.isRefund && open > 0
            ? [{ key: 'collect', label: t('Collect', 'Cobrar'), icon: 'collect', amount: money(open), tone: 'primary', run: () => act.takePayment({ invoiceId, amountCents: open }) }]
            : [],
      })
      push({
        key: 'documents',
        actions: [
          { key: 'open', label: t('Open receipt', 'Abrir recibo'), icon: 'open', to: `/billing/${invoiceId}` },
          props.sendResultInvoiceId === invoiceId
            ? { key: 'email', label: props.sendResultMessage, icon: 'mail', textOnly: true }
            : {
                key: 'email',
                label: props.sendingInvoiceId === invoiceId ? t('Sending…', 'Enviando…') : t('Email receipt', 'Enviar recibo por correo'),
                icon: 'mail',
                disabled: props.sendingInvoiceId === invoiceId,
                run: () => act.sendInvoice(invoiceId),
              },
          whatsapp.results.value[invoiceId]
            ? { key: 'whatsapp', label: whatsapp.results.value[invoiceId]!.message, icon: 'mail', textOnly: true, dataCy: 'ledger-whatsapp-result' }
            : {
                key: 'whatsapp',
                label: whatsapp.sendingId.value === invoiceId ? t('Sending…', 'Enviando…') : t('Send receipt by WhatsApp', 'Enviar recibo por WhatsApp'),
                icon: 'mail',
                disabled: !whatsapp.canSend.value || whatsapp.sendingId.value === invoiceId,
                title: whatsapp.reason.value || undefined,
                dataCy: 'ledger-send-whatsapp',
                run: () => whatsapp.send('invoice', invoiceId),
              },
        ],
      })
      push(openVisit())
      push({
        key: 'money',
        actions: [
          ...(props.canWriteOff && !row.voided && open > 0
            ? [{ key: 'writeoff', label: t('Write off', 'Condonar'), icon: 'write-off' as const, amount: money(open), run: () => writeOffInvoice(invoiceId) }]
            : []),
          ...(props.canRefund && !row.isRefund && (row.refundableCents ?? 0) > 0
            ? [{ key: 'refund', label: t('Refund…', 'Reembolsar…'), icon: 'refund' as const, run: () => openRefundModal(invoiceId, row.refundableCents ?? 0) }]
            : []),
        ],
      })
      push({
        key: 'delete',
        danger: true,
        actions: props.canDeleteInvoices ? [{ key: 'delete', label: t('Delete receipt', 'Eliminar recibo'), icon: 'trash', tone: 'danger', run: () => act.deleteInvoice(invoiceId) }] : [],
      })
    }

    if (!row.invoiceId) push(openVisit())

    if (row.kind === 'credit' && props.spendableCreditCents > 0) {
      push({ key: 'credit', actions: [{ key: 'transfer', label: t('Transfer credit', 'Transferir crédito'), icon: 'transfer', run: openTransferCredit }] })
    }

    return groups
  }
  const rowActions = computed(() => Object.fromEntries(rows.value.map((r) => [r.key, actionGroups(r)])))

  // --- Write-off: settles an invoice's remaining balance without collecting
  // money, via the parent (which owns the `invoices` array and the same
  // paidCents->status flip logic used by every other payment path). ---------
  function writeOffInvoice(invoiceId: string) {
    act.closeMenu?.()
    act.writeOffInvoice(invoiceId)
  }

  // --- Refund: opens with the full refundable amount pre-filled (the common
  // case, a full refund), staff can lower it for a partial one. -------------
  // Which receipt or payment RefundDialog is open for.
  const refundDialog = ref<{ invoiceId: string | null; paymentId: string | null; maxCents: number; method: string; receiptGoCardless: boolean } | null>(null)

  // The receipt's own Refund refunds no payment in particular, so it could never
  // send anything back through GoCardless: a direct-debit membership refunded
  // from its receipt was recorded, given its rectificativa, and the patient's
  // bank never saw a cent of it. Only the payment row's Refund went through
  // GoCardless, and nothing on the receipt said so. When GoCardless collected
  // the receipt's money on its own, the receipt's Refund now IS that payment's
  // refund. When the receipt was split with another method, there is no single
  // payment to pick, so the modal says where the GoCardless part is refunded.
  function openRefundModal(invoiceId: string, maxCents: number) {
    const received = props.payments.filter((p) => p.invoice_id === invoiceId && p.amount_cents > 0 && isReceipt(p.method))
    const collected = received.filter((p) => props.gocardlessPaymentIds?.includes(p.id))
    const only = collected.length === 1 && received.length === 1 ? collected[0]! : null
    const onlyRefundable = only ? (rows.value.find((r) => r.paymentId === only.id)?.paymentRefundableCents ?? 0) : 0
    if (only && onlyRefundable > 0) {
      openPaymentRefundModal(only.id, invoiceId, Math.min(maxCents, onlyRefundable), only.method)
      return
    }
    act.closeMenu?.()
    refundDialog.value = { invoiceId, paymentId: null, maxCents, method: defaultMethod.value, receiptGoCardless: collected.length > 0 }
  }

  // Refunding one payment. The method defaults to the one the money arrived on
  // rather than the account default: sending EUR 20 back out by the route it
  // came in is the ordinary case, and it is the whole reason this action exists
  // -- the receipt-level refund can only offer a free choice, which is how
  // "EUR 50 back to card" could be recorded against EUR 20 of card. Still a
  // dropdown, because a card refund genuinely does sometimes go back as cash.
  function openPaymentRefundModal(paymentId: string, invoiceId: string | null, maxCents: number, method: string) {
    act.closeMenu?.()
    refundDialog.value = { invoiceId, paymentId, maxCents, method: method || defaultMethod.value, receiptGoCardless: false }
  }

  // Correcting how a payment came in -- taken as cash, really card. Changes
  // nothing but the method: same amount, same date, same receipt, so the
  // receipt never reopens and a factura issued for it still matches. Offered
  // only for methods on the clinic's own list; a payment on a method since
  // deactivated can still be moved OFF it, but the dropdown will not offer it
  // back.
  // Which payment PaymentMethodDialog is open for.
  const methodDialog = ref<{ paymentId: string; current: string } | null>(null)
  function openMethodModal(paymentId: string, current: string) {
    methodDialog.value = { paymentId, current }
  }
  function saveMethod(method: string) {
    if (methodDialog.value) act.changePaymentMethod({ paymentId: methodDialog.value.paymentId, method })
    methodDialog.value = null
  }

  // Moving a payment recorded on the wrong day to the day it was really made
  // (PaymentDateDialog, which reads what does not move with it). The two date
  // limits are change_payment_date()'s own: not before the payment a refund
  // sends back, not after a refund of it.
  const dateDialog = ref<{ paymentId: string; current: string; method: string; min?: string; max: string } | null>(null)
  function openDateModal(paymentId: string, paidAt: string, method: string, amountCents: number) {
    const current = dateKeyFor(new Date(paidAt))
    const today = dateKeyFor(new Date())
    // A refund: not before the payment it sends back.
    const refundInvoiceId = amountCents < 0 ? props.payments.find((p) => p.id === paymentId)?.invoice_id : null
    const refundOf = refundInvoiceId ? props.invoices.find((i) => i.id === refundInvoiceId)?.refunds_payment_id : null
    const refunded = refundOf ? props.payments.find((p) => p.id === refundOf) : undefined
    const min = refunded ? dateKeyFor(new Date(refunded.paid_at)) : undefined
    // A payment: not after the first refund of it.
    const refundInvoiceIds = new Set(props.invoices.filter((i) => i.refunds_payment_id === paymentId).map((i) => i.id))
    const firstRefund = props.payments
      .filter((p) => p.amount_cents < 0 && p.invoice_id && refundInvoiceIds.has(p.invoice_id))
      .map((p) => dateKeyFor(new Date(p.paid_at)))
      .sort()[0]
    const max = firstRefund && firstRefund < today ? firstRefund : today
    dateDialog.value = { paymentId, current, method, min, max }
  }
  function saveDate(paidOn: string) {
    if (dateDialog.value) act.changePaymentDate({ paymentId: dateDialog.value.paymentId, paidOn })
    dateDialog.value = null
  }

  // What RefundDialog chose, sent on with the receipt or payment it was opened for.
  function saveRefund(payload: { amountCents: number; reason: string; method: string; restock: { productId: string; units: number }[] }) {
    const d = refundDialog.value
    refundDialog.value = null
    if (d) act.refundInvoice({ invoiceId: d.invoiceId, paymentId: d.paymentId, ...payload })
  }

  // --- Transfer credit: moves an amount from this patient's credit ledger to
  // another patient's (e.g. a cancelled package's refund redirected to a
  // family member) -- a linked pair of account_credits rows, mirroring the
  // existing package-sharing search pattern in BillingTab.vue. ---------------
  const transferModalOpen = ref(false)
  function openTransferCredit() {
    act.closeMenu?.()
    transferModalOpen.value = true
  }
  function onCreditTransferred() {
    transferModalOpen.value = false
    act.creditsChanged()
  }

  // --- Statement: a PDF of the whole account, by email. ---
  const statementSending = ref(false)
  const statementMessage = ref('')
  /** Emails it to the patient; whether it went. statementMessage says how it did for 4 s. */
  async function sendStatement(): Promise<boolean> {
    let sent = false
    act.closeMenu?.()
    statementSending.value = true
    statementMessage.value = ''
    try {
      await useStaffFetch(`/api/patients/${props.patientId}/statement/send`, { method: 'POST' })
      statementMessage.value = t('Statement emailed.', 'Extracto enviado por correo.')
      sent = true
    } catch (e: any) {
      statementMessage.value = e?.data?.statusMessage ?? e?.data?.message ?? t('Failed to send statement.', 'No se pudo enviar el extracto.')
    }
    statementSending.value = false
    setTimeout(() => (statementMessage.value = ''), 4000)
    return sent
  }

  return {
    rows,
    entries,
    rowActions,
    methodLabel,
    refundDialog,
    openRefundModal,
    saveRefund,
    methodDialog,
    saveMethod,
    dateDialog,
    saveDate,
    transferModalOpen,
    openTransferCredit,
    onCreditTransferred,
    statementSending,
    statementMessage,
    sendStatement,
  }
}
