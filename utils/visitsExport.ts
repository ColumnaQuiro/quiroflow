import { visitWasAttended } from './attendanceCertificate'
import { eurPlain } from './gestoriaExport'

// The period's visits, one row each, for the clinic's accountant
// (Informes > Gestoría, visitas.csv in its ZIP) and for Informes >
// Exportaciones de datos > Citas. Pure, so the page's counts and the file
// read the same rows; server/utils/periodVisits.ts loads them.
//
// Why an accountant wants this at all: most clinics do not raise a factura
// per visit -- health care is IVA-exempt, the visit is paid at the desk or
// from a bono -- so the libro de facturas leaves most of the income
// undocumented. "Who was seen, on which day, with which DNI, and what was
// charged" is what fills that gap.
//
// Only visits that HAPPENED by default (visitWasAttended: completed, or a
// step of the day's flow recorded). A visit still "booked" after its time is
// not counted as attended -- nobody said it happened -- but it is counted as
// UNMARKED, so the page can say how many the file is missing instead of the
// clinic finding out from its accountant. On 30 Nov 2026 one clinic had 144
// such visits in a single month.

export interface PeriodVisit {
  id: string
  starts_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  deleted_at: string | null
  patient_id: string
  first_name: string
  last_name: string | null
  national_id: string | null
  practitioner: string
  type: string
  clinic: string
  /** What the visit was charged (visitChargedCents): its receipts' total, or the bono session's value when it has no receipt. Null when nothing was charged. */
  charged_cents: number | null
  /**
   * Money that came in for this visit: the payments on its receipts, in cash,
   * card, transfer or any method that brings money. Credit on account and
   * write-offs are not money arriving (20260924095218), so they are left out,
   * which is what Informes > Ingresos counts as takings too.
   */
  money_in_cents: number
  /**
   * The value of the visit when it was paid out of something bought before
   * (visitPrepaidCents): its bono session, credit on account, or a receipt
   * imported already paid with no payment behind it. Null otherwise.
   */
  prepaid_cents: number | null
  /** Every receipt paid; false while one is still open; null with no receipt. */
  paid: boolean | null
  receipt_numbers: string[]
  /** Payment method labels, already in Spanish (methodLabelEs). */
  methods: string[]
  bono: string | null
  factura_numbers: string[]
}

/**
 * What a visit was charged: its receipts' total when it has any, the bono
 * session's value only when it has none.
 *
 * Never both. A bono visit charged here is TWO rows for the same euros: a
 * "Bono 60 — sesión" receipt at the per-session rate, marked paid because
 * the bono's prepayment covers it (utils/bonoVisitInvoice), and the
 * package_sessions row carrying that same rate. Adding the two exported
 * every such visit at double -- 49,00 for a 24,50 session -- in the file a
 * clinic downloads and in the gestoría's visitas.csv (4 Dec 2026, 59 visits
 * in one clinic's November). Imported receipts already settled from a bono
 * are the same shape without the line. Only a session with no receipt at
 * all, from before bono visits raised one, is valued by the session.
 */
export function visitChargedCents(receiptTotals: readonly number[], sessionCents: number | null): number | null {
  if (receiptTotals.length) return receiptTotals.reduce((sum, cents) => sum + cents, 0)
  return sessionCents
}

export const STATUS_ES: Record<string, string> = { booked: 'Reservada', completed: 'Completada', cancelled: 'Cancelada', no_show: 'No asistió' }

const SEEDED_ES: Record<string, { name: string; es: string }> = {
  cash: { name: 'Cash', es: 'Efectivo' },
  card: { name: 'Card', es: 'Tarjeta' },
  transfer: { name: 'Bank transfer', es: 'Transferencia bancaria' },
  bizum: { name: 'Bizum', es: 'Bizum' },
  direct_debit: { name: 'Direct debit', es: 'Domiciliación' },
  other: { name: 'Other', es: 'Otro' },
  credit: { name: 'Credit on account', es: 'Crédito en cuenta' },
  write_off: { name: 'Write-off', es: 'Baja contable' },
}

/**
 * A payment method as the clinic calls it: its own name when it renamed or
 * added the method, the Spanish for a seeded one still under its seeded name
 * (as usePaymentMethods does on screen).
 */
export function methodLabelEs(key: string, clinicName: string | undefined): string {
  const seeded = SEEDED_ES[key]
  if (clinicName && (!seeded || seeded.name !== clinicName)) return clinicName
  return seeded?.es ?? key
}

export const visitAttended = (v: PeriodVisit) => visitWasAttended(v)

/** Booked, its time gone, and nothing recorded since: nobody said whether it happened. */
export function visitUnmarked(v: PeriodVisit, nowMs: number): boolean {
  return !v.deleted_at && v.status === 'booked' && !visitWasAttended(v) && Date.parse(v.starts_at) < nowMs
}

