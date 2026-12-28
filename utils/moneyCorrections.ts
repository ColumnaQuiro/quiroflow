// What a patient's payments, bonos and facturas say when one of them has to
// be corrected («Regalar bono», «Cambiar por otro bono», «Anular factura»,
// «Corregir importe»). The web's Dinero tab and the app's Pagos ask the same
// questions in the same words, so both read them from here.
//
// Relative imports, not ~/: utils/ is auto-imported by mobile/ too.
import type { FacturaAnnulQuestion, FacturaRow } from '../types/patientFacturas'
import { paidWithPhrase } from './corrections'
import { facturaCurrent, facturaRoot } from './facturaOutstanding'
import { formatMoney } from './money'
import { isReceipt } from './paymentReceipts'
import { paymentRefundableCents, refundedAgainstPaymentCents, type RefundInvoice } from './paymentRefund'

type T = (en: string, es: string) => string

export interface MoneyPayment {
  id: string
  invoice_id: string | null
  amount_cents: number
  method: string
  paid_at: string
  package_purchase_id: string | null
  purpose?: string | null
  stripe_payment_intent_id?: string | null
  /** Charged through Stripe or GoCardless, whatever the reference it left. */
  processor?: boolean
}

/** The ledger a correction is worked out from. */
export interface MoneyLedger {
  invoices: RefundInvoice[]
  /** This patient's. */
  payments: MoneyPayment[]
  /** Payments that are a top-up: an account_credits row names them. */
  creditPaymentIds: ReadonlySet<string>
  gocardlessPaymentIds: readonly string[]
  facturas: FacturaRow[]
}

/** The words a sentence about a payment needs from the screen it is on. */
export interface MoneyWords {
  t: T
  methodName: (key: string) => string
  formatShortDate: (iso: string) => string
  formatShortDateYear: (iso: string) => string
}

/** Charged by Stripe or GoCardless: it did happen, so it can only be given back. */
export function takenByProcessor(p: MoneyPayment, ledger: Pick<MoneyLedger, 'gocardlessPaymentIds'>): boolean {
  return !!p.processor || !!p.stripe_payment_intent_id || ledger.gocardlessPaymentIds.includes(p.id)
}

const refundedOf = (paymentId: string, ledger: MoneyLedger) => refundedAgainstPaymentCents(paymentId, ledger.invoices, ledger.payments)

/** What is known of the money on a bono: received and not given back, and credit spent on it. */
export function bonoMoneyOf(linkedPayments: MoneyPayment[], ledger: MoneyLedger) {
  const paid = linkedPayments.filter((x) => x.amount_cents > 0)
  const real = paid.filter((x) => isReceipt(x.method)).map((x) => ({ x, left: x.amount_cents - refundedOf(x.id, ledger) }))
  return {
    real,
    standing: real.filter((r) => r.left > 0),
    cents: real.reduce((sum, r) => sum + Math.max(0, r.left), 0),
    creditCents: paid.filter((x) => x.method === 'credit').reduce((sum, x) => sum + x.amount_cents, 0),
  }
}
export type BonoMoney = ReturnType<typeof bonoMoneyOf>

/** What «Regalar bono» asks about the money on it; null when there is none left to explain. */
export function giftBonoPayment(money: BonoMoney, ledger: MoneyLedger, { t, methodName, formatShortDate }: MoneyWords) {
  const { real, standing, cents } = money
  if (!standing.length) return null
  const facturaNumbers = standing.flatMap(({ x }) => {
    const f = ledger.facturas.find((y) => y.payment_id === x.id && y.kind !== 'rectificativa' && !y.annulled_at)
    return f ? [facturaCurrent(f, ledger.facturas).number] : []
  })
  const first = standing[0]!.x
  const how = paidWithPhrase(first.method, methodName(first.method), t)
  return {
    cents,
    count: standing.length,
    method: first.method,
    facturaNumbers,
    notMadePossible: real.every((r) => r.left === r.x.amount_cents && !takenByProcessor(r.x, ledger)),
    text:
      standing.length === 1
        ? t(
            `It has a payment of ${formatMoney(cents)} ${how} from ${formatShortDate(first.paid_at)}. What happened to it?`,
            `Tiene un pago de ${formatMoney(cents)} ${how} del ${formatShortDate(first.paid_at)}. ¿Qué ha pasado con él?`,
          )
        : t(`It has ${standing.length} payments, ${formatMoney(cents)} in all. What happened to them?`, `Tiene ${standing.length} pagos, ${formatMoney(cents)} en total. ¿Qué ha pasado con ellos?`),
  }
}

