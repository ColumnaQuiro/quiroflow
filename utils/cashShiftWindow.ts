// A cash shift's window, read once for the web (composables/useCashClose) and
// the app (mobile/pages/cash.vue): what was charged and collected, by method,
// the cash put in and taken out, bono sessions drawn, and the visits that have
// ended -- sorted into the three lists a close shows (utils/cashClose).
//
// The two used to read it each in their own words, and drifted: the app did
// not read checked_in_at, so a visit paid on arrival looked unprocessed there
// and held a close the web would have made (and completed it, as «Terminar»
// would have).
//
// No `~` imports: the staff app auto-imports this directory too.
import { awaitingNewDateForClose, freeForClose, paidOpenForClose, unpaidForClose, unprocessedForClose } from './cashClose'
import { isReceipt } from './paymentReceipts'
import { fullNameOf } from './people'
import type { VisitPayment } from './visitPayment'

/** The shift's window: from when it opened; until (exclusive) the end of its day or far ahead; visits that ended by `endedBy`. */
export interface CashShiftWindow {
  openedAt: string
  until: string
  endedBy: string
}

export interface CashMovementRow {
  id: string
  type: 'cash_in' | 'cash_out'
  amount_cents: number
  note: string | null
  created_at: string
}

/** A visit that ended in the window, as the close reads it. */
export interface CashShiftVisitRow {
  id: string
  starts_at: string
  ends_at: string
  status: string
  class_session_id: string | null
  deleted_at: string | null
  checked_in_at: string | null
  confirmation_status: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  patient_id: string
  appointment_type_id: string | null
  appointment_types: { default_price_cents: number | null } | null
  patients: { first_name: string; last_name: string | null } | null
}

export interface CashShiftTakings {
  /** Some read other than the bono sessions failed: the figures are incomplete. */
  failed: boolean
  invoicedCents: number
  /** Money that came in, by method, largest first (utils/paymentReceipts). */
  paidByMethod: { method: string; cents: number }[]
  /** Settled without money coming in: credit spent, debts written off. */
  settledWithoutMoney: { method: string; cents: number }[]
  cashPaymentsCents: number
  movements: CashMovementRow[]
  /** Bono sessions drawn in the window; null when unreadable. */
  bonoSessions: number | null
  visits: CashShiftVisitRow[]
}

export async function readCashShiftWindow(supabase: any, accountId: string, w: CashShiftWindow): Promise<CashShiftTakings> {
  const [invoices, payments, appointments, moves, sessions] = await Promise.all([
    // A void receipt was cancelled: it charges nobody anything.
    supabase.from('invoices').select('total_cents').eq('account_id', accountId).neq('status', 'void').gte('created_at', w.openedAt).lt('created_at', w.until),
    supabase.from('payments').select('amount_cents, method').eq('account_id', accountId).gte('paid_at', w.openedAt).lt('paid_at', w.until),
    // Every visit of the shift that has ended, whatever its status: one nobody
    // touched is the likeliest to be forgotten (utils/cashClose).
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at, status, class_session_id, deleted_at, checked_in_at, confirmation_status, flow_with_practitioner_at, flow_checkout_at, patient_id, appointment_type_id, appointment_types(default_price_cents), patients(first_name, last_name)')
      .eq('account_id', accountId)
      .in('status', ['booked', 'completed'])
      .is('deleted_at', null)
      .gte('starts_at', w.openedAt)
      .lte('ends_at', w.endedBy),
    supabase.from('cash_movements').select('id, type, amount_cents, note, created_at').eq('account_id', accountId).gte('created_at', w.openedAt).lt('created_at', w.until).order('created_at', { ascending: false }),
    supabase.from('package_sessions').select('id', { count: 'exact', head: true }).eq('account_id', accountId).gte('used_at', w.openedAt).lt('used_at', w.until),
  ])
  const totals = new Map<string, number>()
  for (const p of (payments.data ?? []) as { amount_cents: number; method: string }[]) totals.set(p.method, (totals.get(p.method) ?? 0) + p.amount_cents)
  const byMethod = [...totals.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents)
  return {
    failed: !!(invoices.error || payments.error || appointments.error || moves.error),
    invoicedCents: ((invoices.data ?? []) as { total_cents: number }[]).reduce((s, i) => s + i.total_cents, 0),
    // A 'credit' row spends a balance paid in (and counted) earlier, and a
    // 'write_off' forgives a debt: both settle receipts, neither is takings.
    paidByMethod: byMethod.filter((m) => isReceipt(m.method)),
    settledWithoutMoney: byMethod.filter((m) => !isReceipt(m.method)),
    cashPaymentsCents: totals.get('cash') ?? 0,
    movements: (moves.data ?? []) as CashMovementRow[],
    bonoSessions: sessions.error ? null : (sessions.count ?? 0),
    visits: (appointments.data ?? []) as CashShiftVisitRow[],
  }
}

export interface CashCloseVisit {
  appointmentId: string
  patientId: string
  patientName: string
  startsAt: string
}

/**
 * The window's ended visits as the close lists them, each by start time:
 * still to process (they can hold the close), charged and still owed (they
 * do not), paid on arrival but never finished (the close finishes them), and
 * waiting for a new date because the patient asked to change (they do not).
 */
export function visitsForClose(visits: CashShiftVisitRow[], payments: Record<string, VisitPayment>, unknownPatient: string, now: Date = new Date()) {
  const toVisit = (a: CashShiftVisitRow): CashCloseVisit => ({
    appointmentId: a.id,
    patientId: a.patient_id,
    patientName: a.patients ? fullNameOf(a.patients) : unknownPatient,
    startsAt: a.starts_at,
  })
  const pick = (ids: string[]) => {
    const keep = new Set(ids)
    return visits.filter((a) => keep.has(a.id)).map(toVisit).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  }
  return {
    unprocessed: pick(unprocessedForClose(visits.map((a) => ({ ...a, free: freeForClose(a) })), payments, now)),
    unpaid: pick(unpaidForClose(visits, payments)),
    closesWithShift: pick(paidOpenForClose(visits, payments)),
    awaitingNewDate: pick(awaitingNewDateForClose(visits)),
  }
}
