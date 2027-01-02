import { describe, expect, it } from 'vitest'
import { isTransientSupabaseStatus, withTransientRetry } from '~/server/utils/supabaseRetry'

const ok = { data: [{ rule_id: 'r' }], error: null, status: 201 }
const bad = (status: number) => ({ data: null, error: { message: `http_${status}` }, status })

function calls<T>(results: T[]) {
  let n = 0
  const run = () => Promise.resolve(results[Math.min(n++, results.length - 1)])
  return { run, count: () => n }
}
const noSleep = { sleep: async () => {} }

describe('isTransientSupabaseStatus', () => {
  it('counts a gateway error or a failed fetch, not an answer', () => {
    expect(isTransientSupabaseStatus(502)).toBe(true)
    expect(isTransientSupabaseStatus(503)).toBe(true)
    expect(isTransientSupabaseStatus(0)).toBe(true)
    expect(isTransientSupabaseStatus(409)).toBe(false)
    expect(isTransientSupabaseStatus(400)).toBe(false)
    expect(isTransientSupabaseStatus(201)).toBe(false)
  })
})

describe('withTransientRetry', () => {
  it('asks again after a 502 and returns the answer', async () => {
    const c = calls([bad(502), ok])
    expect(await withTransientRetry(c.run, noSleep)).toBe(ok)
    expect(c.count()).toBe(2)
  })

  it('does not repeat a call that succeeded', async () => {
    const c = calls([ok])
    await withTransientRetry(c.run, noSleep)
    expect(c.count()).toBe(1)
  })

  it('does not repeat a 4xx', async () => {
    const c = calls([bad(409), ok])
    expect((await withTransientRetry(c.run, noSleep)).status).toBe(409)
    expect(c.count()).toBe(1)
  })

  it('gives up after the attempts and returns the last failure', async () => {
    const c = calls([bad(502)])
    const waits: number[] = []
    const result = await withTransientRetry(c.run, { attempts: 3, delayMs: 100, sleep: async (ms) => { waits.push(ms) } })
    expect(result.status).toBe(502)
    expect(c.count()).toBe(3)
    expect(waits).toEqual([100, 200])
  })
})
