import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { selectedStretch, useRangeSelect, type RangeSelection } from '../../composables/useRangeSelect'

// Selecting a stretch of time on the calendar grid (composables/useRangeSelect).

describe('the stretch selected', () => {
  it('runs from the first slot to the end of the last, whichever way it was dragged', () => {
    expect(selectedStretch(60, 120, 15)).toEqual({ from: 60, to: 135 })
    expect(selectedStretch(120, 60, 15)).toEqual({ from: 60, to: 135 })
    expect(selectedStretch(60, 60, 30)).toEqual({ from: 60, to: 90 })
  })
})

describe('pressing and dragging on the grid', () => {
  const SLOT = 15
  const tops = [0, 60, 120]
  let listeners: Map<string, (e: unknown) => void>
  let blocked: boolean
  let dragStarts: number
  let selected: { sel: RangeSelection; stretch: { from: number; to: number } }[]
  let scope: ReturnType<typeof effectScope>
  const body = { style: { userSelect: '' } }
  // A column whose top is at y=100: a y of 100 + n is n minutes in (1px a minute).
  const column = { getBoundingClientRect: () => ({ top: 100 }) }
  const press = (y: number, over: { pointerType?: string; button?: number; onBlock?: boolean } = {}) =>
    ({ pointerType: over.pointerType ?? 'mouse', button: over.button ?? 0, clientY: 100 + y, currentTarget: column, target: over.onBlock ? {} : column }) as unknown as PointerEvent
  const move = (y: number) => listeners.get('pointermove')!({ clientY: 100 + y })
  const up = () => listeners.get('pointerup')!({})

  function setup() {
    scope = effectScope()
    return scope.run(() =>
      useRangeSelect({
        blocked: () => blocked,
        snap: (y) => Math.floor(y / SLOT) * SLOT,
        slotMin: () => SLOT,
        onDragStart: () => dragStarts++,
        onSelect: (sel, stretch) => selected.push({ sel, stretch }),
      }),
    )!
  }

  beforeEach(() => {
    vi.useFakeTimers()
    listeners = new Map()
    blocked = false
    dragStarts = 0
    selected = []
    body.style.userSelect = ''
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
      getSelection: () => ({ removeAllRanges: () => {} }),
    })
    vi.stubGlobal('document', { body })
  })
  afterEach(() => {
    scope?.stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('selects the slots dragged over and hands them over on release', () => {
    const range = setup()
    range.start(press(32), { dayKey: '2026-12-17', roomId: 'r1' }, tops)
    move(40)
    expect(range.selection.value).toMatchObject({ dragged: false })
    move(70)
    expect(range.selection.value).toMatchObject({ anchor: 30, cur: 60, dragged: true, done: false })
    expect(dragStarts).toBe(1)
    expect(body.style.userSelect).toBe('none')
    up()
    expect(selected).toHaveLength(1)
    expect(selected[0].sel).toMatchObject({ dayKey: '2026-12-17', roomId: 'r1', done: true })
    expect(selected[0].stretch).toEqual({ from: 30, to: 75 })
    // Still drawn under the dialog, with the page's text selection back on.
    expect(range.selection.value?.done).toBe(true)
    expect(body.style.userSelect).toBe('')
    expect(listeners.size).toBe(0)
    range.clearDone()
    expect(range.selection.value).toBeNull()
  })

  it('leaves a press that stays in its slot as a click', () => {
    const range = setup()
    range.start(press(32), { dayKey: 'd', roomId: 'r' }, tops)
    move(35)
    up()
    expect(selected).toHaveLength(0)
    expect(range.selection.value).toBeNull()
    expect(range.takeSuppressedClick()).toBe(false)
  })

  it('swallows the one click that follows a release', () => {
    const range = setup()
    range.start(press(0), { dayKey: 'd', roomId: 'r' }, tops)
    move(45)
    up()
    expect(range.takeSuppressedClick()).toBe(true)
    expect(range.takeSuppressedClick()).toBe(false)
  })

  it('stops on Escape', () => {
    const range = setup()
    range.start(press(0), { dayKey: 'd', roomId: 'r' }, tops)
    move(45)
    listeners.get('keydown')!({ key: 'Escape' })
    expect(range.selection.value).toBeNull()
    expect(listeners.size).toBe(0)
    expect(selected).toHaveLength(0)
  })

  it('starts only for the left mouse button on the bare column, when nothing else has the grid', () => {
    const range = setup()
    const where = { dayKey: 'd', roomId: 'r' }
    range.start(press(0, { pointerType: 'touch' }), where, tops)
    range.start(press(0, { button: 2 }), where, tops)
    range.start(press(0, { onBlock: true }), where, tops)
    blocked = true
    range.start(press(0), where, tops)
    expect(range.selection.value).toBeNull()
    expect(listeners.size).toBe(0)
  })

  it('lets go of the window when its page goes', () => {
    const range = setup()
    range.start(press(0), { dayKey: 'd', roomId: 'r' }, tops)
    scope.stop()
    expect(listeners.size).toBe(0)
  })
})