/** Under the bono's name once it is paid: when and how, or who gifted it. */
export function bonoPaidLine(bono: { gifted_at?: string | null; gifted_by_name?: string | null }, money: BonoMoney, { t, methodName, formatShortDateYear }: MoneyWords): string {
  if (bono.gifted_at) {
    const on = formatShortDateYear(bono.gifted_at)
    return bono.gifted_by_name ? t(`Gifted on ${on} by ${bono.gifted_by_name}`, `Regalado el ${on} por ${bono.gifted_by_name}`) : t(`Gifted on ${on}`, `Regalado el ${on}`)
  }
  const paid = [...money.real].sort((a, b) => b.x.paid_at.localeCompare(a.x.paid_at))
  const last = paid[0]?.x
  if (!last) return t('Paid', 'Pagado')
  const on = formatShortDateYear(last.paid_at)
  const how = paid.every((r) => r.x.method === last.method) ? paidWithPhrase(last.method, methodName(last.method), t) : ''
  return how ? t(`Paid on ${on}, ${how}`, `Pagado el ${on}, ${how}`) : t(`Paid on ${on}`, `Pagado el ${on}`)
}

/** The payment behind a factura and what may be answered about it; null when nothing can be. */
export function facturaAnnulQuestionOf(f: FacturaRow, ledger: MoneyLedger): FacturaAnnulQuestion | null {
  const pay = ledger.payments.find((p) => p.id === facturaRoot(f, ledger.facturas).payment_id)
  if (!pay) return null
  const refunded = refundedOf(pay.id, ledger)
  const refundableCents = pay.package_purchase_id ? pay.amount_cents - refunded : paymentRefundableCents(pay, ledger.invoices, ledger.payments, ledger.creditPaymentIds)
  const notMadePossible = !takenByProcessor(pay, ledger) && refunded === 0
  if (!notMadePossible && refundableCents <= 0) return null
  return { pay, refundableCents, notMadePossible }
}

/**
 * The same refusals correct_payment_amount() makes, so the action is only on
 * payments it would accept. A top-up keeps books of its own that a changed
 * amount would leave behind; a refunded payment is already corrected by its
 * refund's rectificativa.
 */
export function paymentAmountCorrectable(p: Omit<MoneyPayment, 'paid_at' | 'package_purchase_id'> & { package_purchase_id?: string | null }, ledger: { creditPaymentIds: ReadonlySet<string>; invoices: { refunds_payment_id: string | null }[] }): boolean {
  return (
    (!!p.invoice_id || !!p.package_purchase_id) &&
    !p.processor &&
    !p.stripe_payment_intent_id &&
    p.method !== 'credit' &&
    p.method !== 'write_off' &&
    p.amount_cents > 0 &&
    !ledger.creditPaymentIds.has(p.id) &&
    !ledger.invoices.some((i) => i.refunds_payment_id === p.id)
  )
}

/** What the screen says once an amount is corrected, and whether it needs reading twice. */
export function amountCorrectedText(amountCents: number, rectificativa: string | null, reopenedReceipt: string | null, t: T): string {
  const done = rectificativa
    ? t(`Amount corrected to ${formatMoney(amountCents)}; rectifying factura ${rectificativa} issued.`, `Importe corregido a ${formatMoney(amountCents)}; emitida la factura rectificativa ${rectificativa}.`)
    : t(`Amount corrected to ${formatMoney(amountCents)}.`, `Importe corregido a ${formatMoney(amountCents)}.`)
  // A payment corrected down can leave its receipt short -- the visit was
  // charged at 50 and 40 came in. Said here, because the receipt reopening is
  // the database's doing and nothing else on screen points at it.
  return reopenedReceipt ? `${done} ${t(`${reopenedReceipt} is no longer fully paid: collect the rest or write it off.`, `${reopenedReceipt} ya no está pagado del todo: cobra el resto o condónalo.`)}` : done
}
