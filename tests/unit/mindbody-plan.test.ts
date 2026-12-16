import { describe, expect, it } from 'vitest'
import { mindbodyImporter } from '../../utils/mindbodyImport'
import type { MindbodySnapshot } from '../../utils/mindbodyRows'

// The Mindbody steps finding what the reports-based import already wrote
// (utils/mindbodyImport.ts). The database is a fake that answers every read
// of a table with the rows given for it. Everything here is invented.

function fakeSupabase(tables: Record<string, unknown[]>, writes: { table: string; op: string; values: unknown }[] = []): any {
  const chain = (table: string, op = 'select', values?: unknown): any => new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') {
        if (op !== 'select') writes.push({ table, op, values })
        return (ok: (v: unknown) => void) => ok({ data: op === 'select' ? tables[table] ?? [] : [], error: null, count: (tables[table] ?? []).length })
      }
      if (prop === 'update' || prop === 'insert') return (v: unknown) => chain(table, prop, v)
      if (prop === 'single' || prop === 'maybeSingle') return () => Promise.resolve({ data: null, error: null })
      return () => chain(table, op, values)
    },
  })
  return { from: (table: string) => chain(table) }
}

const site = { Id: -99, CurrencyIsoCode: 'USD', CountryCode: 'US', TimeZone: 'America/Los_Angeles' }
const snapshot = (over: Partial<MindbodySnapshot>): MindbodySnapshot => ({
  readAt: '2026-12-15T00:00:00Z', siteId: '-99', site,
  locations: [], programs: [], sessionTypes: [], staff: [], services: [], contracts: [], clients: [], appointments: [], sales: [], visits: [], clientInfo: [],
  ...over,
})
const t = (en: string) => en
const stat = (plan: { stats: { label: string; value: unknown }[] }, label: string) => plan.stats.find((x) => x.label === label)?.value

describe('finding what the reports-based import wrote', () => {
  it('takes over an appointment with another id at the same time for the same patient', async () => {
    const writes: { table: string; op: string; values: unknown }[] = []
    const supabase = fakeSupabase({
      patients: [{ id: 'p1', external_reference: 'MB-100001' }],
      appointments: [{
        id: 'a1', external_reference: 'MB-appt-555-100001', patient_id: 'p1', status: 'booked',
        // 09:00 in Los Angeles
        starts_at: '2027-02-01T17:00:00.000Z', ends_at: '2027-02-01T17:15:00.000Z',
        practitioner_id: null, checked_in_at: null, rescheduled: false, deleted_at: null,
      }],
    }, writes)
    const s = snapshot({
      clients: [{ Id: '100001', FirstName: 'Ana' }],
      appointments: [{ Id: 1, ClientId: '100001', Status: 'Booked', StartDateTime: '2027-02-01T09:00:00', Duration: 15 }],
    })
    const plan = await mindbodyImporter({ supabase, accountId: 'acc', clinicId: 'c1', t }).plan('appointments', s, { who: 'patients', quietUpcoming: true })
    expect(stat(plan, 'New')).toBe('0')
    expect(stat(plan, 'Found by patient and time')).toBe('1')
    // Not cancelled as "deleted in Mindbody".
    expect(stat(plan, 'Deleted in Mindbody')).toBeUndefined()
    await plan.apply(() => {}, () => false)
    expect(writes).toEqual([{ table: 'appointments', op: 'update', values: { external_reference: 'MB-appt-1-100001' } }])
  })

  it('takes over a bono whose activation day differs, by client and pricing option', async () => {
    const writes: { table: string; op: string; values: unknown }[] = []
    const supabase = fakeSupabase({
      patients: [{ id: 'p1', external_reference: 'MB-100001' }],
      package_purchases: [{ id: 'b1', external_reference: 'MB-bono-100001-20260302-10-visits', sessions_used: 5, is_closed: false }],
    }, writes)
    const s = snapshot({
      clients: [{ Id: '100001', FirstName: 'Ana' }],
      clientInfo: [{ Id: '100001', services: [{ Id: 900, ProductId: 1500, Name: '10 visits', Count: 10, Remaining: 4, ActiveDate: '2026-03-01T00:00:00', ExpirationDate: '2099-01-01T00:00:00' }], contracts: [] }],
    })
    const plan = await mindbodyImporter({ supabase, accountId: 'acc', clinicId: 'c1', t }).plan('bonos', s, { who: 'patients', quietUpcoming: true })
    expect(stat(plan, 'Bonos')).toBe('0')
    await plan.apply(() => {}, () => false)
    expect(writes).toEqual([{ table: 'package_purchases', op: 'update', values: { sessions_used: 6, external_reference: 'MB-bono-100001-20260301-10-visits' } }])
  })
})
