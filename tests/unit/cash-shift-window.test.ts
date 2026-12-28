import { describe, it, expect } from 'vitest'
import { readCashShiftWindow, visitsForClose, type CashShiftVisitRow } from '../../utils/cashShiftWindow'
import type { VisitPayment } from '../../utils/visitPayment'

// The close's read and lists, shared by the web (useCashClose) and the app's
// Caja. The app used to read without checked_in_at, so a visit paid on arrival
// was "still to process" there and held a close the web made.
const now = new Date('2026-12-22T19:00:00Z')
function visit(id: string, over: Partial<CashShiftVisitRow> = {}): CashShiftVisitRow {
  return {
    id,
    starts_at: `2026-12-22T${id.padStart(2, '0')}:00:00Z`,
    ends_at: `2026-12-22T${id.padStart(2, '0')}:30:00Z`,
    status: 'booked',
    class_session_id: null,
    deleted_at: null,
    checked_in_at: null,
    confirmation_status: null,
    flow_with_practitioner_at: null,
    flow_checkout_at: null,
    patient_id: `p${id}`,
    appointment_type_id: 't',
    appointment_types: { default_price_cents: 4000 },
    patients: { first_name: 'Ana', last_name: `Prueba ${id}` },
    ...over,
  }
}
const settled: VisitPayment = { kind: 'settled', methods: ['card'], facturaNumber: null, invoiceNumber: 'R-1' }

describe('Visits for the close', () => {
  it('finishes a visit checked in and paid on arrival rather than holding the close', () => {
    const lists = visitsForClose([visit('10', { checked_in_at: '2026-12-22T09:58:00Z' })], { 10: settled }, '?', now)
    expect(lists.closesWithShift.map((v) => v.appointmentId)).toEqual(['10'])
    expect(lists.unprocessed).toEqual([])
  })

  it('keeps one paid ahead that nobody checked in as still to process', () => {
    const lists = visitsForClose([visit('10')], { 10: settled }, '?', now)
    expect(lists.unprocessed.map((v) => v.appointmentId)).toEqual(['10'])
    expect(lists.closesWithShift).toEqual([])
  })

  it('sets a visit the patient asked to change apart, without holding the close', () => {
    const lists = visitsForClose([visit('10', { confirmation_status: 'reschedule_requested' }), visit('11')], {}, '?', now)
    expect(lists.awaitingNewDate.map((v) => v.appointmentId)).toEqual(['10'])
    expect(lists.unprocessed.map((v) => v.appointmentId)).toEqual(['11'])
  })

  it('still waits on one that asked to change and came anyway', () => {
    const lists = visitsForClose([visit('10', { confirmation_status: 'reschedule_requested', checked_in_at: '2026-12-22T09:58:00Z' })], {}, '?', now)
    expect(lists.awaitingNewDate).toEqual([])
    expect(lists.unprocessed.map((v) => v.appointmentId)).toEqual(['10'])
  })

  it('lists a charged, unpaid visit as owed, named, in start order', () => {
    const unpaid: VisitPayment = { kind: 'unpaid', invoiceNumber: 'R-2', totalCents: 4000 }
    const lists = visitsForClose([visit('12', { status: 'completed' }), visit('9', { status: 'completed', patients: null })], { 12: unpaid, 9: unpaid }, 'Paciente desconocido', now)
    expect(lists.unpaid.map((v) => [v.appointmentId, v.patientName])).toEqual([
      ['9', 'Paciente desconocido'],
      ['12', 'Ana Prueba 12'],
    ])
  })
})

function fakeClient(byTable: Record<string, { data?: unknown; error?: unknown; count?: number }>) {
  return {
    from(table: string) {
      const result = byTable[table] ?? { data: [] }
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'neq', 'in', 'is', 'gte', 'lt', 'lte', 'order']) q[m] = () => q
      q.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null, ...result })
      return q
    },
  }
}

describe('The shift window read', () => {
  it('totals charges and takings, keeps credit apart, and counts cash', async () => {
    const read = await readCashShiftWindow(
      fakeClient({
        invoices: { data: [{ total_cents: 4000 }, { total_cents: 2500 }] },
        payments: { data: [{ amount_cents: 4000, method: 'cash' }, { amount_cents: 1500, method: 'card' }, { amount_cents: 1000, method: 'credit' }, { amount_cents: 500, method: 'cash' }] },
        package_sessions: { count: 3 },
      }),
      'acc',
      { openedAt: '2026-12-22T00:00:00Z', until: '9999-12-31T00:00:00Z', endedBy: now.toISOString() },
    )
    expect(read.failed).toBe(false)
    expect(read.invoicedCents).toBe(6500)
    expect(read.paidByMethod).toEqual([{ method: 'cash', cents: 4500 }, { method: 'card', cents: 1500 }])
    expect(read.settledWithoutMoney).toEqual([{ method: 'credit', cents: 1000 }])
    expect(read.cashPaymentsCents).toBe(4500)
    expect(read.bonoSessions).toBe(3)
  })

  it('says when a read failed, and leaves bono sessions unknown when theirs did', async () => {
    const read = await readCashShiftWindow(fakeClient({ payments: { error: { message: 'x' } }, package_sessions: { error: { message: 'y' } } }), 'acc', {
      openedAt: 'a',
      until: 'b',
      endedBy: 'c',
    })
    expect(read.failed).toBe(true)
    expect(read.bonoSessions).toBe(null)
  })
})
