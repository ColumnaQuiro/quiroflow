// The rows of a patient's ledger (components/patients/AccountLedger.vue):
// receipts, payments, account credit, bono sessions and shared-bono draws,
// merged into one list, newest first. Pure, so what each row says and offers
// can be tested without the component.
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.
import { isReceipt } from './paymentReceipts'
import { paymentRefundableCents } from './paymentRefund'
import { owedByInvoice, type OwingBono } from './owing'
import { bonoSessionOrdinal, pairBonoVisits, type LedgerPackageSession } from './ledgerBonoVisits'
import { formatMoney } from './money'
import { fullNameOf } from './people'

export interface LedgerSourceInvoice {
  id: string
  invoice_number: string
  status: string
  total_cents: number
  created_at: string
  is_refund: boolean
  refunds_invoice_id: string | null
  refunds_payment_id: string | null
  appointment_id?: string | null
}
export interface LedgerSourcePayment { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; purpose?: string | null; package_purchase_id?: string | null; created_by?: string | null; stripe_payment_intent_id?: string | null; team_members?: { full_name: string | null } | null }
// A visit drawn from a package. Carries no debit or credit -- the money was
// already accounted for when the package was bought -- so it appears in the
// ledger purely so a visit is not silently absent from a patient's history.
// When the visit also has its own receipt, the two are one row: see
// utils/ledgerBonoVisits.
export type LedgerSourceSession = LedgerPackageSession
export interface LedgerSourceCredit { id: string; amount_cents: number; reason: string | null; method: string | null; invoice_id: string | null; payment_id?: string | null; created_at: string; external_reference?: string | null }
// A visit drawn on someone else's bono (shared_bono_draws, 20261205192418):
// on the visit's record it was paid by the owner's money; on the owner's it
// used their money up. other_patient is the other side.
export interface LedgerSharedBonoDraw { invoice_id: string; invoice_number: string; created_at: string; patient_id: string; owner_patient_id: string; package_name: string | null; amount_cents: number; other_patient: { first_name: string; last_name: string | null } | null }

/**
 * What a row is, which picks its icon tile and which filter it falls under.
 * Kept apart from the money columns on purpose: a refund receipt and a refund
 * payment both move money out, but one is a fiscal document and the other is
 * cash leaving the till.
 */
// bonoVisit: a visit's receipt and the bono session it drew, as one row.
export type LedgerKind = 'receipt' | 'refundReceipt' | 'paymentIn' | 'paymentOut' | 'bono' | 'bonoVisit' | 'credit'
export type LedgerStatusTone = 'success' | 'danger' | 'neutral' | 'info'

export interface LedgerRow {
  key: string
  kind: LedgerKind
  ref: string
  date: string
  description: string
  /** Shown beside the ref under the description: the receipt's first item. */
  sub?: string
  debitCents: number
  creditCents: number
  /** Replaces the old Balance column: what state this entry is in, as a pill. */
  statusText: string
  statusTone: LedgerStatusTone
  /** The pill carries a dot only for paid and owed, the two states a desk acts on. */
  statusDot?: boolean
  /** Hover text for the pill, e.g. the receipt a payment settles. */
  statusTitle?: string
  voided: boolean
  invoiceId?: string
  paymentId?: string
  paymentAmountCents?: number
  paymentInvoiceId?: string | null
  invoiceOpenCents?: number
  refundableCents?: number
  paymentRefundableCents?: number
  paymentMethod?: string
  /** Money recorded by hand, so its method is a choice somebody can correct. */
  paymentMethodChangeable?: boolean
  /** Money taken against a receipt, not processor-charged, refunded, a bono or a top-up: what correct_payment_amount() accepts. */
  paymentAmountCorrectable?: boolean
  /** Recorded by hand and not a top-up: what change_payment_date() accepts (it re-checks the processor columns this row does not carry). */
  paymentDateChangeable?: boolean
  isRefund?: boolean
  /** Deliberately moves no money -- renders an em dash in Debit and Credit. */
  noMoneyMoved?: boolean
  /** One short line under the movement, explaining a row that needs it. */
  note?: string
  /** The visit behind a bono row: Open visit, where its session is returned or undone. */
  appointmentId?: string
  /** Which bono the row belongs to, for the "By bono" view: a package_purchase_id, or the bono's name when that is all a row knows. */
  bonoKey?: string
  bonoName?: string
  /** A top-up's account_credits row names the payment that brought the money in: that payment is shown inside it. */
  creditPaymentId?: string
  /** A payment's own facts, for its line inside the receipt it pays. */
  paidAt?: string
  recordedBy?: string
  detail: { label: string; value: string }[]
}

