import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, reactive } from 'vue'
import {
  dragDeltaMinutes,
  draggedPosition,
  edgeScrollStep,
  periodEdgeAt,
  periodStripRect,
  useCalendarDrag,
  type CalendarDragState,
  type DraggableRow,
} from '../../composables/useCalendarDrag'
import type { HourTops } from '../../utils/calendarRows'

// Dragging a visit on the calendar grid (composables/useCalendarDrag).

// A linear grid from 08:00, 60px an hour: a px is a minute.
const tops: HourTops = Array.from({ length: 13 }, (_, h) => h * 60)
const local = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).toISOString()

describe('how far a drag has gone', () => {
  it('snaps the minutes under the pointer to the slot', () => {
    expect(dragDeltaMinutes(100, 32, tops, 15)).toBe(30)
    expect(dragDeltaMinutes(100, 37, tops, 15)).toBe(30)
    expect(dragDeltaMinutes(100, 38, tops, 15)).toBe(45)
    expect(dragDeltaMinutes(100, -46, tops, 15)).toBe(-45)
  })

  it('follows the hour lines on a grid whose hours are not all as tall', () => {
    // 08:00 is 60px tall, 09:00 is 120px: crossing the second hour takes twice the px.
    const uneven: HourTops = [0, 60, 180, 240]
    expect(dragDeltaMinutes(60, 120, uneven, 15)).toBe(60)
  })
})

describe('where the dragged visit goes', () => {
  const visit = { origStartsAt: local(2026, 12, 17, 10, 0), origEndsAt: local(2026, 12, 17, 10, 45) }

  it('moves the start and keeps the length', () => {
    expect(draggedPosition({ ...visit, mode: 'move' }, 30, 15, null)).toEqual({ starts_at: local(2026, 12, 17, 10, 30), ends_at: local(2026, 12, 17, 11, 15) })
  })

  it('lands at the same time on the day, room and clinic of the column it is over', () => {
    const at = draggedPosition({ ...visit, mode: 'move' }, -60, 15, { roomId: 'r2', dayKey: '2026-12-19', clinicId: 'c2' })
    expect(at).toEqual({ room_id: 'r2', clinic_id: 'c2', starts_at: local(2026, 12, 19, 9, 0), ends_at: local(2026, 12, 19, 9, 45) })
  })

  it('resizes the end only, never to less than one slot', () => {
    expect(draggedPosition({ ...visit, mode: 'resize' }, 15, 15, null)).toEqual({ ends_at: local(2026, 12, 17, 11, 0) })
    expect(draggedPosition({ ...visit, mode: 'resize' }, -120, 15, null)).toEqual({ ends_at: local(2026, 12, 17, 10, 15) })
  })
})

describe('the edges of the grid', () => {
  const box = { top: 100, bottom: 700, left: 0, right: 1000 }

  it('turns the period over the strips at either side, only for a move', () => {
    expect(periodEdgeAt(20, 300, box, 'move')).toBe(-1) // over the hour labels counts
    expect(periodEdgeAt(90, 300, box, 'move')).toBe(-1)
    expect(periodEdgeAt(91, 300, box, 'move')).toBeNull()
    expect(periodEdgeAt(980, 300, box, 'move')).toBe(1)
    expect(periodEdgeAt(980, 300, box, 'resize')).toBeNull()
    expect(periodEdgeAt(980, 50, box, 'move')).toBeNull() // above the grid, in its header
  })

  it('scrolls faster the deeper into the top or bottom zone', () => {
    expect(edgeScrollStep(400, box)).toBe(0)
    expect(edgeScrollStep(130, box)).toBeLessThan(0)
    expect(edgeScrollStep(690, box)).toBeGreaterThan(0)
    expect(Math.abs(edgeScrollStep(101, box))).toBeGreaterThan(Math.abs(edgeScrollStep(130, box)))
    expect(edgeScrollStep(-500, box)).toBe(-16)
  })

  it('draws the left strip past the hour labels and the right one at the edge', () => {
    expect(periodStripRect(box, -1)).toEqual({ top: 100, height: 600, left: 58, width: 32 })
    expect(periodStripRect(box, 1)).toEqual({ top: 100, height: 600, left: 968, width: 32 })
  })
})

