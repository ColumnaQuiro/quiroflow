import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BONO_ROUNDING_SLACK_CENTS, bonoVisitChargeStatus } from '../../utils/bonoVisitCharge'

const withBalance = (data: number | null) => ({ rpc: async () => ({ data }) })

describe('a bono session and the cents rounding leaves', () => {
  it('is paid when the prepaid money is a few cents short', async () => {
    expect(await bonoVisitChargeStatus(withBalance(3495), 'p', 3500, 0)).toBe('paid')
  })

  it('is paid when the money covers it exactly', async () => {
    expect(await bonoVisitChargeStatus(withBalance(3500), 'p', 3500, 0)).toBe('paid')
  })

  it('stays owed when real money is missing', async () => {
    expect(await bonoVisitChargeStatus(withBalance(3250), 'p', 3500, 0)).toBe('unpaid')
    expect(await bonoVisitChargeStatus(withBalance(0), 'p', 3500, 0)).toBe('unpaid')
  })

  it('stops exactly at the slack', async () => {
    expect(await bonoVisitChargeStatus(withBalance(3500 - BONO_ROUNDING_SLACK_CENTS), 'p', 3500, 0)).toBe('paid')
    expect(await bonoVisitChargeStatus(withBalance(3499 - BONO_ROUNDING_SLACK_CENTS), 'p', 3500, 0)).toBe('unpaid')
  })

  it('applies to the fallback balance too', async () => {
    expect(await bonoVisitChargeStatus(withBalance(null), 'p', 3500, 3495)).toBe('paid')
  })

  it('is the number the database uses', () => {
    const sql = readFileSync('supabase/migrations/20261230130000_bono_rounding_is_not_a_debt.sql', 'utf8')
    expect(sql).toContain(`select ${BONO_ROUNDING_SLACK_CENTS} `)
  })
})
