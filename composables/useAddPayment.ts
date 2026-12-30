// «Añadir un pago» from a visit that is already done: money the desk took and
// forgot to write down, added where they look for it instead of from the
// patient's record › Dinero (canvas "Cita: añadir un pago", 30 Dec 2026).
//
// It asks what the money was for -- this visit while it is unpaid, a bono that
// still owes, or credit on account -- and dates it on the VISIT's day, since a
// payment added to a past visit is one that came in then. Each kind is written
// by the function that already writes it elsewhere, so a payment added here is
// the same rows and the same factura as one taken on the Billing tab.
//
// Web and app draw their own form over this. Relative imports, not ~/: the
// staff app auto-imports this directory.
import { centsToInput, parseEurosToCents } from '../utils/appointmentTypes'
import { recordBonoPayment } from '../utils/bonoSale'
import { bonoCollectPrefillCents, installmentBeingPaid } from '../utils/bonoInstallments'
import { closedCashDays } from '../utils/closedCashDays'
import { formatMoney } from '../utils/money'
import { recordOnAccountPayment } from '../utils/onAccountPayment'
import { backdatedPaidAt, futurePaymentDateMessage, isFuturePaymentDate, todayPaymentDate } from '../utils/paymentDate'
import { isReceipt } from '../utils/paymentReceipts'
import { uiLocaleTag } from '../utils/uiLanguage'
import type { VisitMoneyResult } from './useVisitCharging'

export interface AddPaymentTarget {
  /** 'visit', 'account', or the bono's id. */
  id: string
  title: string
  note: string
  /** What is owed on it; 0 for credit on account, which owes nothing. */
  owedCents: number
  prefillCents: number
}
/** A payment that belongs with the visit without being on its receipt. */
export interface VisitDayPayment {
  id: string
  title: string
  method: string
  paidAt: string
  amountCents: number
}

interface DayPaymentRow {
  id: string
  amount_cents: number
  method: string
  paid_at: string
  purpose: string | null
  package_purchases: { package_name: string } | null
}

