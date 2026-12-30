import { describe, expect, it } from 'vitest'
import { loadPayMonth } from '../../composables/usePayMonth'

// loadPayMonth (composables/usePayMonth.ts): the month's pay figures that
// Comisiones (web and app), Rentabilidad, a person's Retribución and the
// gestoría pack all read. These pin what it reads, what it makes of it, and
// that a failed read throws rather than coming back as "nobody earned
// anything".

type Result = { data: unknown; error: unknown }
type Tables = Record<string, Result | ((q: Query) => Result)>
interface Query { table: string; filters: string[] }

/** A Supabase client that answers each table from `tables`, whatever the filters. */
function fakeSupabase(tables: Tables) {
  const asked: string[] = []
  return {
    asked,
    client: {
      from(table: string) {
        asked.push(table)
        const q: Query = { table, filters: [] }
        const builder: Record<string, unknown> = {}
        for (const m of ['select', 'is', 'eq', 'neq', 'gte', 'gt', 'lt', 'in', 'order', 'range']) {
          builder[m] = (...args: unknown[]) => {
            q.filters.push(`${m}:${String(args[0])}`)
            return builder
          }
        }
        const settle = () => {
          const answer = tables[table]
          return typeof answer === 'function' ? answer(q) : answer ?? { data: [], error: null }
        }
        builder.maybeSingle = async () => {
          const r = settle()
          return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: r.error }
        }
        builder.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => {
          return Promise.resolve(settle()).then(resolve, reject)
        }
        return builder
      },
    } as never,
  }
}

const A = 'member-a'
const plan = { team_member_id: A, base_cents: 0, payments_pct: '10', sessions_pct: null, visit_cents: 0, tier_mode: 'reached', tiers: [], new_patient_cents: 0, sales_pct: '0' }
// Two visits this month, one by someone who had been in before; a payment on
// one of A's visits, one on a void invoice, and one nobody can be credited with.
const month = (): Tables => ({
  team_members: { data: [{ id: A, full_name: 'Ana Prueba', is_practitioner: true }], error: null },
  pay_plans: { data: [plan], error: null },
  payments: {
    data: [
      { amount_cents: 5000, method: 'card', invoices: { status: 'paid', appointments: { practitioner_id: A } }, patients: null },
      { amount_cents: 9900, method: 'card', invoices: { status: 'void', appointments: { practitioner_id: A } }, patients: null },
      { amount_cents: 2000, method: 'cash', invoices: null, patients: { default_practitioner_id: null } },
    ],
    error: null,
  },
  // The month's visits, or (with .in) who had been in before it.
  appointments: (q) =>
    q.filters.includes('in:patient_id')
      ? { data: [{ patient_id: 'patient-2' }], error: null }
      : { data: [{ id: 'visit-1', practitioner_id: A, patient_id: 'patient-1' }, { id: 'visit-2', practitioner_id: A, patient_id: 'patient-2' }], error: null },
  package_sessions: { data: [{ appointment_id: 'visit-1', amount_cents: 2450 }], error: null },
  invoices: { data: [{ appointment_id: 'visit-2', total_cents: 4000, status: 'paid' }], error: null },
  package_purchases: { data: [{ price_cents: 10000, created_by: A }], error: null },
  patient_memberships: { data: [], error: null },
})

