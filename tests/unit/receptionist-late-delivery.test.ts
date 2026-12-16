import { describe, expect, it } from 'vitest'
import { deliveredLate, LATE_DELIVERY_MINUTES, whatsappSentAt } from '../../utils/receptionistAutoReply'

// The burst WhatsApp delivers right after a number is connected carries each
// message's real send time in Meta's `timestamp`; the row's created_at is when
// it reached us. On 16 Dec 2026 a receptionist switched on an hour later
// answered sixteen of those at once, some days old.
describe('whatsappSentAt', () => {
  it("reads Meta's seconds since the epoch", () => {
    expect(whatsappSentAt('1765872000')).toBe('2025-12-16T08:00:00.000Z')
    expect(whatsappSentAt(1765872000)).toBe('2025-12-16T08:00:00.000Z')
  })

  it('is null when there is nothing readable', () => {
    expect(whatsappSentAt(undefined)).toBeNull()
    expect(whatsappSentAt(null)).toBeNull()
    expect(whatsappSentAt('')).toBeNull()
    expect(whatsappSentAt('abc')).toBeNull()
    expect(whatsappSentAt('0')).toBeNull()
  })
})

describe('deliveredLate', () => {
  const arrived = '2026-12-16T08:11:00.000Z'

  it('a message delivered seconds after it was sent is new', () => {
    expect(deliveredLate({ createdAt: arrived, sentAt: '2026-12-16T08:10:52.000Z' })).toBe(false)
  })

  it('one that waited days for the number to connect is late', () => {
    expect(deliveredLate({ createdAt: arrived, sentAt: '2026-12-13T19:40:00.000Z' })).toBe(true)
  })

  it('one that waited past the limit during the re-registration is late', () => {
    const sent = new Date(new Date(arrived).getTime() - (LATE_DELIVERY_MINUTES + 1) * 60_000).toISOString()
    expect(deliveredLate({ createdAt: arrived, sentAt: sent })).toBe(true)
  })

  it('one within the limit is still answered', () => {
    const sent = new Date(new Date(arrived).getTime() - (LATE_DELIVERY_MINUTES - 1) * 60_000).toISOString()
    expect(deliveredLate({ createdAt: arrived, sentAt: sent })).toBe(false)
  })

  it('an unknown send time (older rows, the app chat) is never late', () => {
    expect(deliveredLate({ createdAt: arrived, sentAt: null })).toBe(false)
    expect(deliveredLate({ createdAt: arrived, sentAt: undefined })).toBe(false)
  })
})
