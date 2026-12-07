import { describe, expect, it } from 'vitest'
import { leadsPeriodRange } from '../../composables/useGrowthLeads'

// The Leads board's period dropdown: which arrivals each choice keeps.
describe('leadsPeriodRange', () => {
  const now = new Date(2026, 11, 7, 10, 30)

  it('counts the last N days back from now, with no end', () => {
    expect(leadsPeriodRange('30', '', '', now)).toEqual({ since: new Date(now.getTime() - 30 * 86_400_000).toISOString() })
    expect(leadsPeriodRange('7', '', '', now).until).toBeUndefined()
  })

  it('starts this month on the 1st', () => {
    expect(leadsPeriodRange('month', '', '', now)).toEqual({ since: new Date(2026, 11, 1).toISOString() })
  })

  it('includes both days of a custom range, and leaves out an end not given', () => {
    expect(leadsPeriodRange('custom', '2026-11-01', '2026-11-30', now)).toEqual({
      since: new Date(2026, 10, 1).toISOString(),
      until: new Date(2026, 11, 1).toISOString(),
    })
    expect(leadsPeriodRange('custom', '2026-11-01', '', now)).toEqual({ since: new Date(2026, 10, 1).toISOString(), until: undefined })
  })
})
