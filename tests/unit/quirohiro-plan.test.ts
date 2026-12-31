import { describe, expect, it } from 'vitest'
import { quirohiroImporter } from '../../utils/quirohiroImport'
import type { QuirohiroSnapshot } from '../../utils/quirohiroRows'
import { importFakeSupabase, type FakeWrite } from './support/importFakeSupabase'

// QuiroHiro's money step writing charges, bonos and payments
// (utils/quirohiroImport.ts). Everything here is invented.

const t = (en: string) => en

describe('the money step', () => {
  it('brings a bono in charged and owing nothing, without pointing at its invoice, and ties its payment to it', async () => {
    const writes: FakeWrite[] = []
    const supabase = importFakeSupabase({
      patients: [{ id: 'p1', external_reference: 'QH-c1' }, { id: 'p2', external_reference: 'QH-c2' }],
      payment_methods: [{ key: 'card' }],
    }, writes)
    const s: QuirohiroSnapshot = {
      readAt: '2026-12-15T00:00:00Z', locationId: 'loc', users: [], calendars: [], fields: [], folders: [], contacts: [], events: [], notes: [],
      money: { read: true },
      invoices: [{ _id: 'i1', status: 'paid', liveMode: true, currency: 'EUR', contactDetails: { id: 'c1' }, issueDate: '2026-03-01T10:00:00.000Z', total: 400, amountPaid: 400, amountDue: 0, invoiceItems: [{ name: 'Bono 10 sesiones', amount: 400, qty: 1 }] }],
      transactions: [
        { _id: 't1', contactId: 'c1', status: 'succeeded', liveMode: true, currency: 'EUR', amount: 400, paymentProviderType: 'stripe', createdAt: '2026-03-01T10:05:00.000Z', entityType: 'invoice', entityId: 'i1' },
        { _id: 't2', contactId: 'c2', status: 'succeeded', liveMode: true, currency: 'EUR', amount: 180, paymentProviderType: 'stripe', createdAt: '2026-03-02T10:05:00.000Z', entityType: 'payment_link', entitySourceName: 'Bono 5 ajustes' },
      ],
    }
    const plan = await quirohiroImporter({ supabase, accountId: 'acc', clinicId: 'c1', t }).plan('ledger', s, { who: 'patients', quietUpcoming: true })
    // Two charges, two bonos, two payments.
    expect(await plan.apply(() => {}, () => false)).toEqual({ written: 6, errors: [] })

    const rows = (table: string) => writes.filter((w) => w.table === table).flatMap((w) => w.values as Record<string, unknown>[])
    expect(rows('package_purchases')).toMatchObject([
      { external_reference: 'QH-bono-sale-t2', patient_id: 'p2', price_cents: 18000, sessions_total: 5, charged_at_purchase: true, owed_cents: 0 },
      { external_reference: 'QH-bono-i1-0', patient_id: 'p1', price_cents: 40000, sessions_total: 10, charged_at_purchase: true, owed_cents: 0 },
    ])
    expect(rows('payments').find((p) => p.external_reference === 'QH-pay-t2')).toMatchObject({ package_purchase_id: 'package_purchases-1' })
    expect(rows('payments').every((p) => p.invoice_id)).toBe(true)
  })
})
