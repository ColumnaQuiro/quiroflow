import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A visit cancelled by the server gives back a bono session already drawn on
// it, before anything is told about the cancellation, and whatever goes wrong
// with that never stops the rest.
const order: string[] = []
vi.mock('~/server/utils/automationEngine', () => ({
  automationEvent: async () => void order.push('runs in flight'),
  dispatchPatientRule: async () => {},
}))
vi.mock('~/server/utils/evaluateAutomationFilters', () => ({ ruleFiltersMatch: async () => false }))
vi.mock('~/server/utils/waitlistOffer', () => ({ offerCancelledSlotIfAutomatic: async () => void order.push('waiting list') }))
vi.mock('~/server/utils/staffPush', () => ({ pushAppointmentEvent: async () => void order.push('staff push') }))
vi.mock('~/server/utils/automationAtomRules', () => ({ rulesForRaisedEvent: async () => [] }))

const { afterUnattendedCancellation } = await import('../../server/utils/unattendedCancellation')
const { returnBonoSessionOfCancelledVisit } = await import('../../server/utils/returnBonoSession')

const VISIT = '22222222-2222-4222-8222-222222222222'

function serviceWith(rpc: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>) {
  const patients = { select: () => patients, eq: () => patients, maybeSingle: async () => ({ data: { id: 'p-1' } }) }
  return { from: () => patients, rpc: vi.fn(rpc) }
}

let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  order.length = 0
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => logged.mockRestore())

describe('a bono session drawn on a visit the server cancels', () => {
  it('goes back before anyone is told', async () => {
    const service = serviceWith(async () => {
      order.push('bono session')
      return { data: { session_returned: true }, error: null }
    })
    await afterUnattendedCancellation(service, 'https://app.example', 'acc-1', VISIT, 'p-1')
    expect(service.rpc).toHaveBeenCalledExactlyOnceWith('return_visit_bono_session', { p_appointment_id: VISIT })
    expect(order).toEqual(['bono session', 'staff push', 'runs in flight', 'waiting list'])
    expect(logged).not.toHaveBeenCalled()
  })

  it('refused or unreachable, is logged with the visit and stops nothing else', async () => {
    const refused = serviceWith(async () => ({ data: null, error: { message: 'This charge has a payment recorded', hint: 'has_payment' } }))
    await afterUnattendedCancellation(refused, 'https://app.example', 'acc-1', VISIT, 'p-1')
    expect(order).toEqual(['staff push', 'runs in flight', 'waiting list'])
    expect(logged.mock.calls.flat().join(' ')).toContain(VISIT)
    expect(logged.mock.calls.flat().join(' ')).toContain('has_payment')

    logged.mockClear()
    const down = serviceWith(async () => {
      throw new Error('fetch failed')
    })
    expect(await returnBonoSessionOfCancelledVisit(down, VISIT)).toBe(false)
    expect(logged.mock.calls.flat().join(' ')).toContain('fetch failed')
  })

  it('says whether there was one to give back', async () => {
    const answer = (session_returned: boolean) => serviceWith(async () => ({ data: { session_returned }, error: null }))
    expect(await returnBonoSessionOfCancelledVisit(answer(true), VISIT)).toBe(true)
    expect(await returnBonoSessionOfCancelledVisit(answer(false), VISIT)).toBe(false)
    expect(logged).not.toHaveBeenCalled()
  })
})
