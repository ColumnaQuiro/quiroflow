import { describe, expect, it } from 'vitest'
import { foldSnap, foldStops } from '../../mobile/composables/useFoldingHead'
import { actionOffsets, fullSwipeAt, releaseVelocity, springStep, swipeOutcome } from '../../mobile/composables/useRowSwipe'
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

describe('letting go of a swiped conversation', () => {
  const settle = (x: number, v: number, to: number, hz: number, s: number) => {
    let at = { x, v }
    for (let i = 0; i < Math.round(s * hz); i++) at = springStep(at.x, at.v, to, 1 / hz)
    return at.x
  }
  it('goes on at the speed of the finger, and ends where it should', () => {
    const next = springStep(-120, -900, -228, 1 / 1000)
    expect((next.x + 120) * 1000).toBeCloseTo(-900, -2)
    expect(settle(-120, -900, -228, 60, 0.7)).toBeCloseTo(-228, 0)
  })
  it('takes the same path whatever the frame rate', () => {
    expect(settle(-120, -900, -228, 120, 0.2)).toBeCloseTo(settle(-120, -900, -228, 30, 0.2), 6)
  })
  it('does not swing back when it is let go still', () => {
    for (let s = 0.05; s < 0.6; s += 0.05) expect(settle(-120, 0, -228, 60, s)).toBeGreaterThanOrEqual(-228)
  })
  it('reads the last of the movement, and none after a pause', () => {
    const pts: [number, number][] = [[300, 0], [300, 200], [290, 216], [274, 232], [258, 248]]
    expect(releaseVelocity(pts, 250)).toBeCloseTo(-42 / 48, 5)
    expect(releaseVelocity(pts, 400)).toBe(0)
    expect(releaseVelocity([[300, 0]], 5)).toBe(0)
  })
  it('brings the buttons in at full size behind the row, and the last one covers the rest', () => {
    expect(actionOffsets(228, 76, 3, 0)).toEqual([228, 152, 76])
    // Halfway: the first whole, half of the second, the third still outside.
    expect(actionOffsets(114, 76, 3, 0)).toEqual([114, 38, -38])
    expect(actionOffsets(300, 76, 3, 1)).toEqual([300, 224, 300])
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
