import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StageFacts } from '../../composables/useAppointmentStage'

// stageLine prints the time a flow step was stamped. The calendar's hover card
// can hand it a stage from the latest copy of a visit and the facts from an
// older one, so the stamp can be missing: that used to be formatTime(null),
// which threw and took the calendar's render down (JAVASCRIPT-NUXT-36).

beforeAll(() => {
  vi.stubGlobal('useT', () => (en: string) => en)
})
afterAll(() => {
  vi.unstubAllGlobals()
})

const facts: StageFacts = {
  confirmation_status: null,
  checked_in_at: null,
  flow_with_practitioner_at: null,
  flow_checkout_at: null,
  confirmation_sent_at: null,
  reminder_sent_at: null,
}

async function stageLine() {
  const { useStageLabels } = await import('../../composables/useAppointmentStage')
  return useStageLabels().stageLine
}

describe('stageLine without the stamp its stage is named after', () => {
  for (const stage of ['arrived', 'withp', 'checkout'] as const) {
    it(`${stage}: falls back to the stage's label`, async () => {
      const line = (await stageLine())(facts, stage)
      expect(line.title).toBeTruthy()
      expect(line.title).not.toContain('Invalid')
    })
  }

  it('still prints the time when it is there', async () => {
    const line = (await stageLine())({ ...facts, checked_in_at: '2026-12-03T16:24:00Z' }, 'arrived')
    expect(line.title).toMatch(/^Arrived at \d\d:\d\d$/)
  })

  it('takes the arrival from a retired step when nobody marked the check-in', async () => {
    const line = (await stageLine())({ ...facts, flow_with_practitioner_at: '2026-12-03T16:24:00Z' }, 'arrived')
    expect(line.title).toMatch(/^Arrived at \d\d:\d\d$/)
  })
})
