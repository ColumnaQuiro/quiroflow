import { describe, expect, it } from 'vitest'
import { foldSnap, foldStops } from '../../mobile/composables/useFoldingHead'
import { fullSwipeAt, swipeOutcome } from '../../mobile/composables/useRowSwipe'
import { isAutomaticSend, waitingAfter } from '../../utils/inboxActivity'

// Views 46, search 50, tabs 44: the order they fold in.
const stops = foldStops([46, 50, 44])

describe('the head of the app Inbox', () => {
  it('rests with whole blocks folded, never half of one', () => {
    expect(stops).toEqual([0, 46, 96, 140])
    expect(foldSnap(10, stops, 2000)).toBe(0)
    expect(foldSnap(30, stops, 2000)).toBe(46)
    expect(foldSnap(80, stops, 2000)).toBe(96)
    expect(foldSnap(130, stops, 2000)).toBe(140)
  })
  it('leaves the list alone at a stop, past the head, or at its end', () => {
    expect(foldSnap(46, stops, 2000)).toBeNull()
    expect(foldSnap(400, stops, 2000)).toBeNull()
    expect(foldSnap(60, stops, 60)).toBeNull()
  })
  it('does not aim past the end of a short list', () => {
    expect(foldSnap(40, stops, 44)).toBeNull()
  })
})

describe('swiping a conversation', () => {
  const at = (x: number, velocity = 0, full = false) => swipeOutcome({ x, velocity, openWidth: 228, full })
  it('opens past half of the buttons, or on a flick', () => {
    expect(at(-60)).toBe('close')
    expect(at(-130)).toBe('open')
    expect(at(-40, -0.8)).toBe('open')
    expect(at(-200, 0.8)).toBe('close')
  })
  it('archives only when it went all the way across', () => {
    expect(at(-300, -2)).toBe('open')
    expect(at(-300, 0, true)).toBe('full')
    expect(fullSwipeAt(390, 228)).toBeGreaterThan(228)
    expect(fullSwipeAt(320, 228)).toBeLessThan(320)
  })
})

describe('what does not move a conversation to the top', () => {
  it('is an automatic send, and nothing somebody wrote', () => {
    expect(isAutomaticSend({ direction: 'outbound', template_name: 'x', purpose: 'reminder' })).toBe(true)
    expect(isAutomaticSend({ direction: 'outbound', rule_id: 'r' })).toBe(true)
    expect(isAutomaticSend({ direction: 'outbound', origin: 'auto_reply' })).toBe(true)
    expect(isAutomaticSend({ direction: 'outbound', template_name: 'x', purpose: 'reminder', origin: 'team' })).toBe(false)
    expect(isAutomaticSend({ direction: 'outbound', purpose: 'other' })).toBe(false)
    expect(isAutomaticSend({ direction: 'inbound', rule_id: 'r' })).toBe(false)
  })
})

describe('since when a conversation waits for an answer', () => {
  const at = '2026-12-31T10:00:00+00:00'
  const later = '2026-12-31T12:00:00+00:00'
  it('survives an automatic send, and ends when somebody answers', () => {
    expect(waitingAfter({ direction: 'inbound', created_at: later }, at)).toBe(later)
    expect(waitingAfter({ direction: 'outbound', template_name: 'x', purpose: 'reminder', created_at: later }, at)).toBe(at)
    expect(waitingAfter({ direction: 'outbound', rule_id: 'r', created_at: later }, null)).toBeNull()
    expect(waitingAfter({ direction: 'outbound', created_at: later }, at)).toBeNull()
  })
})
