import { describe, it, expect } from 'vitest'
import { newestInboundOf } from '../../utils/receptionistFollowThrough'

// How far the receptionist marks a conversation read when someone already
// answered it, so the tick stops sending it back every minute.
describe('newestInboundOf', () => {
  it('is their newest message, whatever order the two channels come in', () => {
    expect(newestInboundOf([
      { direction: 'inbound', created_at: '2026-12-14T16:00:00.000Z' },
      { direction: 'outbound', created_at: '2026-12-14T16:06:23.163Z' },
      { direction: 'inbound', created_at: '2026-12-14T16:05:00.000Z' },
      { direction: 'inbound', created_at: '2026-12-14T15:00:00.000Z' },
    ])).toBe('2026-12-14T16:05:00.000Z')
  })

  it('counts what they sent with no words in it, as the tick does', () => {
    // A sticker after the clinic answered has no line in the history, but the
    // tick reads it as a new message: the mark has to reach it.
    expect(newestInboundOf([
      { direction: 'inbound', created_at: '2026-12-14T16:00:00.000Z' },
      { direction: 'outbound', created_at: '2026-12-14T16:06:00.000Z' },
      { direction: 'inbound', created_at: '2026-12-14T16:07:00.000Z' },
    ])).toBe('2026-12-14T16:07:00.000Z')
  })

  it('is nothing when they never wrote', () => {
    expect(newestInboundOf([{ direction: 'outbound', created_at: '2026-12-14T16:06:00.000Z' }])).toBeNull()
    expect(newestInboundOf([])).toBeNull()
  })
})
