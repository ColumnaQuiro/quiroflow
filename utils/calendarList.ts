// The calendar's "Lista": the day's visits as a table with the next thing to
// do on each (design B3), and the week as what is still pending, day by day,
// beside how each day's cash was closed (design C2).
//
// Nothing here reads a stage or a payment of its own. The page already works
// out, per visit, the stage (utils/appointmentStage), whether it is
// unprocessed (isUnprocessedVisit, the same rule the cash close waits on),
// how it was paid (utils/visitPayment), the bono it will draw (bonoForVisit),
// what the patient owes (patient_live_balances) and whether anything is
// booked after it -- and hands those over as a ListVisit. So the grid, the
// list and the close cannot disagree about a visit: they read the same
// answers. What is decided here is only how the list says it: which button,
// which pill, which words for the money.
//
// Pure, with no imports beyond other pure utils, so the rules are pinned in
// tests/unit/calendar-list.test.ts without a browser.

import { nextStepWithin, trackIndex, type AppointmentStage } from './appointmentStage'
import type { VisitBono, VisitPayment } from './visitPayment'
import { isReceipt } from './paymentReceipts'
import { formatEur } from './billing'
import type { SheetCell } from './spreadsheetFile'

type T = (en: string, es: string) => string

/** One visit as the list draws it, built by the page from what it already holds. */
export interface ListVisit {
  id: string
  patientId: string
  patientName: string
  startsAt: string
  endsAt: string
  typeName: string | null
  roomName: string | null
  stage: AppointmentStage
  /** isUnprocessedVisit, as the page works it out (unprocessedOf). */
  unprocessed: boolean
  /** How it was paid; null while the range's payment details have not arrived. */
  payment: VisitPayment | null
  /** bonoForVisit: the pack it drew, or the one it is going to draw. */
  bono: VisitBono | null
  /** The visit's price with the practitioner's override (priceFor). */
  priceCents: number
  /** What the patient owes overall (owesCents), not this visit. */
  owesCents: number
  /** Something is booked after this visit (hasFutureAppointment). */
  hasNext: boolean
}

/**
 * The buttons the list offers. The page routes each to what it already does:
 * confirm/checkin/withp/checkout are flow writes, charge/process open the
 * checkout, receipt/collect open the panel on Cobro, reschedule starts
 * reschedule mode, book opens a new booking, remind re-sends the
 * confirmation.
 */
export type ListAction = 'confirm' | 'checkin' | 'withp' | 'checkout' | 'charge' | 'process' | 'receipt' | 'reschedule' | 'collect' | 'book' | 'remind'

/** The button's words. Charging offers the next booking too when there is none. */
export function listActionLabel(action: ListAction, t: T, hasNext = true): string {
  switch (action) {
    case 'confirm':
      return t('Confirm', 'Confirmar')
    case 'checkin':
      return t('Arrived', 'Llegó')
    case 'withp':
      return t('Into session', 'Pasa a consulta')
    case 'checkout':
      return t('To checkout', 'A cobro')
    case 'charge':
      return hasNext ? t('Charge', 'Cobrar') : t('Charge and book', 'Cobrar y reservar')
    case 'process':
      return t('Process', 'Procesar')
    case 'receipt':
      return t('Receipt', 'Recibo')
    case 'reschedule':
      return t('Reschedule', 'Reprogramar')
    case 'collect':
      return t('Collect', 'Cobrar')
    case 'book':
      return t('Book', 'Reservar')
    case 'remind':
      return t('Remind', 'Recordar')
  }
}

/** How loud the button is: the money and the forgotten visit stand out, a receipt barely. */
export function listActionTone(action: ListAction): 'primary' | 'success' | 'warning' | 'secondary' | 'ghost' {
  if (action === 'charge') return 'primary'
  if (action === 'checkin') return 'success'
  if (action === 'process') return 'warning'
  if (action === 'receipt') return 'ghost'
  return 'secondary'
}

