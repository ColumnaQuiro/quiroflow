import { describe, expect, it, vi } from 'vitest'
import { recordOnAccountPayment } from '../../utils/onAccountPayment'
import { closedCashDays } from '../../utils/closedCashDays'
import { visitSessionTaken } from '../../utils/visitSessionTaken'

const t = (en: string) => en
const base = { accountId: 'acc', patientId: 'pat', teamMemberId: 'tm', amountCents: 5000, method: 'card' }

function fakeSupabase(refuse: { payments?: string; account_credits?: string } = {}) {
  const writes: { table: string; row: any }[] = []
  const client = {
    from: (table: 'payments' | 'account_credits') => ({
      insert: (row: any) => {
        const error = refuse[table] ? { message: refuse[table] } : null
        if (!error) writes.push({ table, row })
        const result = { data: error ? null : { id: 'pay-1' }, error }
        return Object.assign(Promise.resolve(result), { select: () => ({ single: async () => result }) })
      },
    }),
  }
  return { client, writes }
}

describe('money kept on account', () => {
  it('is a payment on the day it came in, its factura, and the credit that restates it', async () => {
    const { client, writes } = fakeSupabase()
    const issueFactura = vi.fn(async () => null)
    const done = await recordOnAccountPayment(client, { issueFactura, t }, { ...base, reason: 'Deposit', paidAt: '2026-12-22T11:00:00.000Z' })
    expect(done).toEqual({ paymentId: 'pay-1', problem: null })
    expect(writes.find((w) => w.table === 'payments')!.row).toMatchObject({ amount_cents: 5000, purpose: 'on_account', invoice_id: null, paid_at: '2026-12-22T11:00:00.000Z' })
    expect(writes.find((w) => w.table === 'account_credits')!.row).toEqual([expect.objectContaining({ amount_cents: 5000, payment_id: 'pay-1', reason: 'Deposit', created_by: 'tm' })])
    expect(issueFactura).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'pay-1', purpose: 'on_account' }))
  })

  it('leaves today to the database', async () => {
    const { client, writes } = fakeSupabase()
    await recordOnAccountPayment(client, { issueFactura: async () => null, t }, base)
    expect(writes.find((w) => w.table === 'payments')!.row).not.toHaveProperty('paid_at')
  })

  it('gives no credit, and no factura, for a payment that was refused', async () => {
    const { client, writes } = fakeSupabase({ payments: 'denied' })
    const issueFactura = vi.fn(async () => null)
    const done = await recordOnAccountPayment(client, { issueFactura, t }, base)
    expect(done.paymentId).toBeNull()
    expect(done.problem).toContain('denied')
    expect(writes).toHaveLength(0)
    expect(issueFactura).not.toHaveBeenCalled()
  })

  it('says so when the money went in and the credit did not', async () => {
    const { client } = fakeSupabase({ account_credits: 'denied' })
    const issueFactura = vi.fn(async () => null)
    const done = await recordOnAccountPayment(client, { issueFactura, t }, base)
    expect(done.paymentId).toBe('pay-1')
    expect(done.problem).toContain('credit could not be added')
    expect(issueFactura).toHaveBeenCalledOnce()
  })
})

describe('the session a visit took', () => {
  const bono = { package_name: 'Plan 24', sessions_used: 2, sessions_total: 24 }

  it('says what is left on it', () => {
    expect(visitSessionTaken({ packageName: 'Plan 24' }, [bono])).toEqual({ packageName: 'Plan 24', left: { remaining: 22, total: 24 } })
  })

  it('gives no count when two bonos share the name, or it is used up', () => {
    expect(visitSessionTaken({ packageName: 'Plan 24' }, [bono, bono])!.left).toBeNull()
    expect(visitSessionTaken({ packageName: 'Plan 24' }, [])!.left).toBeNull()
  })

  it('is nothing for a visit no bono covers', () => {
    expect(visitSessionTaken(null, [bono])).toBeNull()
  })
})

describe('days whose cash was counted and closed', () => {
  const at = (day: string, hour: string) => new Date(`${day}T${hour}:00`).toISOString()
  function withShifts(shifts: { opened_at: string; closed_at: string }[]) {
    const query: any = {}
    for (const step of ['select', 'eq', 'not', 'lt']) query[step] = () => query
    query.gt = async () => ({ data: shifts })
    return { from: () => query }
  }

  it('names only the days a closed shift covers', async () => {
    const client = withShifts([{ opened_at: at('2026-12-22', '09:00'), closed_at: at('2026-12-22', '20:00') }])
    expect(await closedCashDays(client, 'acc', ['2026-12-21', '2026-12-22'])).toEqual(['2026-12-22'])
  })

  it('reads nothing when no day is asked for', async () => {
    expect(await closedCashDays({ from: () => { throw new Error('read') } }, 'acc', [])).toEqual([])
  })
})