describe('loadPayMonth', () => {
  it('keeps somebody removed since in the months they worked, and only those', async () => {
    const tables = month()
    tables.team_members = { data: [
      { id: A, full_name: 'Ana Prueba', is_practitioner: true, deleted_at: '2026-12-10T10:00:00Z' },
      { id: 'gone-with-nothing', full_name: 'Bea Prueba', is_practitioner: true, deleted_at: '2026-03-10T10:00:00Z' },
    ], error: null }
    const r = await loadPayMonth(fakeSupabase(tables).client, '2026-11', 'Europe/Madrid')
    expect(r.members.map((m) => m.id)).toEqual([A])

    // Removed before the month, but with something of theirs in it.
    tables.team_members = { data: [{ id: A, full_name: 'Ana Prueba', is_practitioner: true, deleted_at: '2026-10-10T10:00:00Z' }], error: null }
    expect((await loadPayMonth(fakeSupabase(tables).client, '2026-11', 'Europe/Madrid')).members.map((m) => m.id)).toEqual([A])
  })

  it('works out each person\'s facts from the month', async () => {
    const { client } = fakeSupabase(month())
    const r = await loadPayMonth(client, '2026-11', 'Europe/Madrid')
    expect(r.members.map((m) => m.id)).toEqual([A])
    expect(r.plans.get(A)?.payments_pct).toBe(10)
    expect(r.facts.get(A)).toEqual({ paymentsCents: 5000, visits: 2, sessionValueCents: 6450, newPatients: 1, salesCents: 10000,
      sessions: [{ id: 'visit-1', cents: 2450, own: false }, { id: 'visit-2', cents: 4000, own: false }] })
    expect(r.unattributedCents).toBe(2000)
  })

  it('takes the team from readMembers when given one, without reading team_members', async () => {
    const { client, asked } = fakeSupabase(month())
    const r = await loadPayMonth(client, '2026-11', 'Europe/Madrid', {
      readMembers: async () => ({ data: [{ id: A, full_name: 'Ana Prueba', is_practitioner: true }, { id: 'member-b', full_name: 'Bea Prueba', is_practitioner: false }], error: null }),
    })
    expect(asked).not.toContain('team_members')
    expect(r.members.map((m) => m.id)).toEqual([A, 'member-b'])
  })

  it('throws when the team cannot be read', async () => {
    const { client } = fakeSupabase(month())
    await expect(loadPayMonth(client, '2026-11', 'Europe/Madrid', { readMembers: async () => ({ data: null, error: new Error('no team') }) })).rejects.toThrow('no team')
  })

  it('throws when the pay plans cannot be read, rather than showing nobody with a plan', async () => {
    const { client } = fakeSupabase({ ...month(), pay_plans: { data: null, error: new Error('refused') } })
    await expect(loadPayMonth(client, '2026-11', 'Europe/Madrid')).rejects.toThrow('refused')
  })

  it('throws when earlier visits cannot be read, rather than counting everyone as new', async () => {
    const tables = month()
    const visits = tables.appointments as (q: Query) => Result
    tables.appointments = (q) => (q.filters.includes('in:patient_id') ? { data: null, error: new Error('timeout') } : visits(q))
    const { client } = fakeSupabase(tables)
    await expect(loadPayMonth(client, '2026-11', 'Europe/Madrid')).rejects.toThrow('timeout')
  })

  it('throws when the payments cannot be read', async () => {
    const { client } = fakeSupabase({ ...month(), payments: { data: null, error: new Error('payments down') } })
    await expect(loadPayMonth(client, '2026-11', 'Europe/Madrid')).rejects.toThrow('payments down')
  })

  it('marks a visit as their own patient only with the practitioner it is approved for', async () => {
    const own = (memberId: string): Tables => ({ ...month(), patient_own_claims: { data: [{ patient_id: 'patient-1', team_member_id: memberId }], error: null } })
    const mine = await loadPayMonth(fakeSupabase(own(A)).client, '2026-11', 'Europe/Madrid')
    expect(mine.facts.get(A)?.sessions?.map((x) => x.own)).toEqual([true, false])
    const theirs = await loadPayMonth(fakeSupabase(own('member-b')).client, '2026-11', 'Europe/Madrid')
    expect(theirs.facts.get(A)?.sessions?.map((x) => x.own)).toEqual([false, false])
  })

  it('gives a closed month back as it was closed, whatever has changed since', async () => {
    const facts = { paymentsCents: 1, visits: 1, sessionValueCents: 5000, newPatients: 0, salesCents: 0 }
    const { client } = fakeSupabase({ ...month(), month_closings: { data: [{ snapshot: { plans: { [A]: { ...plan, payments_pct: 40 } }, facts: { [A]: facts }, unattributedCents: 7 } }], error: null } })
    const r = await loadPayMonth(client, '2026-11', 'Europe/Madrid')
    expect(r.plans.get(A)?.payments_pct).toBe(40)
    expect(r.facts.get(A)).toEqual(facts)
    expect(r.unattributedCents).toBe(7)
  })

  it('throws when it cannot tell whether the month is closed', async () => {
    const { client } = fakeSupabase({ ...month(), month_closings: { data: null, error: new Error('closing down') } })
    await expect(loadPayMonth(client, '2026-11', 'Europe/Madrid')).rejects.toThrow('closing down')
  })
})
