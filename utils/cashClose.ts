// Closing the cash at the end of the day: which of today's visits are still
// unprocessed, and how much cash should have come in. Shared by the web's
// CashShiftModal and the app's Caja (mobile/pages/cash.vue), so the desk and
// the phone refuse the same close for the same reason.
//
// "Unprocessed" is the calendar's rule (utils/appointmentStage
// isUnprocessedVisit): the visit has ended, it was not a no-show or
// cancelled, and it is not completed WITH its charge recorded -- a bono
// session or a receipt that stands. The close used to apply a rule of its
// own (completed visits without a paid receipt), which missed every visit
// nobody had touched at all, and counted a bono visit as unprocessed because
// it has no receipt.

import { isUnprocessedVisit, type AppointmentStage } from './appointmentStage'
import { awaitsNewDate } from './changeRequest'
import type { VisitPayment } from './visitPayment'

export interface CloseVisitRow {
  id: string
  status: string
  ends_at: string
  class_session_id?: string | null
  deleted_at?: string | null
  /** Its type costs 0 €: closed is processed (isProcessedVisit). */
  free?: boolean
  checked_in_at?: string | null
  confirmation_status?: string | null
  flow_with_practitioner_at?: string | null
  flow_checkout_at?: string | null
}

/** Whether a visit's type costs nothing, from the close's own read of it. */
export function freeForClose(row: { appointment_type_id?: string | null; appointment_types?: unknown }): boolean {
  // PostgREST hands a to-one embed back as an object; typed loosely, an array.
  const type = (Array.isArray(row.appointment_types) ? row.appointment_types[0] : row.appointment_types) as { default_price_cents?: number | null } | null | undefined
  return !!row.appointment_type_id && !!type && (type.default_price_cents ?? 0) === 0
}

/** The stage that matters for processing. */
function closeStage(row: CloseVisitRow): AppointmentStage {
  const { status } = row
  if (awaitsNewDate(row)) return 'resched'
  if (status === 'completed') return 'completed'
  if (status === 'no_show') return 'noshow'
  if (status === 'cancelled') return 'cancelled'
  return 'confirmed'
}

/** Ids of the visits charged on arrival and still open (utils/visitCharging
 *  chargeLeavesVisitOpen): the patient came -- they were checked in -- and
 *  paid, in money or from a bono, and nobody pressed «Terminar» after the
 *  session. The close completes them rather than holding on them. One paid
 *  AHEAD that nobody checked in is not here: whether they came is the desk's
 *  to say (done or no-show), so it stays unprocessed. */
export function paidOpenForClose(rows: CloseVisitRow[], payments: Record<string, VisitPayment>): string[] {
  return rows
    .filter((r) => !r.deleted_at && !r.class_session_id && r.status === 'booked' && !!r.checked_in_at)
    .filter((r) => {
      const kind = payments[r.id]?.kind
      return kind === 'settled' || kind === 'bono'
    })
    .map((r) => r.id)
}

/** Ids of the visits still to process, in the order given. A class's places
 *  and deleted visits are not the desk's to process one by one, and the
 *  close completes the ones paid on arrival itself (paidOpenForClose). */
export function unprocessedForClose(rows: CloseVisitRow[], payments: Record<string, VisitPayment>, now: Date = new Date()): string[] {
  const closesWithShift = new Set(paidOpenForClose(rows, payments))
  return rows
    .filter((r) => !r.deleted_at && !r.class_session_id && !closesWithShift.has(r.id))
    .filter((r) => {
      const kind = payments[r.id]?.kind ?? 'none'
      const charged = kind !== 'none' && kind !== 'void'
      return isUnprocessedVisit(closeStage(r), r.ends_at, charged, now, !!r.free)
    })
    .map((r) => r.id)
}

/** Ids of the completed visits whose receipt stands but is still owed (raised,
 *  not paid): processed -- they do not hold the close -- but listed beside it,
 *  as the close always listed them, since the money did not come in today. */
export function unpaidForClose(rows: CloseVisitRow[], payments: Record<string, VisitPayment>): string[] {
  return rows.filter((r) => !r.deleted_at && !r.class_session_id && r.status === 'completed' && payments[r.id]?.kind === 'unpaid').map((r) => r.id)
}

/** Ids of the visits the patient asked to change and that have no new date yet:
 *  they do not hold the close, and are listed beside it so nobody forgets them. */
export function awaitingNewDateForClose(rows: CloseVisitRow[]): string[] {
  return rows.filter((r) => !r.deleted_at && !r.class_session_id && awaitsNewDate(r)).map((r) => r.id)
}

/** Cash that should have come in today: cash payments, plus cash put in,
 *  minus cash taken out. No opening float -- only today's takings are
 *  counted (cash_close_count_cash). */
export function expectedCashCents(cashPaymentsCents: number, cashInCents: number, cashOutCents: number): number {
  return cashPaymentsCents + cashInCents - cashOutCents
}

/** What was counted against what was expected: negative is missing, positive
 *  is over. null until something has been typed. */
export function cashDifferenceCents(countedCents: number | null, expected: number): number | null {
  return countedCents === null ? null : countedCents - expected
}

/** "115,50" or "115.50" as typed at the desk, in cents; null when empty or not a number. */
export function parseCountedCents(input: string): number | null {
  const v = input.trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
  if (!v) return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}
