import { describe, expect, it } from 'vitest'
import { bonoClaimMissedMessage, canDrawOnBono, noBonoPermissionMessage } from '../../utils/bonoClaim'

const t = (en: string) => en

// A client whose re-read of the bono returns this count.
const clientReading = (sessionsUsed: number | null) => ({
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: sessionsUsed === null ? null : { sessions_used: sessionsUsed } }),
      }),
    }),
  }),
})

describe('canDrawOnBono', () => {
  it('mirrors the RLS on package_purchases: packages_edit or billing_config', () => {
    expect(canDrawOnBono(p => p === 'packages_edit')).toBe(true)
    expect(canDrawOnBono(p => p === 'billing_config')).toBe(true)
    // A practitioner who can bill but not touch bonos.
    expect(canDrawOnBono(p => p === 'billing_access')).toBe(false)
  })

  it('names the permission to turn on', () => {
    expect(noBonoPermissionMessage(t)).toContain('Sell and edit bonos')
  })
})

describe('bonoClaimMissedMessage', () => {
  it('reports a race when the count moved', async () => {
    expect(await bonoClaimMissedMessage(clientReading(4), 'b', 3, t)).toBe('Someone just used a session from this bono. Try again.')
  })

  it('does not blame someone else when the count did not move -- the write was refused', async () => {
    const message = await bonoClaimMissedMessage(clientReading(3), 'b', 3, t)
    expect(message).not.toContain('Someone just used')
    expect(message).toContain('the bono is unchanged')
  })

  it('does not claim a race when the bono cannot be read at all', async () => {
    expect(await bonoClaimMissedMessage(clientReading(null), 'b', 3, t)).not.toContain('Someone just used')
  })
})
