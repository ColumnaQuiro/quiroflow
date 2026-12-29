import { describe, expect, it } from 'vitest'
import { readCancelVisit } from '../../utils/cancelVisitReads'

// What both cancel steps (the web's and the app's) know before they cancel.
// A read that fails has to come back as "not known": taken for a zero, the
// visit is cancelled with its payment or its bono session still on it.

const visit = { id: 'v1', patient_id: 'p1', appointment_type_id: 'aj', practitioner_id: 'marta', starts_at: '2026-12-28T09:00:00Z', ends_at: '2026-12-28T09:30:00Z' }
const opts = { accountId: 'a1', clinicId: 'c1', canSeeMoney: true }
const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  created_at: '2026-12-01T09:00:00Z',
  appointment_type_id: null,
  practitioner_id: null,
  appointment_type_name: null,
  practitioner_name: null,
  preferred_time_from: null,
  preferred_time_to: null,
  ...extra,
})

/** A client that answers each table (or RPC) with what the test says. */
function client(answers: Record<string, { data?: unknown; error?: unknown }>) {
  const asked: string[] = []
  const answer = (name: string) => {
    asked.push(name)
    const result = { data: null, error: null, ...answers[name] }
    const query: any = new Proxy(() => query, {
      get: (_, key) => (key === 'then' ? (ok: any, no: any) => Promise.resolve(result).then(ok, no) : () => query),
    })
    return query
  }
  return { asked, supabase: { from: answer, rpc: answer } }
}

describe('readCancelVisit', () => {
  it('finds the bono session already drawn on the visit', async () => {
    const { supabase } = client({
      accounts: { data: { cancellation_fee_cents: 1500, waitlist_offer_mode: 'all_at_once' } },
      package_sessions: { data: { package_purchases: { package_name: 'Bono 10' } } },
    })
    const r = await readCancelVisit(supabase, visit, opts)
    expect(r).toMatchObject({ failed: false, feeCents: 1500, offerToAll: true, bonoSession: { packageName: 'Bono 10' }, prepaidCents: 0 })
  })

  it('keeps a session whose bono has no name to show', async () => {
    const { supabase } = client({ package_sessions: { data: { package_purchases: null } } })
    expect((await readCancelVisit(supabase, visit, opts)).bonoSession).toEqual({ packageName: null })
  })

  it.each(['accounts', 'package_sessions', 'invoices'])('does not know the money when %s cannot be read', async (table) => {
    const { supabase } = client({ [table]: { error: { message: 'down' } } })
    expect((await readCancelVisit(supabase, visit, opts)).failed).toBe(true)
  })

  it('does not ask about money for someone who may not move it', async () => {
    const { supabase, asked } = client({ invoices: { error: { message: 'down' } } })
    expect((await readCancelVisit(supabase, visit, { ...opts, canSeeMoney: false })).failed).toBe(false)
    expect(asked).not.toContain('invoices')
  })

  it('does not hold the cancellation up over the waitlist', async () => {
    const { supabase } = client({ waitlist_waiting_in_clinic: { error: { message: 'down' } } })
    expect(await readCancelVisit(supabase, visit, opts)).toMatchObject({ failed: false, waitlistFailed: true, fitting: [] })
  })

  it('leaves out the patient giving the slot up, as the server does', async () => {
    const { supabase } = client({
      waitlist_waiting_in_clinic: { data: [entry('w1'), entry('w2')] },
      waitlist_entries: { data: [{ id: 'w1', patient_id: 'p1' }] },
    })
    expect((await readCancelVisit(supabase, visit, opts)).fitting.map((w) => w.id)).toEqual(['w2'])
  })

  it('keeps the queue in order, and names only who may be seen', async () => {
    const { supabase } = client({
      waitlist_waiting_in_clinic: { data: [entry('w1'), entry('w2', { practitioner_id: 'javier' }), entry('w3', { practitioner_id: 'marta' })] },
      waitlist_entries: { data: [{ id: 'w1', patients: null }, { id: 'w3', patients: { first_name: 'Montse', last_name: 'Aguilar' } }] },
    })
    const r = await readCancelVisit(supabase, visit, opts)
    expect(r.fitting.map((w) => w.id)).toEqual(['w1', 'w3'])
    expect([...r.names.keys()]).toEqual(['w3'])
  })
})
