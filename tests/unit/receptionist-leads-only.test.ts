import { describe, expect, it, vi } from 'vitest'

vi.mock('~/server/utils/requireGrowth', () => ({ hasReceptionist: () => true }))
const { toConfig } = await import('../../server/utils/receptionist')

// "Who it answers" (20261216085929_receptionist_leads_only.sql): a clinic can
// have the receptionist answer leads only. Every clinic that never chose
// keeps answering its patients, as it did before the setting existed.
describe('receptionist answers patients', () => {
  it('answers patients when the clinic never chose', () => {
    expect(toConfig(null).answersPatients).toBe(true)
    expect(toConfig({ account_id: 'a' } as never).answersPatients).toBe(true)
  })

  it('answers leads only when the clinic turned patients off', () => {
    expect(toConfig({ account_id: 'a', answers_patients: false } as never).answersPatients).toBe(false)
  })
})
