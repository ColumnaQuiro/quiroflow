import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { HOVER_HIDE_MS, HOVER_REST_MS, HOVER_SWAP_MS, hoverCardX, hoverCardY, useCalendarHoverCard } from '../../composables/useCalendarHoverCard'

// The calendar's hover card (composables/useCalendarHoverCard): where it
// opens beside a block, and when it opens and closes.

describe('where the card opens', () => {
  it('opens to the right of a block with room there', () => {
    expect(hoverCardX({ left: 100, right: 200 }, 1200)).toBe(210)
  })

  it('opens to the left of a block near the right edge, instead of covering it', () => {
    expect(hoverCardX({ left: 900, right: 1000 }, 1200)).toBe(590)
  })

  it('keeps to the side with more room when neither fits, clamped on screen', () => {
    // More room on the left: as far left as the screen allows.
    expect(hoverCardX({ left: 300, right: 400 }, 500)).toBe(10)
    // More room on the right: as far right as the screen allows.
    expect(hoverCardX({ left: 100, right: 300 }, 500)).toBe(190)
  })

  it('sits level with the block, pulled up to fit the screen', () => {
    expect(hoverCardY(200, 300, 900)).toBe(200)
    expect(hoverCardY(700, 300, 900)).toBe(592)
    expect(hoverCardY(50, 1200, 900)).toBe(8)
  })
})

describe('when the card opens and closes', () => {
  type Row = { id: string }
  const a: Row = { id: 'a' }
  const b: Row = { id: 'b' }
  const rect = { left: 100, right: 200, top: 300, bottom: 340 } as DOMRect
  const mouse = (buttons = 0) => ({ pointerType: 'mouse', buttons, currentTarget: { getBoundingClientRect: () => rect } }) as unknown as PointerEvent
  let scope: ReturnType<typeof effectScope>
  let blocked = false
  const opened: Row[] = []

  function setup() {
    scope = effectScope()
    return scope.run(() => useCalendarHoverCard<Row>({ blocked: () => blocked, open: (row) => opened.push(row) }))!
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { innerWidth: 1200, innerHeight: 900 })
    blocked = false
    opened.length = 0
  })
  afterEach(() => {
    scope?.stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('opens once the pointer has rested on a block, beside it', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse())
    vi.advanceTimersByTime(HOVER_REST_MS - 1)
    expect(card.hovered.value).toBeNull()
    vi.advanceTimersByTime(1)
    expect(card.hovered.value).toStrictEqual(a)
    expect(card.pos.value).toEqual({ x: 210, y: 300 })
  })

  it('starts the wait again while the pointer keeps moving', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse())
    vi.advanceTimersByTime(400)
    card.onBlockPointerMove(a, mouse())
    vi.advanceTimersByTime(400)
    expect(card.hovered.value).toBeNull()
    vi.advanceTimersByTime(HOVER_REST_MS - 400)
    expect(card.hovered.value).toStrictEqual(a)
  })

  it('swaps quickly to the next block once a card is up', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse())
    vi.advanceTimersByTime(HOVER_REST_MS)
    card.onBlockPointerEnter(b, mouse())
    vi.advanceTimersByTime(HOVER_SWAP_MS)
    expect(card.hovered.value).toStrictEqual(b)
  })

  it('never opens for a press, touch, or while something else has the floor', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse(1))
    card.onBlockPointerEnter(a, { ...mouse(), pointerType: 'touch' } as unknown as PointerEvent)
    blocked = true
    card.onBlockPointerEnter(a, mouse())
    vi.advanceTimersByTime(HOVER_REST_MS * 2)
    expect(card.hovered.value).toBeNull()
  })

  it('drops a pending card when a button goes down to drag', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse())
    card.onBlockPointerMove(a, mouse(1))
    vi.advanceTimersByTime(HOVER_REST_MS * 2)
    expect(card.hovered.value).toBeNull()
  })

  it('closes a moment after the pointer leaves, unless it moves onto the card', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse())
    vi.advanceTimersByTime(HOVER_REST_MS)
    card.cancelShow()
    card.onCardEnter()
    vi.advanceTimersByTime(HOVER_HIDE_MS * 2)
    expect(card.hovered.value).toStrictEqual(a)
    card.cancelShow()
    vi.advanceTimersByTime(HOVER_HIDE_MS)
    expect(card.hovered.value).toBeNull()
  })

  it('opens the visit on a click, and closes at once when told to', () => {
    const card = setup()
    card.showFor(a, rect, 0)
    vi.advanceTimersByTime(0)
    card.onCardClick()
    expect(opened).toEqual([a])
    card.closeNow()
    expect(card.hovered.value).toBeNull()
  })

  it('opens nothing after its scope is gone', () => {
    const card = setup()
    card.onBlockPointerEnter(a, mouse())
    scope.stop()
    vi.advanceTimersByTime(HOVER_REST_MS)
    expect(card.hovered.value).toBeNull()
  })
})