export interface LedgerRowsInput {
  patientId: string
  invoices: LedgerSourceInvoice[]
  payments: LedgerSourcePayment[]
  credits: LedgerSourceCredit[]
  packageSessions: LedgerSourceSession[]
  lineItemDescriptions: Record<string, string[]>
  /** Per receipt, the bono each line draws on, in the same order: pairs a bono visit's receipt with its session. */
  lineItemBonoIds?: Record<string, (string | null)[]>
  /** The patient's bonos: money paid towards one that its sessions have not spent pays no visit (utils/owing bonoMoneyHeldCents). */
  bonos?: OwingBono[]
  /** Visits on a shared bono where this patient had the visit or owns the bono. */
  sharedBonoDraws?: LedgerSharedBonoDraw[]
  /** GoCardless's payment id (PM…) of each payment it collected, by our payment id. */
  gocardlessPaymentRefs?: Record<string, string>
}

/** The words a row is written in: the interface language, the clinic's date format and its payment methods' names. */
export interface LedgerFormat {
  t: (en: string, es: string) => string
  date: (iso: string) => string
  method: (key: string) => string
}

/** An amount with its sign in front: "-12,00 €". */
export function ledgerMoney(cents: number) {
  const amount = formatMoney(Math.abs(cents))
  // formatMoney already carries the symbol, in the Spanish position.
  return `${cents < 0 ? '-' : ''}${amount}`
}

