import { describe, expect, it, vi } from 'vitest'
import { chargeWhileRaising, readAhead, type RaisedReceipt } from '../../mobile/utils/tapCharge'

// A Tap to Pay charge whose card screen is up while the receipt is still
// being raised. What must never happen: a card charged for a receipt that is
// not there, or for another amount.

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function phone(collect: () => Promise<unknown>) {
  const calls: string[] = []
  const step = (name: string, fn: () => Promise<unknown> = async () => {}) => vi.fn(async () => {
    calls.push(name)
    return await fn()
  })
  return {
    calls,
    steps: {
      collect: step('collect', collect),
      stopCollecting: step('stop'),
      collected: () => void calls.push('collected'),
      attach: vi.fn(async (id: string) => void calls.push(`attach ${id}`)),
      confirm: step('confirm'),
    },
  }
}

describe('chargeWhileRaising', () => {
  it('shows the card screen before the receipt exists, and confirms only once it is tied to it', async () => {
    const receipt = deferred<RaisedReceipt>()
    const { calls, steps } = phone(async () => {})
    const done = chargeWhileRaising(receipt.promise, steps)
    await vi.waitFor(() => expect(calls).toEqual(['collect', 'collected']))
    receipt.resolve('inv-1')
    expect(await done).toBe('confirmed')
    expect(calls).toEqual(['collect', 'collected', 'attach inv-1', 'confirm'])
  })

  it('does not charge a card when the server refuses the amount', async () => {
    const { steps } = phone(async () => {})
    steps.attach.mockRejectedValue(Object.assign(new Error('changed'), { statusCode: 409 }))
    await expect(chargeWhileRaising(Promise.resolve('inv-1'), steps)).rejects.toMatchObject({ statusCode: 409 })
    expect(steps.confirm).not.toHaveBeenCalled()
  })

  it.each([
    ['no receipt could be raised', null, null],
    ['credit settled it', 'settled', 'settled'],
  ] as const)('takes the card screen away when %s, asking until it goes', async (_why, raised, outcome) => {
    const screen = deferred<undefined>()
    const { steps } = phone(() => screen.promise)
    // The first ask comes while the screen is still on its way up.
    steps.stopCollecting.mockImplementation(async () => {
      if (steps.stopCollecting.mock.calls.length >= 3) screen.reject(new Error('Canceled'))
    })
    expect(await chargeWhileRaising(Promise.resolve(raised), steps, 1)).toBe(outcome)
    expect(steps.stopCollecting).toHaveBeenCalledTimes(3)
    expect(steps.attach).not.toHaveBeenCalled()
    expect(steps.confirm).not.toHaveBeenCalled()
  })

  it('does not charge a card read just as the receipt failed', async () => {
    const receipt = deferred<RaisedReceipt>()
    const { steps } = phone(async () => {})
    const done = chargeWhileRaising(receipt.promise, steps, 1)
    receipt.reject(new Error('offline'))
    expect(await done).toBeNull()
    expect(steps.attach).not.toHaveBeenCalled()
    expect(steps.confirm).not.toHaveBeenCalled()
  })

  it('waits for the receipt being written before saying the card was cancelled', async () => {
    const receipt = deferred<RaisedReceipt>()
    const { steps } = phone(async () => {
      throw new Error('Canceled')
    })
    let ended = false
    const done = chargeWhileRaising(receipt.promise, steps).catch((e: Error) => {
      ended = true
      return e.message
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(ended).toBe(false)
    receipt.resolve('inv-1')
    expect(await done).toBe('Canceled')
    expect(steps.confirm).not.toHaveBeenCalled()
  })
})

describe('readAhead', () => {
  const opened = Promise.resolve({ clientSecret: 'pi_1_secret' })

  it('reads the charge only once the phone is connected', async () => {
    const connected = deferred<undefined>()
    const prepare = vi.fn(async () => {})
    const done = readAhead(opened, connected.promise, prepare)
    await opened
    await Promise.resolve()
    expect(prepare).not.toHaveBeenCalled()
    connected.resolve(undefined)
    await done
    expect(prepare).toHaveBeenCalledExactlyOnceWith('pi_1_secret')
  })

  it('has nothing to read when the charge could not be opened', async () => {
    const prepare = vi.fn(async () => {})
    await readAhead(Promise.resolve(null), Promise.resolve(), prepare)
    expect(prepare).not.toHaveBeenCalled()
  })

  it.each([
    ['the phone does not connect', () => Promise.reject(new Error('no reader')), async () => {}],
    ['the charge cannot be read', () => Promise.resolve(), async () => Promise.reject(new Error('offline'))],
  ])('leaves it for the press when %s', async (_why, connect, prepare) => {
    await expect(readAhead(opened, connect(), prepare)).resolves.toBeUndefined()
  })
})
