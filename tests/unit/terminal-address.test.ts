import { describe, expect, it } from 'vitest'
import { terminalAddressNeedsState } from '../../utils/terminalAddress'

describe('terminalAddressNeedsState', () => {
  it('asks for the province or state where Stripe refuses a location without it', () => {
    for (const c of ['ES', 'IT', 'US']) expect(terminalAddressNeedsState(c)).toBe(true)
  })
  it('does not ask for it where Stripe does not need it', () => {
    for (const c of ['FR', 'PT', 'DE', 'GB', null, undefined]) expect(terminalAddressNeedsState(c)).toBe(false)
  })
})