export function useAddPayment(ctx: {
  patientId: () => string
  accountId: () => string | null | undefined
  teamMemberId: () => string | null | undefined
  visit: () => { status: string; starts_at: string }
  /** Charged in this window: done, whatever the visit's row still says. */
  charged: () => boolean
  /** This person may take payments here, and the visit's charge has been read. */
  allowed: () => boolean
  /** What this visit still owes in money; 0 once it is settled. */
  visitDueCents: () => number
  payVisit: (amountCents: number, method: string, paidAt?: string) => Promise<VisitMoneyResult>
  onRecorded: () => void
}) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { preference: lang } = useLang()
  const { issueFactura } = useFacturas()
  const { methods, ensureLoaded, defaultMethod, labelFor } = usePaymentMethods()
  const { owingPackages, creditLedgerCents, refresh: refreshMoney } = usePatientFinancialSummary(ctx.patientId, { manual: true })

  const open = ref(false)
  const targetId = ref('')
  const amount = ref('')
  const method = ref('cash')
  const date = ref('')
  const saving = ref(false)
  const error = ref('')

  const dayLabel = (day: string | Date) =>
    new Date(typeof day === 'string' && day.length === 10 ? `${day}T12:00:00` : day)
      .toLocaleDateString(uiLocaleTag(lang.value), { day: 'numeric', month: 'short' })
      .replace(/\./g, '')

  const targets = computed<AddPaymentTarget[]>(() => {
    const due = ctx.visitDueCents()
    const left = (cents: number) => t(`${formatMoney(cents)} left to pay`, `Faltan ${formatMoney(cents)} por pagar`)
    return [
      ...(due > 0 ? [{ id: 'visit', title: t('This visit', 'Esta visita'), note: left(due), owedCents: due, prefillCents: due }] : []),
      ...owingPackages.value.map((p) => ({
        id: p.id,
        title: p.package_name,
        note: left(p.owedCents),
        owedCents: p.owedCents,
        prefillCents: bonoCollectPrefillCents({ plan: p.plan, priceCents: p.price_cents, owedCents: p.owedCents, dueCents: p.dueCents ?? 0 }),
      })),
      { id: 'account', title: t('Credit on account', 'Saldo a favor'), note: t('To use later on', 'Para usarlo más adelante'), owedCents: 0, prefillCents: 0 },
    ]
  })
  const target = computed(() => targets.value.find((o) => o.id === targetId.value) ?? null)

  function pick(id: string) {
    targetId.value = id
    error.value = ''
    const cents = target.value?.prefillCents ?? 0
    amount.value = cents > 0 ? centsToInput(cents) : ''
  }

  async function start() {
    error.value = ''
    // The visit's own day; a visit seen before its time today is today's.
    const day = todayPaymentDate(new Date(ctx.visit().starts_at))
    date.value = isFuturePaymentDate(day) ? todayPaymentDate() : day
    open.value = true
    pick(targets.value[0]!.id)
    // What each bono owes, and the clinic's methods, may not be read yet.
    // What was picked or typed meanwhile stays.
    const opened = targetId.value
    const openedAmount = amount.value
    const openedMethod = method.value
    await Promise.all([refreshMoney(), ensureLoaded()])
    if (method.value === openedMethod) method.value = defaultMethod.value
    if (targetId.value === opened && amount.value === openedAmount && targets.value[0]) pick(targets.value[0].id)
  }
  function cancel() {
    if (saving.value) return
    open.value = false
    error.value = ''
  }

  const amountCents = computed(() => {
    const cents = parseEurosToCents(String(amount.value))
    return cents == null || Number.isNaN(cents) || cents < 0 ? 0 : cents
  })
  const canSave = computed(() => !!target.value && amountCents.value > 0 && !!date.value && !saving.value)

  /** What saving leaves: what is still owed, or what goes to credit, and the day it counts on. */
  const outcome = computed(() => {
    const to = target.value
    if (!to || !amountCents.value || !date.value || isFuturePaymentDate(date.value)) return ''
    const rest = to.owedCents - amountCents.value
    const day = dayLabel(date.value)
    const counts = date.value === todayPaymentDate() ? t('It counts in today’s takings.', 'Cuenta en la caja de hoy.') : t(`It counts in the takings of ${day}.`, `Cuenta en la caja del ${day}.`)
    const leaves =
      to.id === 'account'
        ? t('It stays as the patient’s credit.', 'Queda como saldo del paciente.')
        : rest > 0
          ? t(`${formatMoney(rest)} will be left to pay.`, `Quedarán ${formatMoney(rest)} por pagar.`)
          : rest < 0
            ? t(`It is paid off, and ${formatMoney(-rest)} goes to their credit.`, `Queda pagado y ${formatMoney(-rest)} van a saldo a favor.`)
            : t('It is paid off.', 'Queda pagado.')
    return `${leaves} ${counts}`
  })

  // Cash dated on a day whose drawer was already counted: it goes in, and the
  // close keeps its figures, as when a payment's date is changed.
  const closedCash = ref('')
  watch([open, date, method], async () => {
    const day = date.value
    const accountId = ctx.accountId()
    closedCash.value = ''
    if (!open.value || method.value !== 'cash' || !day || !accountId || isFuturePaymentDate(day)) return
    const closed = await closedCashDays(supabase, accountId, [day])
    if (date.value !== day || method.value !== 'cash' || !closed.length) return
    const label = dayLabel(day)
    closedCash.value = t(
      `The cash for ${label} was already counted and closed. That close keeps its figures, so the day will no longer match it.`,
      `La caja del ${label} ya se contó y se cerró. Ese cierre conserva sus cifras, así que el día dejará de cuadrar con él.`,
    )
  })

  /** Records it. True when all of it went in; `error` says what did not. */
  async function save(): Promise<boolean> {
    const to = target.value
    if (!to || !canSave.value) return false
    if (isFuturePaymentDate(date.value)) {
      error.value = futurePaymentDateMessage(t)
      return false
    }
    const accountId = ctx.accountId()
    if (!accountId) return false
    const cents = amountCents.value
    const paidAt = backdatedPaidAt(date.value)
    error.value = ''
    saving.value = true
    let recorded = false
    let problem: string | null = null
    try {
      if (to.id === 'visit') ({ recorded, problem } = await ctx.payVisit(cents, method.value, paidAt))
      else if (to.id === 'account') ({ recorded, problem } = await keepOnAccount(accountId, cents, paidAt))
      else ({ recorded, problem } = await payBono(accountId, to, cents, paidAt))
    } finally {
      saving.value = false
    }
    if (problem) error.value = problem
    if (recorded) {
      hasAdded.value = true
      await Promise.all([refreshMoney(), loadDayPayments()])
      // Recorded, whatever else went wrong: left filled in, the same money
      // would be one press away from going in twice.
      amount.value = ''
      if (!problem) open.value = false
      ctx.onRecorded()
    }
    return recorded && !problem
  }

  async function keepOnAccount(accountId: string, cents: number, paidAt?: string): Promise<VisitMoneyResult> {
    const { paymentId, problem } = await recordOnAccountPayment(supabase, { issueFactura, t }, {
      accountId,
      patientId: ctx.patientId(),
      teamMemberId: ctx.teamMemberId() ?? null,
      amountCents: cents,
      method: method.value,
      paidAt,
    })
    if (paymentId) added.value.push(paymentId)
    return { recorded: !!paymentId, problem }
  }

  async function payBono(accountId: string, to: AddPaymentTarget, cents: number, paidAt?: string): Promise<VisitMoneyResult> {
    // Again from the database: it may have been paid on another screen since
    // this form opened (as PatientsBonoCollectPanel).
    await refreshMoney()
    const bono = owingPackages.value.find((p) => p.id === to.id)
    const owed = bono?.owedCents ?? 0
    if (!bono || owed < to.owedCents) {
      return {
        recorded: false,
        problem: t(`This bono changed while you had it open: ${formatMoney(owed)} is left to pay. Nothing was recorded.`, `Este bono ha cambiado mientras lo tenías abierto: quedan ${formatMoney(owed)} por pagar. No se ha registrado nada.`),
      }
    }
    // Never more on the bono than it owes: the rest is the patient's credit,
    // as on a receipt (utils/paymentExcess).
    const onBono = Math.min(cents, owed)
    const refused = await recordBonoPayment(supabase, { issueFactura, t }, {
      accountId,
      patientId: ctx.patientId(),
      teamMemberId: ctx.teamMemberId() ?? null,
      packagePurchaseId: bono.id,
      amountCents: onBono,
      method: method.value,
      description: bono.package_name,
      bono: { priceCents: bono.price_cents, sessionsTotal: bono.sessions_total, installment: installmentBeingPaid(bono.plan, bono.price_cents - owed, onBono) },
      creditLedgerCents: creditLedgerCents.value,
      paidAt,
    })
    // Never paid with credit here, so a refusal means nothing was written.
    if (refused) return { recorded: false, problem: refused }
    if (cents === onBono) return { recorded: true, problem: null }
    const rest = await keepOnAccount(accountId, cents - onBono, paidAt)
    return {
      recorded: true,
      problem: rest.recorded
        ? rest.problem
        : t(`${formatMoney(onBono)} went on the bono, but the other ${formatMoney(cents - onBono)} could not be recorded.`, `${formatMoney(onBono)} se han registrado en el bono, pero los otros ${formatMoney(cents - onBono)} no.`) + (rest.problem ? ` ${rest.problem}` : ''),
    }
  }

  // -- What came in that day besides the visit's own receipt ----------------
  // Kept to payments on no receipt: the receipt's own are said with it.
  const dayPayments = ref<VisitDayPayment[]>([])
  const added = ref<string[]>([])
  const hasAdded = ref(false)
  async function loadDayPayments() {
    const from = new Date(ctx.visit().starts_at)
    from.setHours(0, 0, 0, 0)
    const to = new Date(from)
    to.setDate(to.getDate() + 1)
    const columns = 'id, amount_cents, method, paid_at, purpose, package_purchases(package_name)'
    const ofPatient = () => supabase.from('payments').select(columns).eq('patient_id', ctx.patientId()).is('invoice_id', null).gt('amount_cents', 0)
    const [day, others] = await Promise.all([
      ofPatient().gte('paid_at', from.toISOString()).lt('paid_at', to.toISOString()).order('paid_at'),
      // Dated on another day, but added from this window: still shown.
      added.value.length ? ofPatient().in('id', added.value) : Promise.resolve({ data: [], error: null }),
    ])
    if (day.error || others.error) return
    const rows = [...((day.data ?? []) as unknown as DayPaymentRow[]), ...((others.data ?? []) as unknown as DayPaymentRow[])]
    dayPayments.value = rows
      .filter((p, i) => isReceipt(p.method) && rows.findIndex((o) => o.id === p.id) === i)
      .map((p) => ({
        id: p.id,
        title: p.package_purchases ? t(`Payment of ${p.package_purchases.package_name}`, `Pago de ${p.package_purchases.package_name}`) : p.purpose === 'on_account' ? t('Credit on account', 'Saldo a favor') : t('Payment', 'Pago'),
        method: labelFor(p.method),
        paidAt: p.paid_at,
        amountCents: p.amount_cents,
      }))
  }

  // Offered once the visit is done: closed, charged here, or a past one nobody
  // closed. Cancelled and missed visits have nothing to be paid for.
  const canAdd = computed(() => {
    const { status, starts_at } = ctx.visit()
    const past = status === 'booked' && todayPaymentDate(new Date(starts_at)) < todayPaymentDate()
    return ctx.allowed() && (status === 'completed' || ctx.charged() || past)
  })
  watch(canAdd, (yes) => {
    if (yes) void loadDayPayments()
  }, { immediate: true })
  const saveLabel = computed(() => (amountCents.value > 0 ? t(`Save payment · ${formatMoney(amountCents.value)}`, `Guardar pago · ${formatMoney(amountCents.value)}`) : t('Save payment', 'Guardar pago')))

  return { canAdd, saveLabel, open, targets, targetId, target, amount, method, methods, date, saving, error, amountCents, canSave, outcome, closedCash, hasAdded, start, cancel, pick, save, dayPayments, dayLabel }
}