/** 'YYYY-MM-DD' in local time, the calendar's own day key. */
export function listDayKey(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

const IN_CLINIC: readonly AppointmentStage[] = ['arrived', 'withp', 'checkout']

/** By time, then room, then name: the order the desk reads the day in. */
export function listSortVisits<V extends Pick<ListVisit, 'startsAt' | 'roomName' | 'patientName'>>(visits: readonly V[]): V[] {
  return [...visits].sort(
    (a, b) => a.startsAt.localeCompare(b.startsAt) || (a.roomName ?? '').localeCompare(b.roomName ?? '', 'es') || a.patientName.localeCompare(b.patientName, 'es'),
  )
}

/**
 * The one next step for a visit on the day list. A visit that has ended and
 * is not processed is "Procesar" whatever stage it stopped at -- except a
 * patient still in the building today, who is moving through the flow and is
 * offered the flow's own next step. Steps the clinic does not mark
 * (accounts.calendar_flow_steps) are skipped, as the panel skips them.
 */
export function listDayAction(v: ListVisit, now: Date = new Date(), flowSteps?: readonly string[] | null): ListAction | null {
  if (v.stage === 'cancelled') return null
  if (v.stage === 'noshow' || v.stage === 'resched') return 'reschedule'
  if (v.stage === 'completed') return v.unprocessed ? 'process' : 'receipt'
  const inClinicToday = IN_CLINIC.includes(v.stage) && listDayKey(v.startsAt) === listDayKey(now)
  if (v.unprocessed && !inClinicToday) return 'process'
  if (v.stage === 'pending' || v.stage === 'online') return 'confirm'
  switch (nextStepWithin(v.stage, flowSteps)) {
    case 'checkin':
      return 'checkin'
    case 'withp':
      return 'withp'
    case 'checkout':
      return 'checkout'
    case 'charge':
      return 'charge'
    default:
      return null
  }
}

/** The day list's chips. */
export type ListDayFilter = 'all' | 'coming' | 'clinic' | 'unprocessed' | 'done'
export const LIST_DAY_FILTERS: readonly ListDayFilter[] = ['all', 'coming', 'clinic', 'unprocessed', 'done']

/**
 * Which chip a visit falls under, besides "Todas": still to come, in the
 * clinic, to process, or done. A no-show and a visit that asked to move are
 * none of them -- they are not coming, not here and not done.
 */
export function listDayBucket(v: ListVisit, now: Date = new Date()): Exclude<ListDayFilter, 'all'> | null {
  if (v.stage === 'cancelled' || v.stage === 'noshow') return null
  if (listDayAction(v, now) === 'process') return 'unprocessed'
  if (v.stage === 'completed') return 'done'
  if (IN_CLINIC.includes(v.stage)) return 'clinic'
  if (v.stage === 'resched') return null
  return 'coming'
}

export function listDayCounts(visits: readonly ListVisit[], now: Date = new Date()): Record<ListDayFilter, number> {
  const counts: Record<ListDayFilter, number> = { all: 0, coming: 0, clinic: 0, unprocessed: 0, done: 0 }
  for (const v of visits) {
    if (v.stage === 'cancelled') continue
    counts.all++
    const b = listDayBucket(v, now)
    if (b) counts[b]++
  }
  return counts
}

export function listDayMatches(filter: ListDayFilter, v: ListVisit, now: Date = new Date()): boolean {
  if (v.stage === 'cancelled') return false
  return filter === 'all' || listDayBucket(v, now) === filter
}

export type ListTone = 'brand' | 'success' | 'info' | 'warning' | 'danger' | 'muted' | 'ink'

/**
 * The five dots of the "Progreso" column: Confirmada, Llegó, En consulta, Por
 * cobrar, Hecha (STAGE_TRACK). A visit closed with nothing charged has not
 * taken the last step -- processing is what takes it -- so it stops one short.
 */
export function listProgress(v: ListVisit): { filled: number; tone: ListTone } {
  if (v.stage === 'noshow' || v.stage === 'cancelled') return { filled: 0, tone: 'muted' }
  let filled = Math.max(0, trackIndex(v.stage) + 1)
  if (v.unprocessed) {
    if (v.stage === 'completed') filled = 4
    return { filled, tone: 'warning' }
  }
  const tone: ListTone =
    v.stage === 'completed' ? 'muted' : v.stage === 'confirmed' ? 'brand' : v.stage === 'arrived' ? 'success' : v.stage === 'withp' ? 'info' : v.stage === 'checkout' ? 'warning' : 'muted'
  return { filled, tone }
}

/**
 * The "Dinero" column. Settled first (how it was paid), then what is wrong
 * (not charged, owed), then what is coming (the bono it will draw, the
 * price). A settled visit names its method but not an amount: the payment
 * resolver does not carry the receipt's total, and the type's price is not
 * what was charged once a discount was given.
 */
export function listMoney(v: ListVisit, t: T, methodLabel: (key: string) => string = (k) => k): { text: string; tone: ListTone } {
  if (v.stage === 'noshow' || v.stage === 'cancelled') return { text: '—', tone: 'muted' }
  const p = v.payment
  const done = v.stage === 'completed'
  if (p?.kind === 'bono') return { text: t(`Bono · ${p.remaining} left`, `Bono · quedan ${p.remaining}`), tone: done ? 'muted' : 'ink' }
  if (p?.kind === 'settled') {
    const how = p.methods.map(methodLabel).join(' + ')
    return { text: how ? `${t('Paid', 'Cobrado')} · ${how}` : t('Paid', 'Cobrado'), tone: 'muted' }
  }
  if (p?.kind === 'unpaid') return { text: t(`${formatEur(p.totalCents)} unpaid`, `${formatEur(p.totalCents)} sin pagar`), tone: 'danger' }
  if (p?.kind === 'void') return { text: t('Voided', 'Anulado'), tone: 'muted' }
  if (v.unprocessed) {
    if (v.bono) return { text: t('Bono · not drawn', 'Bono · sin descontar'), tone: 'warning' }
    return { text: v.priceCents > 0 ? t(`${formatEur(v.priceCents)} not charged`, `${formatEur(v.priceCents)} sin cobrar`) : t('Not charged', 'Sin cobrar'), tone: 'warning' }
  }
  if (v.owesCents > 0) return { text: t(`Owes ${formatEur(v.owesCents)}`, `Debe ${formatEur(v.owesCents)}`), tone: 'danger' }
  if (v.bono) {
    if (v.bono.choices > 1) return { text: t(`${v.bono.choices} bonos`, `${v.bono.choices} bonos`), tone: 'ink' }
    return { text: t(`Bono · ${v.bono.remaining} left`, `Bono · quedan ${v.bono.remaining}`), tone: 'ink' }
  }
  return { text: v.priceCents > 0 ? formatEur(v.priceCents) : '—', tone: done ? 'muted' : 'ink' }
}

// --- The week: what is still pending ---

/** What a visit of the week still needs, most pressing first. */
export type ListWeekNeed = 'unprocessed' | 'checkout' | 'owes' | 'next' | 'unconfirmed'
export const LIST_WEEK_NEEDS: readonly ListWeekNeed[] = ['unprocessed', 'checkout', 'owes', 'next', 'unconfirmed']
export type ListWeekFilter = 'all' | 'pending' | ListWeekNeed

/**
 * Per visit, what is still to do. Debt is the patient's, not the visit's, so
 * it is put on ONE visit per patient -- the latest that has already started,
 * else their first still to come -- or a patient who came three times would
 * read as three debts. "Sin próxima cita" is asked only of a visit that
 * happened (or is happening); "Sin confirmar" only of one still to come.
 */
export function listWeekNeeds(visits: readonly ListVisit[], now: Date = new Date()): Map<string, ListWeekNeed[]> {
  const live = visits.filter((v) => v.stage !== 'cancelled')
  const owesHolder = new Map<string, ListVisit>()
  for (const v of listSortVisits(live)) {
    if (v.owesCents <= 0) continue
    const held = owesHolder.get(v.patientId)
    const started = new Date(v.startsAt) <= now
    if (!held || started) owesHolder.set(v.patientId, v)
  }
  const out = new Map<string, ListWeekNeed[]>()
  for (const v of live) {
    const needs: ListWeekNeed[] = []
    if (v.unprocessed) needs.push('unprocessed')
    else if (v.stage === 'checkout') needs.push('checkout')
    if (owesHolder.get(v.patientId)?.id === v.id) needs.push('owes')
    if (!v.hasNext && (v.stage === 'completed' || IN_CLINIC.includes(v.stage))) needs.push('next')
    if ((v.stage === 'pending' || v.stage === 'online') && new Date(v.startsAt) > now) needs.push('unconfirmed')
    out.set(v.id, needs)
  }
  return out
}

export function listWeekCounts(visits: readonly ListVisit[], needs: Map<string, ListWeekNeed[]>): Record<ListWeekFilter, number> {
  const counts: Record<ListWeekFilter, number> = { all: 0, pending: 0, unprocessed: 0, checkout: 0, owes: 0, next: 0, unconfirmed: 0 }
  for (const v of visits) {
    if (v.stage === 'cancelled') continue
    counts.all++
    const n = needs.get(v.id) ?? []
    if (n.length) counts.pending++
    for (const k of n) counts[k]++
  }
  return counts
}

export function listWeekMatches(filter: ListWeekFilter, v: ListVisit, needs: Map<string, ListWeekNeed[]>): boolean {
  if (v.stage === 'cancelled') return false
  const n = needs.get(v.id) ?? []
  if (filter === 'all') return true
  if (filter === 'pending') return n.length > 0
  return n.includes(filter)
}

/** The button for a week row's most pressing need. */
export function listWeekAction(need: ListWeekNeed): ListAction {
  switch (need) {
    case 'unprocessed':
      return 'process'
    case 'checkout':
      return 'charge'
    case 'owes':
      return 'collect'
    case 'next':
      return 'book'
    case 'unconfirmed':
      return 'remind'
  }
}

/** The "Importe" column of a week row, for its need. */
export function listWeekAmount(v: ListVisit, need: ListWeekNeed | null, t: T): { text: string; tone: ListTone } {
  if (need === 'owes') return { text: formatEur(v.owesCents), tone: 'danger' }
  if (need === 'next') {
    if (v.bono && v.bono.remaining === 0) return { text: t('bono used up', 'bono terminado'), tone: 'ink' }
    return { text: '—', tone: 'muted' }
  }
  const tone: ListTone = need === 'unprocessed' ? 'warning' : 'ink'
  if (v.bono) return { text: 'bono', tone }
  return { text: v.priceCents > 0 ? formatEur(v.priceCents) : '—', tone }
}

// --- The week's closes ---

/** The columns of a cash_shifts row the closes read. */
export interface ListShift {
  opened_at: string
  closed_at: string | null
  note: string | null
  counted_cash_cents: number | null
  expected_cash_cents: number | null
  /** Set when the day was closed after it was over (cash_shift_late_close). */
  late_closed_at?: string | null
}

export type ListDayClose =
  /** Closed: the same day it opened, or later (late: "Cerrado tarde"). diffCents is counted − expected, null when nothing was counted. */
  | { kind: 'closed'; at: string; diffCents: number | null; note: string | null; late?: boolean }
  /** Today, still open. */
  | { kind: 'open' }
  /** A past day nobody closed: its shift rolled over into the next day by itself. */
  | { kind: 'unclosed' }
  | { kind: 'tomorrow' }
  | { kind: 'future' }
  /** A past day with nothing on it: no visit, no payment, no shift. */
  | { kind: 'idle' }

/** A day's close as the month strip draws it: a dot under the day. */
export type MonthStripClose = 'closed' | 'difference' | 'unclosed'

/**
 * How a day's cash was closed. A shift opens itself at the start of each
 * day and, if nobody closes it, is closed for them at the next day's first
 * look (CashShiftModal's ensureTodayShift) -- so a shift closed on a LATER
 * day than it opened was not closed by anyone, and its day reads "Sin
 * cerrar" -- until someone closes it afterwards (late_closed_at), which
 * reads "Cerrado tarde". When a day was closed and opened again, the last
 * shift decides.
 */
export function listDayCloseState(day: Date, shifts: readonly ListShift[], now: Date = new Date(), active = true): ListDayClose {
  const key = listDayKey(day)
  const today = listDayKey(now)
  if (key > today) {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    return key === listDayKey(tomorrow) ? { kind: 'tomorrow' } : { kind: 'future' }
  }
  const ofDay = shifts.filter((s) => listDayKey(s.opened_at) === key).sort((a, b) => a.opened_at.localeCompare(b.opened_at))
  const last = ofDay[ofDay.length - 1]
  const closedSameDay = (s: ListShift) => !!s.closed_at && listDayKey(s.closed_at) === key
  const late = [...ofDay].reverse().find((s) => !!s.late_closed_at)
  if (last && !closedSameDay(last) && late) {
    const diffCents = late.counted_cash_cents !== null && late.expected_cash_cents !== null ? late.counted_cash_cents - late.expected_cash_cents : null
    return { kind: 'closed', at: late.late_closed_at!, diffCents, note: late.note?.trim() || null, late: true }
  }
  if (last && closedSameDay(last)) {
    const counted = ofDay.filter((s) => closedSameDay(s) && s.counted_cash_cents !== null && s.expected_cash_cents !== null)
    const diffCents = counted.length ? counted.reduce((sum, s) => sum + (s.counted_cash_cents! - s.expected_cash_cents!), 0) : null
    return { kind: 'closed', at: last.closed_at!, diffCents, note: last.note?.trim() || null }
  }
  if (key === today) return { kind: 'open' }
  if (!last && !active) return { kind: 'idle' }
  return { kind: 'unclosed' }
}

/** The columns of a payments row the closes read. */
export interface ListPayment {
  amount_cents: number
  method: string
  paid_at: string
}

/**
 * Takings per day and per method. Only money that came in counts
 * (utils/paymentReceipts): spending credit and writing a debt off settle a
 * receipt but take nothing, and are listed apart.
 */
export function listPaymentTotals(payments: readonly ListPayment[]): {
  byDay: Record<string, number>
  byMethod: { method: string; cents: number }[]
  settledWithoutMoney: { method: string; cents: number }[]
  totalCents: number
} {
  const byDay: Record<string, number> = {}
  const methods = new Map<string, number>()
  let totalCents = 0
  for (const p of payments) {
    methods.set(p.method, (methods.get(p.method) ?? 0) + p.amount_cents)
    if (!isReceipt(p.method)) continue
    const k = listDayKey(p.paid_at)
    byDay[k] = (byDay[k] ?? 0) + p.amount_cents
    totalCents += p.amount_cents
  }
  const all = [...methods.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents)
  return { byDay, byMethod: all.filter((m) => isReceipt(m.method)), settledWithoutMoney: all.filter((m) => !isReceipt(m.method)), totalCents }
}

/**
 * The week as a spreadsheet: one line per payment and one per close. No
 * patient on it -- the close is about the drawer, and a file of who paid
 * what is a patient export (useAccessLog) this button is not meant to be.
 */
export function listWeekCsv(payments: readonly ListPayment[], shifts: readonly ListShift[], t: T, methodLabel: (key: string) => string = (k) => k): SheetCell[][] {
  const euros = (cents: number | null) => (cents === null ? null : Math.round(cents) / 100)
  const time = (iso: string) => {
    const d = new Date(iso)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const rows: { sort: string; cells: SheetCell[] }[] = []
  for (const p of payments) {
    rows.push({
      sort: p.paid_at,
      cells: [listDayKey(p.paid_at), time(p.paid_at), isReceipt(p.method) ? t('Payment', 'Cobro') : t('Settled without money', 'Saldado sin dinero'), methodLabel(p.method), euros(p.amount_cents), null, null, null, null],
    })
  }
  for (const s of shifts) {
    if (!s.closed_at) continue
    const diff = s.counted_cash_cents !== null && s.expected_cash_cents !== null ? s.counted_cash_cents - s.expected_cash_cents : null
    rows.push({
      sort: s.closed_at,
      cells: [listDayKey(s.closed_at), time(s.closed_at), t('Cash close', 'Cierre de caja'), null, null, euros(s.counted_cash_cents), euros(s.expected_cash_cents), euros(diff), s.note ?? null],
    })
  }
  rows.sort((a, b) => a.sort.localeCompare(b.sort))
  return [
    [t('Date', 'Fecha'), t('Time', 'Hora'), t('Entry', 'Concepto'), t('Method', 'Método'), t('Amount (€)', 'Importe (€)'), t('Counted (€)', 'Contado (€)'), t('Expected (€)', 'Esperado (€)'), t('Difference (€)', 'Descuadre (€)'), t('Note', 'Nota')],
    ...rows.map((r) => r.cells),
  ]
}