export function buildLedgerRows(input: LedgerRowsInput, format: LedgerFormat): LedgerRow[] {
  const { t, date: formatDate, method: methodLabel } = format
  const money = ledgerMoney
  const owedOnReceipt = owedByInvoice(input.invoices, input.payments, input.bonos ?? [])
  function invoiceRefFor(id: string | null) {
    if (!id) return null
    return input.invoices.find((i) => i.id === id)?.invoice_number ?? '(deleted invoice)'
  }

  /**
   * Who recorded a payment, distinguishing the three things a missing author
   * can mean.
   *
   * A name is a person at the desk. No author but a Stripe payment intent is
   * money that arrived on its own -- autopay on a bono, a membership renewal --
   * which is a real answer, not a gap, and the reason created_by is nullable at
   * all. No author and no Stripe reference is a row written before created_by
   * existed: nothing recorded it at the time and nothing can recover it now, so
   * it says so rather than implying the payment was automatic.
   */
  function recordedBy(p: LedgerSourcePayment): string {
    const name = p.team_members?.full_name
    if (name) return name
    if (p.stripe_payment_intent_id) return t('Automatic (card on file)', 'Automático (tarjeta guardada)')
    if (input.gocardlessPaymentRefs?.[p.id]) return t('Automatic (direct debit)', 'Automático (domiciliación)')
    return t('Not recorded', 'Sin registrar')
  }

  /** "Bono 10 · session 4 of 10": which bono, and which of its sessions. */
  function bonoSessionLabel(ps: LedgerSourceSession): string {
    const name = ps.package_name ?? t('Bono', 'Bono')
    const ordinal = bonoSessionOrdinal(ps)
    return ordinal ? `${name} · ${t(`session ${ordinal.number} of ${ordinal.total}`, `sesión ${ordinal.number} de ${ordinal.total}`)}` : name
  }
  function bonoSessionDetail(ps: LedgerSourceSession, ref: string): { label: string; value: string }[] {
    const ordinal = bonoSessionOrdinal(ps)
    return [
      { label: t('Bono', 'Bono'), value: ps.package_name ?? '—' },
      ...(ordinal ? [{ label: t('Session', 'Sesión'), value: t(`${ordinal.number} of ${ordinal.total}`, `${ordinal.number} de ${ordinal.total}`) }] : []),
      ...(ordinal ? [{ label: t('Left after this visit', 'Quedaban tras esta visita'), value: String(ordinal.left) }] : []),
      { label: t('Value used', 'Valor consumido'), value: money(ps.amount_cents) },
      { label: t('Session record', 'Registro de sesión'), value: ref },
    ]
  }

  function personName(p: { first_name: string; last_name: string | null } | null): string | null {
    return p ? fullNameOf(p) : null
  }

  // Receipts of this patient's that another patient's bono paid for, by receipt.
  const paidByOwnersBono = new Map((input.sharedBonoDraws ?? []).filter((d) => d.patient_id === input.patientId).map((d) => [d.invoice_id, d] as const))
  const paidFromNote = (invoiceId: string): string | undefined => {
    const draw = paidByOwnersBono.get(invoiceId)
    if (!draw) return undefined
    const owner = personName(draw.other_patient)
    return owner ? t(`Paid from ${owner}'s bono.`, `Pagado con el bono de ${owner}.`) : t('Paid from a shared bono.', 'Pagado con un bono compartido.')
  }
  // A bono visit's receipt and its session, paired by the visit. The session
  // is folded into the receipt's row and not listed again; neither changes.
  const pairedSession = pairBonoVisits(input.invoices, input.packageSessions, input.lineItemBonoIds ?? {})
  // PKG refs are numbered over EVERY session, paired or not, so a session
  // keeps the same number whether or not it has a receipt beside it.
  const sessionRefs = new Map(
    [...input.packageSessions]
      .sort((a, b) => new Date(a.used_at).getTime() - new Date(b.used_at).getTime())
      .map((ps, i) => [ps.id, `PKG-${i + 1}`] as const),
  )
  const pairedSessionIds = new Set([...pairedSession.values()].map((ps) => ps.id))

  const invoiceRows: LedgerRow[] = input.invoices.map((inv) => {
    // A receipt marked paid is settled even with no payment rows behind it:
    // that is what a visit covered by a prepaid bono looks like, and what
    // settle_imported_invoices() left across the migrated history. Subtracting
    // payments alone showed the full amount outstanding, in red, on visits the
    // patient had already paid for.
    //
    // An unpaid one owes what owedByInvoice says, not its total less what is
    // allocated to it: imported PracticeHub money names no receipt, so a visit
    // it had paid all but 5,00 of offered "Collect 50,00" and "Write off
    // 50,00" -- and writing that off condoned 45,00 already paid.
    const openCents = inv.status === 'paid' ? 0 : (owedOnReceipt.get(inv.id) ?? 0)
    const items = input.lineItemDescriptions[inv.id] ?? []

    // A refund invoice reads as a credit against the original, not a
    // charge -- same "Ref" lookup already used for a payment's "Applied
    // to" detail line, reused here for the description itself.
    if (inv.is_refund) {
      // The money that went back, which is the receipt's total for a charge
      // refunded -- but not for a bono's unused sessions or money on account
      // (utils/bonoRefund, onAccountShareCents): those correct no charge, so
      // the receipt is 0,00 and the row showed no amount at all.
      const paidOutCents = input.payments.filter((p) => p.invoice_id === inv.id && p.amount_cents < 0).reduce((sum, p) => sum - p.amount_cents, 0)
      const refundedCents = paidOutCents > 0 ? paidOutCents : Math.abs(inv.total_cents)
      // A refund of a payment that never had a receipt -- most imported
      // PracticeHub money -- names the payment instead. Reading
      // refunds_invoice_id alone called every one of those a "deleted receipt".
      const refundedPayment = !inv.refunds_invoice_id && inv.refunds_payment_id ? input.payments.find((p) => p.id === inv.refunds_payment_id) : undefined
      const against = refundedPayment
        ? `${t('payment of', 'pago de')} ${formatDate(refundedPayment.paid_at)}`
        : (invoiceRefFor(inv.refunds_invoice_id) ?? t('deleted receipt', 'recibo eliminado'))
      return {
        key: `invoice-${inv.id}`,
        kind: 'refundReceipt' as const,
        ref: inv.invoice_number,
        date: inv.created_at,
        description: `${t('Refund', 'Reembolso')} — ${against}`,
        debitCents: 0,
        creditCents: refundedCents,
        statusText: t('Rectifying', 'Rectificativa'),
        statusTone: 'info' as const,
        voided: false,
        invoiceId: inv.id,
        isRefund: true,
        detail: items.length > 0 ? items.map((d) => ({ label: t('Item', 'Artículo'), value: d })) : [{ label: t('Items', 'Artículos'), value: '—' }],
      }
    }

    // How much of what's actually been paid on this invoice hasn't already
    // been refunded -- caps both whether the Refund action shows at all and
    // the amount pre-filled into the modal, so staff can't refund money
    // that was never collected or double-refund the same invoice.
    //
    // This counts refunds made against a single PAYMENT too: those set
    // refunds_invoice_id as well as refunds_payment_id precisely so this sum
    // keeps working. Refund EUR 20 against the card payment and the receipt's
    // own refundable total drops by EUR 20 with it.
    //
    // Only money that came in, which is the rule a single payment already
    // followed: a write-off settles a receipt without collecting anything, and
    // a 'credit' row spends a balance paid in (and refundable) elsewhere.
    // Summing every payment let a written-off receipt be refunded in cash --
    // money out of the till for a debt that was forgiven, not paid.
    const alreadyRefunded = input.invoices
      .filter((r) => r.is_refund && r.refunds_invoice_id === inv.id)
      .reduce((sum, r) => sum + Math.abs(r.total_cents), 0)
    const receivedForInvoice = input.payments
      .filter((p) => p.invoice_id === inv.id && isReceipt(p.method))
      .reduce((sum, p) => sum + p.amount_cents, 0)
    const refundableCents = inv.status === 'void' ? 0 : Math.max(0, receivedForInvoice - alreadyRefunded)

    // A negative total_cents invoice that isn't flagged is_refund happens
    // for imported data (e.g. a PracticeHub refund record) rather than one
    // created through the app's own refund flow above -- same shape, just
    // missing the flag. Split by sign the same way, or it falls through as
    // a negative debitCents that the template hides (debitCents > 0 only).
    const isUnflaggedRefund = inv.total_cents < 0

    const voided = inv.status === 'void'
    const status: Pick<LedgerRow, 'statusText' | 'statusTone' | 'statusDot'> = voided
      ? { statusText: t('Void', 'Anulado'), statusTone: 'neutral' }
      : isUnflaggedRefund
        ? { statusText: t('Refund', 'Reembolso'), statusTone: 'info' }
        : openCents > 0
          ? { statusText: `${t('Unpaid', 'Pendiente')} ${money(openCents)}`, statusTone: 'danger', statusDot: true }
          : { statusText: t('Paid', 'Pagado'), statusTone: 'success', statusDot: true }

    const itemDetail = items.length > 0 ? items.map((d) => ({ label: t('Item', 'Artículo'), value: d })) : [{ label: t('Items', 'Artículos'), value: '—' }]

    // One row for the visit: the receipt's number, money, status and every
    // action it had, under the bono's name, with the session's facts in its
    // detail. Pairing only ever takes a receipt that is not void and not a
    // refund, so none of those branches above reaches here.
    const session = pairedSession.get(inv.id)
    if (session) {
      const drawnFromBono = inv.status === 'paid' && !input.payments.some((p) => p.invoice_id === inv.id)
      return {
        key: `invoice-${inv.id}`,
        kind: 'bonoVisit' as const,
        ref: inv.invoice_number,
        date: inv.created_at,
        description: t('Bono session', 'Sesión de bono'),
        sub: bonoSessionLabel(session),
        debitCents: Math.max(inv.total_cents, 0),
        creditCents: 0,
        ...status,
        // Paid with no payment against it: the bono's prepayment covered it.
        note: paidFromNote(inv.id) ?? (drawnFromBono ? t('Paid from the bono.', 'Pagado con el bono.') : undefined),
        voided: false,
        invoiceId: inv.id,
        invoiceOpenCents: openCents,
        refundableCents,
        appointmentId: session.appointment_id ?? undefined,
        bonoKey: session.package_purchase_id ?? (session.package_name ? `name:${session.package_name}` : undefined),
        bonoName: session.package_name ?? undefined,
        detail: [...itemDetail, ...bonoSessionDetail(session, sessionRefs.get(session.id) ?? '')],
      }
    }

    return {
      key: `invoice-${inv.id}`,
      kind: isUnflaggedRefund ? ('refundReceipt' as const) : ('receipt' as const),
      ref: inv.invoice_number,
      date: inv.created_at,
      description: voided ? t('Receipt (void)', 'Recibo (anulado)') : isUnflaggedRefund ? t('Receipt (refund)', 'Recibo (reembolso)') : t('Receipt', 'Recibo'),
      sub: items[0],
      note: paidFromNote(inv.id),
      debitCents: voided ? 0 : Math.max(inv.total_cents, 0),
      creditCents: voided ? 0 : Math.max(-inv.total_cents, 0),
      ...status,
      voided,
      invoiceId: inv.id,
      invoiceOpenCents: inv.status === 'void' ? 0 : openCents,
      refundableCents,
      detail: items.length > 0 ? items.map((d) => ({ label: t('Item', 'Artículo'), value: d })) : [{ label: t('Items', 'Artículos'), value: '—' }],
    }
  })

  // What can still go back out on ONE payment -- utils/paymentRefund, which
  // createRefund re-derives on the write, so the two cannot disagree. A
  // payment an account_credits row names is a top-up, and stays unrefundable
  // here: its credit row would outlive the refund and stay spendable.
  const creditPaymentIds = new Set(input.credits.map((c) => c.payment_id).filter((id): id is string => !!id))
  function paymentRefundableCentsFor(p: LedgerSourcePayment): number {
    return paymentRefundableCents(p, input.invoices, input.payments, creditPaymentIds)
  }

  // Same rule as usePatientFinancialSummary, unconditionally now: a 'credit'
  // payment is never money, void invoice or not, because most of what it pays
  // for (a bono, a membership) raises no invoice at all to be void or
  // otherwise -- see that composable for why the narrower, invoice-only
  // version of this rule still let a credit-method payment inflate the
  // running balance whenever the credit being spent was never its own
  // account_credits row (one patient, EUR 240, 24 Sep 2026). Leaving the
  // payment in the Credit column here shows a credit line with nothing
  // facing it and a running balance that disagrees with the summary strip;
  // what actually happened is still visible, on its own account_credits row
  // a few lines below ("Applied to ..."), which this filter does not touch.
  const countablePayments = input.payments.filter((p) => p.method !== 'credit')

  const paymentRows: LedgerRow[] = countablePayments.map((p) => ({
    key: `payment-${p.id}`,
    kind: p.amount_cents < 0 ? ('paymentOut' as const) : ('paymentIn' as const),
    ref: '',
    // A direct debit names GoCardless's payment id (PM…) under its
    // description: the handle GoCardless's dashboard and support know the
    // collection by. Not in Ref, which numbers every payment PAY-n.
    note: input.gocardlessPaymentRefs?.[p.id] ? `GoCardless ${input.gocardlessPaymentRefs[p.id]}` : undefined,
    paymentId: p.id,
    paymentAmountCents: p.amount_cents,
    // Deliberately NOT `invoiceId`: that field gates the invoice action block
    // below, and a payment row offering "Delete invoice" would delete the
    // wrong thing entirely.
    paymentInvoiceId: p.invoice_id,
    paymentRefundableCents: paymentRefundableCentsFor(p),
    paymentMethod: p.method,
    // Not a Stripe charge (that was card, as a matter of fact) and not credit
    // or a write-off (not money at all). The payments_method_change trigger
    // refuses the same three; this only keeps the button off rows it would
    // refuse.
    paymentMethodChangeable: !p.stripe_payment_intent_id && p.method !== 'credit' && p.method !== 'write_off',
    // The same refusals correct_payment_amount() makes, so the button is only
    // on rows it would accept. A bono payment or a top-up keeps books of its
    // own that a changed amount would leave behind; a refunded payment is
    // already corrected by its refund's rectificativa.
    paymentAmountCorrectable:
      !!p.invoice_id &&
      !p.package_purchase_id &&
      !p.stripe_payment_intent_id &&
      p.method !== 'credit' &&
      p.method !== 'write_off' &&
      p.amount_cents > 0 &&
      !creditPaymentIds.has(p.id) &&
      !input.invoices.some((i) => i.refunds_payment_id === p.id),
    // A processor dated a Stripe or GoCardless charge itself, and a top-up's
    // account_credits row keeps its own date: change_payment_date() refuses
    // those, so the action is not offered on them.
    paymentDateChangeable: !p.stripe_payment_intent_id && !input.gocardlessPaymentRefs?.[p.id] && p.method !== 'credit' && !creditPaymentIds.has(p.id),
    date: p.paid_at,
    // Negative only for the payments row createRefund() inserts alongside a
    // refund invoice, so this money goes back out belongs in Debit like any
    // other outgoing entry -- a plain Credit column can't show a negative
    // value at all (see the row.creditCents > 0 guard below), which is what
    // made this row render with no amount before this handled the sign.
    // The method's name, not its key: rows used to read "Payment — write_off".
    // What the money was for, not how it came in: the method has its own
    // column now. A payment that pays a receipt is shown inside that
    // receipt's row and only stands alone when its receipt is gone.
    description:
      p.amount_cents < 0
        ? t('Refund payment', 'Pago de reembolso')
        : p.invoice_id
          ? t('Payment', 'Pago')
          : p.package_purchase_id
            ? t('Bono payment', 'Pago del bono')
            : t('Payment on account', 'Pago a cuenta'),
    paidAt: p.paid_at,
    recordedBy: recordedBy(p),
    bonoKey: p.package_purchase_id ?? undefined,
    bonoName: p.package_purchase_id ? (input.packageSessions.find((ps) => ps.package_purchase_id === p.package_purchase_id)?.package_name ?? undefined) : undefined,
    debitCents: p.amount_cents < 0 ? -p.amount_cents : 0,
    creditCents: p.amount_cents > 0 ? p.amount_cents : 0,
    // Which receipt it settles stays OUT of the pill's text and in its hover
    // title: rows are found by their receipt number, and a payment row
    // carrying the same number would be found first.
    ...(p.amount_cents < 0
      ? { statusText: t('Refunded', 'Devuelto'), statusTone: 'neutral' as const }
      : p.invoice_id
        ? { statusText: t('Applied', 'Aplicado'), statusTone: 'neutral' as const, statusTitle: `${t('Applied to', 'Aplicado a')} ${invoiceRefFor(p.invoice_id)}` }
        : p.package_purchase_id
          ? { statusText: t('Bono', 'Bono'), statusTone: 'neutral' as const }
          : { statusText: t('On account', 'A cuenta'), statusTone: 'neutral' as const }),
    voided: false,
    detail: [
      { label: t('Method', 'Método'), value: methodLabel(p.method) },
      { label: t('Applied to', 'Aplicado a'), value: invoiceRefFor(p.invoice_id) ?? '—' },
      // Shown for every payment, including the ones with no author, because
      // "Automatic" and "not recorded" are different answers and a row that
      // simply omits the line can't tell them apart. Rows written before
      // created_by existed are the honest third case: nothing recorded it.
      { label: t('Recorded by', 'Registrado por'), value: recordedBy(p) },
      // The collection as GoCardless names it, which is what its dashboard
      // and support search by.
      ...(input.gocardlessPaymentRefs?.[p.id] ? [{ label: t('GoCardless payment', 'Cobro de GoCardless'), value: input.gocardlessPaymentRefs[p.id]! }] : []),
    ],
  }))

  const sessionRows: LedgerRow[] = input.packageSessions.filter((ps) => !pairedSessionIds.has(ps.id)).map((ps) => ({
    key: `pkgsession-${ps.id}`,
    kind: 'bono' as const,
    ref: sessionRefs.get(ps.id) ?? '',
    appointmentId: ps.appointment_id ?? undefined,
    bonoKey: ps.package_purchase_id ?? (ps.package_name ? `name:${ps.package_name}` : undefined),
    bonoName: ps.package_name ?? undefined,
    date: ps.used_at,
    description: ps.package_name
      ? `${t('Visit from', 'Visita del bono')} ${ps.package_name}`
      : t('Visit from a bono', 'Visita de un bono'),
    // Zero on both sides on purpose: this is a record of consumption, not a
    // charge. Showing it as a debit would bill the patient twice for a visit
    // their package already covered.
    debitCents: 0,
    creditCents: 0,
    statusText: `${money(ps.amount_cents)} ${t('from bono', 'del bono')}`,
    statusTone: 'info' as const,
    voided: false,
    // Em dashes rather than blanks in Debit and Credit, plus a note: this
    // row moves no money, and a blank cell reads as "not filled in yet"
    // rather than "deliberately nothing".
    noMoneyMoved: true,
    note: t('Paid when the bono was bought.', 'Pagado al comprar el bono.'),
    detail: [
      { label: t('Bono', 'Bono'), value: ps.package_name ?? '—' },
      { label: t('Value used', 'Valor consumido'), value: money(ps.amount_cents) },
      // "Cobrado" is collected; this row is what was billed, which is facturado.
      { label: t('Charged', 'Facturado'), value: t('Nothing. The bono already covered it.', 'Nada: ya lo cubría el bono.') },
    ],
  }))

  // A relative's visit paid out of this patient's bono: their money, used up
  // on somebody else's receipt. A debit here, which is what keeps the money
  // they paid for the bono from reading as credit of their own.
  const sharedOutRows: LedgerRow[] = (input.sharedBonoDraws ?? [])
    .filter((d) => d.owner_patient_id === input.patientId && d.patient_id !== input.patientId)
    .map((d) => {
      const who = personName(d.other_patient)
      return {
        key: `shared-bono-${d.invoice_id}`,
        kind: 'bono' as const,
        ref: d.invoice_number,
        date: d.created_at,
        description: who ? t(`Bono session used by ${who}`, `Sesión del bono usada por ${who}`) : t('Bono session used by a family member', 'Sesión del bono usada por un familiar'),
        sub: d.package_name ?? undefined,
        bonoKey: d.package_name ? `name:${d.package_name}` : undefined,
        bonoName: d.package_name ?? undefined,
        debitCents: d.amount_cents,
        creditCents: 0,
        statusText: t('Shared bono', 'Bono compartido'),
        statusTone: 'info' as const,
        voided: false,
        detail: [
          { label: t('Bono', 'Bono'), value: d.package_name ?? '—' },
          { label: t('Receipt', 'Recibo'), value: d.invoice_number },
          ...(who ? [{ label: t('Visit of', 'Visita de'), value: who }] : []),
          { label: t('Value used', 'Valor consumido'), value: money(d.amount_cents) },
        ],
      }
    })

  // Credit-ledger rows show a running balance of that sub-ledger only --
  // labeled precisely so it isn't mistaken for PH's per-event remaining
  // amount (we have no allocation table tracking which top-up funded which
  // later spend).
  //
  // A 'bono-cutover-' row is not credit at all: it adjusts the BALANCE for
  // value the sessions counter already carries (usePatientFinancialSummary's
  // cutoverAdjustmentCents), and creditLedgerCents leaves it out. Run into
  // the credit figure, a negative one showed an owner "-416,00 € de crédito"
  // in red, so it reads as the adjustment it is and stays out of the running
  // figure, as it does out of what can be spent.
  let creditRunning = 0
  const creditRows: LedgerRow[] = input.credits.map((c) => {
    const isBalanceAdjustment = !!c.external_reference?.startsWith('bono-cutover-')
    if (!isBalanceAdjustment) creditRunning += c.amount_cents
    return {
      key: `credit-${c.id}`,
      kind: 'credit' as const,
      ref: '',
      date: c.created_at,
      creditPaymentId: c.payment_id ?? undefined,
      description: c.reason ?? t('Account credit', 'Crédito en cuenta'),
      debitCents: c.amount_cents < 0 ? -c.amount_cents : 0,
      creditCents: c.amount_cents > 0 ? c.amount_cents : 0,
      ...(isBalanceAdjustment
        ? { statusText: t('Balance adjustment', 'Ajuste de saldo'), statusTone: 'neutral' as const }
        : {
            statusText: `${money(creditRunning)} ${t('in credit', 'de crédito')}`,
            statusTone: creditRunning < 0 ? ('danger' as const) : ('info' as const),
          }),
      voided: false,
      detail: [
        ...(c.method ? [{ label: t('Method', 'Método'), value: methodLabel(c.method) }] : []),
        ...(c.invoice_id ? [{ label: t('Linked receipt', 'Recibo vinculado'), value: invoiceRefFor(c.invoice_id) ?? '—' }] : []),
      ],
    }
  })

  // Payments/credits don't carry their own reference number -- assign one
  // per kind in chronological order (oldest = 1) before sorting the merged
  // list newest-first for display.
  const withSyntheticRefs = (list: LedgerRow[], prefix: string) =>
    [...list]
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .map((row, i) => ({ ...row, ref: `${prefix}-${i + 1}` }))

  const allRows = [...invoiceRows, ...withSyntheticRefs(paymentRows, 'PAY'), ...withSyntheticRefs(creditRows, 'CR'), ...sessionRows, ...sharedOutRows]
  return allRows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
}