describe('dragging a visit', () => {
  let listeners: Map<string, (e: unknown) => void>
  let dropped: CalendarDragState[]
  let keepAfter: boolean
  let scope: ReturnType<typeof effectScope>
  let rows: DraggableRow[]
  const scroller = { scrollTop: 0, clientHeight: 600, clientWidth: 1000, getBoundingClientRect: () => ({ top: 0, left: 0 }) }
  // Two columns: today in room r1, x 100-300; tomorrow in r2, x 300-500. The grid's top is at y 0.
  const columns = [
    { roomId: 'r1', dayKey: '2026-12-17', clinicId: 'c1', rect: { left: 100, right: 300, top: 0, bottom: 780 } as DOMRect },
    { roomId: 'r2', dayKey: '2026-12-18', clinicId: 'c1', rect: { left: 300, right: 500, top: 0, bottom: 780 } as DOMRect },
  ]
  const press = (x: number, y: number, pointerId = 1) => ({ clientX: x, clientY: y, pointerId, stopPropagation: () => {} }) as unknown as PointerEvent
  const fire = (type: string, e: object) => listeners.get(type)?.(e)
  const move = (x: number, y: number, pointerId = 1) => fire('pointermove', { clientX: x, clientY: y, pointerId })
  const up = (pointerId = 1) => fire('pointerup', { pointerId })

  function setup() {
    scope = effectScope()
    return scope.run(() =>
      useCalendarDrag<DraggableRow>({
        rows: () => rows,
        tops: () => tops,
        slotMin: () => 15,
        scroller: () => scroller as unknown as HTMLElement,
        headerPx: () => 40,
        readColumns: () => columns,
        currentClinicId: () => 'c1',
        periodDays: () => 7,
        turnPeriod: () => {},
        onDrop: (s) => dropped.push(s),
        keepAfterDrop: () => keepAfter,
      }),
    )!
  }

  beforeEach(() => {
    listeners = new Map()
    dropped = []
    keepAfter = false
    // 10:00-10:45 is 120-165px down the grid.
    rows = [reactive({ id: 'a1', starts_at: local(2026, 12, 17, 10, 0), ends_at: local(2026, 12, 17, 10, 45), room_id: 'r1', clinic_id: 'c1' })]
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterEach(() => {
    scope?.stop()
    vi.unstubAllGlobals()
  })

  it('moves the visit with the pointer, to another day and room, and hands it over on release', () => {
    const drag = setup()
    drag.start(rows[0], 'move', press(150, 130))
    move(152, 132) // under the threshold: still a click
    expect(drag.moved.value).toBe(false)
    expect(rows[0].starts_at).toBe(local(2026, 12, 17, 10, 0))
    move(350, 160) // 30 min down, over tomorrow's column
    expect(drag.moved.value).toBe(true)
    expect(rows[0]).toMatchObject({ starts_at: local(2026, 12, 18, 10, 30), ends_at: local(2026, 12, 18, 11, 15), room_id: 'r2' })
    up()
    expect(dropped).toHaveLength(1)
    expect(dropped[0]).toMatchObject({ apptId: 'a1', origStartsAt: local(2026, 12, 17, 10, 0), origRoomId: 'r1' })
    expect(drag.state.value).toBeNull()
    expect(listeners.size).toBe(0)
    // The click the browser makes from the release is still to be swallowed.
    expect(drag.moved.value).toBe(true)
  })

  it('lets a press that never moved through as a click, with nothing dropped', () => {
    const drag = setup()
    drag.start(rows[0], 'move', press(150, 130))
    up()
    expect(dropped).toHaveLength(0)
    expect(drag.moved.value).toBe(false)
  })

  it('puts the visit back on Escape, on pointercancel and when the window loses focus', () => {
    for (const end of [() => fire('keydown', { key: 'Escape' }), () => fire('pointercancel', { pointerId: 1 }), () => fire('blur', {})]) {
      const drag = setup()
      drag.start(rows[0], 'move', press(150, 130))
      move(350, 200)
      expect(rows[0].room_id).toBe('r2')
      end()
      expect(rows[0]).toMatchObject({ starts_at: local(2026, 12, 17, 10, 0), ends_at: local(2026, 12, 17, 10, 45), room_id: 'r1', clinic_id: 'c1' })
      expect(drag.state.value).toBeNull()
      expect(dropped).toHaveLength(0)
      scope.stop()
    }
  })

  it('ignores a second finger, landing or lifting', () => {
    const drag = setup()
    drag.start(rows[0], 'move', press(150, 130))
    drag.start(rows[0], 'resize', press(150, 130, 2))
    expect(drag.state.value?.mode).toBe('move')
    move(150, 160)
    up(2)
    expect(drag.state.value).not.toBeNull()
    up(1)
    expect(dropped).toHaveLength(1)
  })

  it('keeps the carried visit on the grid through a reload, and after the drop only while asked to', () => {
    const drag = setup()
    const dragged = rows[0]
    drag.start(dragged, 'move', press(150, 130))
    expect(drag.keepDraggedRow([])).toEqual([dragged])
    up()
    expect(drag.keepDraggedRow([])).toEqual([])
    drag.holdRow(dragged)
    keepAfter = true
    const other = { id: 'a1', starts_at: 'x', ends_at: 'y', room_id: null }
    expect(drag.keepDraggedRow([other])[0]).toBe(dragged)
    drag.holdRow(null)
    expect(drag.keepDraggedRow([])).toEqual([])
  })

  it('lets go of the window when its page goes', () => {
    const drag = setup()
    drag.start(rows[0], 'move', press(150, 130))
    scope.stop()
    expect(listeners.size).toBe(0)
  })
})
