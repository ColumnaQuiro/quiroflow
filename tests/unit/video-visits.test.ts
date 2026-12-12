import { describe, it, expect } from 'vitest'
import { videoRoomExpiry, videoVisitState, type VideoVisit } from '../../server/utils/videoVisits'

// What the patient's /v/<code> page shows, and whether they may go in: the
// waiting room opens N minutes before, the call only once the professional
// has started it, and nothing after it ends or once the visit is cancelled.

const START = new Date('2027-01-11T10:00:00Z')
const END = new Date('2027-01-11T10:30:00Z')
const min = (n: number) => new Date(START.getTime() + n * 60_000)

function visit(over: Partial<VideoVisit> = {}): VideoVisit {
  return {
    appointmentId: 'a1',
    accountId: 'acc',
    patientId: 'p1',
    joinCode: 'abcdef0123456789',
    roomName: null,
    startedAt: null,
    patientJoinedAt: null,
    endedAt: null,
    startsAt: START.toISOString(),
    endsAt: END.toISOString(),
    status: 'booked',
    deleted: false,
    online: true,
    opensMinutesBefore: 10,
    typeName: 'Primera visita',
    practitionerName: 'Laura Gómez',
    clinicName: 'Clínica Ejemplo',
    clinicTimezone: 'Europe/Madrid',
    patientFirstName: 'Ana',
    patientLastName: null,
    ...over,
  }
}

describe('videoVisitState', () => {
  it('is too early until the waiting room opens', () => {
    expect(videoVisitState(visit(), min(-11))).toBe('too_early')
    expect(videoVisitState(visit(), min(-10))).toBe('waiting')
    expect(videoVisitState(visit({ opensMinutesBefore: 0 }), min(-1))).toBe('too_early')
  })

  it('waits until the professional starts, however late', () => {
    expect(videoVisitState(visit(), min(5))).toBe('waiting')
    expect(videoVisitState(visit(), min(80))).toBe('waiting')
    expect(videoVisitState(visit(), min(91))).toBe('ended')
  })

  it('is live once started, also when started early or late', () => {
    expect(videoVisitState(visit({ startedAt: min(-5).toISOString() }), min(-4))).toBe('live')
    expect(videoVisitState(visit({ startedAt: min(70).toISOString() }), min(100))).toBe('live')
  })

  it('ends when ended from QuiroFlow', () => {
    expect(videoVisitState(visit({ startedAt: min(0).toISOString(), endedAt: min(25).toISOString() }), min(26))).toBe('ended')
  })

  it('never opens a cancelled, missed, deleted or no-longer-online visit', () => {
    expect(videoVisitState(visit({ status: 'cancelled' }), min(0))).toBe('cancelled')
    expect(videoVisitState(visit({ status: 'no_show' }), min(0))).toBe('cancelled')
    expect(videoVisitState(visit({ deleted: true, startedAt: min(0).toISOString() }), min(1))).toBe('cancelled')
    expect(videoVisitState(visit({ online: false }), min(0))).toBe('not_online')
  })
})

describe('videoRoomExpiry', () => {
  it('lasts an hour past the end, or an hour from a late start', () => {
    expect(videoRoomExpiry(visit(), min(0)).toISOString()).toBe(new Date(END.getTime() + 60 * 60_000).toISOString())
    expect(videoRoomExpiry(visit(), min(120)).toISOString()).toBe(min(180).toISOString())
  })
})
