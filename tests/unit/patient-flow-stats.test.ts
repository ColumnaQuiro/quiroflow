import { describe, expect, it } from 'vitest'
import { arrivalWasMarked, flowReport, formatFlowMinutes, STAY_BUCKETS, summariseFlowStage, visitStages } from '../../utils/patientFlowStats'

const at = (hhmm: string) => `2026-10-09T${hhmm}:00Z`
const visit = (starts: string, checkedIn: string | null, withP: string | null, checkout: string | null, practitionerId: string | null = 'p1') => ({
  starts_at: at(starts),
  practitioner_id: practitionerId,
  checked_in_at: checkedIn ? at(checkedIn) : null,
  flow_with_practitioner_at: withP ? at(withP) : null,
  flow_checkout_at: checkout ? at(checkout) : null,
})
// A visit marked the way it is since 6 Dec 2026: the arrival, then processed.
const processed = (starts: string, checkedIn: string | null, completed: string | null, practitionerId: string | null = 'p1') => ({
  ...visit(starts, checkedIn, null, null, practitionerId),
  completed_at: completed ? at(completed) : null,
})

describe('the stages of one visit', () => {
  it('measures stay, wait, delay, session and arrival in minutes on a visit marked with the former steps', () => {
    // Booked 10:00, arrived 09:55, went in 10:12, out 10:40.
    expect(visitStages(visit('10:00', '09:55', '10:12', '10:40'))).toEqual({ stay: 45, wait: 17, delay: 12, session: 28, arrival: -5 })
  })

  it('measures the stay from arrival to processed on a visit marked with the arrival alone', () => {
    // Booked 10:00, arrived 10:03, processed 10:41.
    expect(visitStages(processed('10:00', '10:03', '10:41'))).toEqual({ stay: 38, wait: null, delay: null, session: null, arrival: 3 })
  })

  it('ends the session at the processing on a visit marked «En consulta» with no checkout', () => {
    // Booked 10:00, arrived 09:55, went in 10:05, processed 10:35.
    expect(visitStages({ ...visit('10:00', '09:55', '10:05', null), completed_at: at('10:35') })).toEqual({ stay: 40, wait: 10, delay: 5, session: 30, arrival: -5 })
  })

  it('takes the checkout, not the later processing, as the end of a former-steps stay', () => {
    expect(visitStages({ ...visit('10:00', '09:55', '10:12', '10:40'), completed_at: at('11:30') }).stay).toBe(45)
  })

  it('never reports negative delay when someone is seen early', () => {
    expect(visitStages(visit('10:00', '09:40', '09:50', '10:20')).delay).toBe(0)
  })

  it('drops a stage whose stamps are out of order or hours apart, not the whole visit', () => {
    // Checkout forgotten until closing time: session dropped, wait kept.
    const s = visitStages(visit('10:00', '09:58', '10:05', '19:30'))
    expect(s.session).toBeNull()
    expect(s.wait).toBe(7)
    // With-practitioner stamped before check-in.
    expect(visitStages(visit('10:00', '10:05', '10:01', '10:30')).wait).toBeNull()
  })

  it('leaves out what was not stamped', () => {
    expect(visitStages(visit('10:00', '09:58', null, null))).toEqual({ stay: null, wait: null, delay: null, session: null, arrival: -2 })
  })

  it('does not measure an arrival the charge stamped rather than a person', () => {
    // Charged during the visit with nobody having marked the arrival: stamped then.
    expect(arrivalWasMarked(processed('10:00', '10:20', '10:20'))).toBe(false)
    expect(visitStages(processed('10:00', '10:20', '10:21'))).toMatchObject({ stay: null, arrival: null })
    // Processed after it ended: stamped at the booked start.
    expect(arrivalWasMarked(processed('10:00', '10:00', '18:00'))).toBe(false)
    // A real arrival.
    expect(arrivalWasMarked(processed('10:00', '09:57', '10:35'))).toBe(true)
  })
})

describe('the report', () => {
  it('summarises averages, medians and the distribution', () => {
    const s = summariseFlowStage([2, 4, 6, 12, 30])
    expect(s.count).toBe(5)
    expect(s.average).toBeCloseTo(10.8)
    expect(s.median).toBe(6)
    expect(s.buckets).toEqual([0.4, 0.2, 0.2, 0, 0.2])
  })

  it('counts only checked-in visits, groups by practitioner, and gives the on-time share', () => {
    const r = flowReport([
      visit('10:00', '09:55', '10:02', '10:30', 'p1'),
      visit('11:00', '10:58', '11:20', '11:45', 'p1'),
      visit('12:00', '11:59', '12:04', '12:30', 'p2'),
      processed('13:00', '13:08', '13:40', 'p2'), // arrived 8 late
      visit('14:00', null, null, null, 'p2'), // never checked in: not part of the flow
    ])
    expect(r.tracked).toBe(4)
    // Arrivals -5, -2, -1 and +8: three no more than 5 min late.
    expect(r.onTime).toBeCloseTo(3 / 4)
    expect(r.formerSteps).toBe(true)
    expect(r.stages.stay.count).toBe(4)
    expect(r.byPractitioner[0]).toMatchObject({ practitionerId: 'p1', visits: 2, stay: 41, wait: 14.5, delay: 11, session: 26.5 })
    expect(r.byPractitioner[1]).toMatchObject({ practitionerId: 'p2', visits: 2, stay: 31.5, wait: 5 })
  })

  it('has no former steps to show once every visit is marked with the arrival alone', () => {
    const r = flowReport([processed('10:00', '09:58', '10:40'), processed('11:00', '11:02', '11:20')])
    expect(r.formerSteps).toBe(false)
    expect(r.stages.wait.count).toBe(0)
    expect(r.stages.stay.average).toBe(30)
    // The stay spreads over quarter hours, not five-minute waits.
    expect(r.stages.stay.buckets).toHaveLength(STAY_BUCKETS.length)
    expect(r.stages.stay.buckets).toEqual([0, 1 / 2, 1 / 2, 0, 0])
  })

  it('is empty, not zero, with nothing to measure', () => {
    const r = flowReport([])
    expect(r.tracked).toBe(0)
    expect(r.onTime).toBeNull()
    expect(r.stages.wait.average).toBeNull()
    expect(r.stages.stay.average).toBeNull()
    expect(r.formerSteps).toBe(false)
  })
})

describe('formatting minutes', () => {
  it('reads as minutes, then hours', () => {
    expect(formatFlowMinutes(4.4)).toBe('4 min')
    expect(formatFlowMinutes(65)).toBe('1 h 05 min')
    expect(formatFlowMinutes(-3)).toBe('-3 min')
    expect(formatFlowMinutes(null)).toBe('–')
  })
})