const fullName = (v: PeriodVisit) => `${v.first_name} ${v.last_name ?? ''}`.trim()

export interface VisitsSummary {
  attended: number
  unmarked: number
  /** Patients with an attended visit and no DNI/NIE on their record, most visits first. */
  missingDni: { patientId: string; name: string; visits: number }[]
}

export function visitsSummary(visits: PeriodVisit[], nowMs: number): VisitsSummary {
  const missing = new Map<string, { patientId: string; name: string; visits: number }>()
  let attended = 0
  let unmarked = 0
  for (const v of visits) {
    if (visitUnmarked(v, nowMs)) unmarked++
    if (!visitAttended(v)) continue
    attended++
    if (v.national_id?.trim()) continue
    const row = missing.get(v.patient_id) ?? { patientId: v.patient_id, name: fullName(v), visits: 0 }
    row.visits++
    missing.set(v.patient_id, row)
  }
  return { attended, unmarked, missingDni: [...missing.values()].sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, 'es')) }
}

export interface VisitRowsOptions {
  timeZone: string
  /** Every visit of the period with its status, not only the attended ones (Exportaciones de datos). */
  allStatuses?: boolean
  /** The money columns. Left out for someone without billing access. */
  money?: boolean
}

/**
 * A visit paid out of something bought before: a bono session here, a
 * receipt settled from credit on account, or a receipt already paid when it
 * arrived that no payment ever settled -- the shape of a session another
 * program drew from a bono, imported. The money for it came in on the day the
 * bono (or the credit) was paid, so the visit itself brought none. A
 * write-off is not that: nobody paid it, before or since.
 */
export function visitPrepaidCents(input: { chargedCents: number | null; hasSession: boolean; receiptsAllPaid: boolean; paymentMethods: readonly string[] }): number | null {
  if (input.chargedCents === null) return null
  if (input.hasSession) return input.chargedCents
  if (input.receiptsAllPaid && input.chargedCents > 0 && input.paymentMethods.every((m) => m === 'credit')) return input.chargedCents
  return null
}

/** Methods that settle a receipt without any money arriving. */
const NO_MONEY_METHODS = new Set(['credit', 'write_off'])

export function visitMoneyInCents(payments: readonly { method: string; amount_cents: number }[]): number {
  return payments.reduce((sum, p) => (NO_MONEY_METHODS.has(p.method) ? sum : sum + p.amount_cents), 0)
}

function chargeLabel(v: PeriodVisit): string {
  if (v.bono) return 'Bono'
  if (v.prepaid_cents !== null && v.money_in_cents === 0) return 'Bono o saldo previo'
  if (v.paid === true) return 'Pagado'
  if (v.paid === false) return 'Pendiente'
  return 'Sin cobrar'
}

/**
 * One row per visit, in date order, with Spanish headers and amounts the way
 * a Spanish Excel reads them ("1234,56"), for toCsv's ';' separated file.
 */
export function visitRows(visits: PeriodVisit[], opts: VisitRowsOptions): Record<string, string>[] {
  const date = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { timeZone: opts.timeZone, day: '2-digit', month: '2-digit', year: 'numeric' })
  const time = (iso: string) => new Date(iso).toLocaleTimeString('es-ES', { timeZone: opts.timeZone, hour: '2-digit', minute: '2-digit' })
  return visits
    .filter((v) => !v.deleted_at && (opts.allStatuses || visitAttended(v)))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || fullName(a).localeCompare(fullName(b), 'es'))
    .map((v) => {
      const row: Record<string, string> = {
        Fecha: date(v.starts_at),
        Hora: time(v.starts_at),
        Nombre: v.first_name,
        Apellidos: v.last_name ?? '',
        'DNI/NIE': v.national_id?.trim() ?? '',
        Profesional: v.practitioner,
        'Tipo de visita': v.type,
        Centro: v.clinic,
      }
      if (opts.allStatuses) row.Estado = visitAttended(v) ? 'Completada' : (STATUS_ES[v.status] ?? v.status)
      if (opts.money) {
        // What came in for this visit, never what a bono session is worth: a
        // bono is income on the day it is paid, and an accountant summing a
        // column of session values counts it a second time (15 Dec 2026, a
        // clinic's gestoría reading 32,00 / 24,50 bono sessions as takings).
        // What the visit drew from a bono or a balance has its own column.
        row['Importe cobrado'] = v.charged_cents === null && v.money_in_cents === 0 ? '' : eurPlain(v.money_in_cents)
        row['Pagado con bono o saldo'] = v.prepaid_cents === null ? '' : eurPlain(v.prepaid_cents)
        row.Cobro = chargeLabel(v)
        row['Forma de pago'] = v.methods.join(', ')
        row.Bono = v.bono ?? ''
        row.Recibo = v.receipt_numbers.join(', ')
        row.Factura = v.factura_numbers.join(', ')
      }
      return row
    })
}
