import { describe, expect, it } from 'vitest'
import { isUnprocessedVisit } from '../../utils/appointmentStage'
import { awaitsNewDate, statusWithoutChangeRequest } from '../../utils/changeRequest'

const marked = { status: 'booked', confirmation_status: 'reschedule_requested' }

describe('A visit marked "Quiere cambiar"', () => {
  it('waits for a new date until they arrive or the visit ends another way', () => {
    expect(awaitsNewDate(marked)).toBe(true)
    expect(awaitsNewDate({ ...marked, checked_in_at: '2026-12-28T09:00:00Z' })).toBe(false)
    expect(awaitsNewDate({ ...marked, status: 'no_show' })).toBe(false)
    expect(awaitsNewDate({ status: 'booked', confirmation_status: 'confirmed' })).toBe(false)
  })

  it('goes back to waiting for an answer only if it was asked', () => {
    expect(statusWithoutChangeRequest({ confirmation_sent_at: null, reminder_sent_at: null })).toBeNull()
    expect(statusWithoutChangeRequest({ confirmation_sent_at: '2026-12-20T09:00:00Z' })).toBe('pending')
    expect(statusWithoutChangeRequest({ reminder_sent_at: '2026-12-20T09:00:00Z' })).toBe('pending')
  })

  it('is not a visit left to process once its time has passed', () => {
    const now = new Date('2026-12-28T19:00:00Z')
    expect(isUnprocessedVisit('resched', '2026-12-28T10:30:00Z', null, now)).toBe(false)
    expect(isUnprocessedVisit('pending', '2026-12-28T10:30:00Z', null, now)).toBe(true)
  })
})
