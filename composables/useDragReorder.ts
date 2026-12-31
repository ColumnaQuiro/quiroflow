import { reorderRange, reorderSettle, reorderShift, reorderTarget, type RowBox } from '../utils/dragReorder'
import { EASE_OUT, motionAllowed, rubberBand } from '../utils/motion'

// Putting a list in order by dragging a handle on each row: appointment types,
// bonos, Origen, Fields (and a single-choice field's options), care plan
// templates and reasons for stopping. The row lifts off the list and follows
// the pointer, the others move aside to show where it will land, and it
// settles there when let go. Escape puts it back.
//
// Pointer events, not the browser's own drag and drop: that one drags a faded
// picture of the row and leaves the row itself where it was, and it does not
// exist on a touch screen. Only the handle starts it, so selecting a name or
// pressing a link never picks the row up. The handle is a button, so the
// keyboard moves a row with ↑ and ↓, and that happens at once (DESIGN.md,
// Motion: the more often it is done, the less it moves).
//
// The list itself is the caller's: `onMove(from, to)` is told what moved, once,
// on letting go, and has to put the list in its new order before it waits for
// anything. `canMove(from, to)` can refuse a move (a field dragged into the
// other section): the row does not go past it.
const LIFT_AFTER_PX = 4
const SETTLE_MS = 200
const EDGE_PX = 56
const TILT = 'rotate(0.6deg)'
const ROW = 'data-reorder-row'

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p
  }
  return null
}

export function useDragReorder(opts: { onMove: (from: number, to: number) => void; canMove?: (from: number, to: number) => boolean }) {
  const allowed = (from: number, to: number) => from !== to && (opts.canMove ? opts.canMove(from, to) : true)
  // Puts everything back at once: the screen went away in the middle of a drag.
  let drop: (() => void) | null = null
  onBeforeUnmount(() => drop?.())

  function press(down: PointerEvent, from: number) {
    if (down.button !== 0 || drop) return
    const handle = down.currentTarget as HTMLElement
    const row = handle.closest<HTMLElement>(`[${ROW}]`)
    if (!row?.parentElement) return
    const rows = [...row.parentElement.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute(ROW))
    const boxes: RowBox[] = rows.map((el) => {
      const box = el.getBoundingClientRect()
      return { top: box.top, height: box.height }
    })
    const range = reorderRange(rows.length, from, (to) => allowed(from, to))
    const scroller = scrollParent(row)
    const scrolledAt = scroller?.scrollTop ?? 0
    let pointerY = down.clientY
    let lifted = false
    let to = from
    let frame = 0
    let settling: ReturnType<typeof setTimeout> | undefined

    // Follows the pointer inside the places it may take, and only gives a
    // little past the first and the last of them.
    function offset() {
      const dy = pointerY - down.clientY + (scroller?.scrollTop ?? 0) - scrolledAt
      const up = reorderSettle(boxes, from, range[0])
      const low = reorderSettle(boxes, from, range[1])
      if (dy < up) return up - rubberBand(up - dy, 24)
      if (dy > low) return low + rubberBand(dy - low, 24)
      return dy
    }
    function paint() {
      const dy = offset()
      row!.style.transform = `translateY(${dy}px) ${motionAllowed() ? TILT : ''}`
      const next = reorderTarget(boxes, from, dy, range)
      if (next === to) return
      to = next
      shift()
    }
    function shift() {
      rows.forEach((el, i) => {
        if (i === from) return
        const by = reorderShift(boxes, i, from, to)
        el.style.transform = by ? `translateY(${by}px)` : ''
      })
    }
    function lift() {
      lifted = true
      row!.dataset.lifted = 'up'
      document.documentElement.dataset.reordering = ''
      rows.forEach((el, i) => {
        if (i !== from) el.style.transition = `transform ${SETTLE_MS}ms ${EASE_OUT}`
      })
      frame = requestAnimationFrame(scrollAtEdges)
    }
    // Held near the top or the bottom of what scrolls, the list comes to meet it.
    function scrollAtEdges() {
      if (scroller) {
        const box = scroller.getBoundingClientRect()
        const over = Math.min(0, pointerY - box.top - EDGE_PX) || Math.max(0, pointerY - box.bottom + EDGE_PX)
        const before = scroller.scrollTop
        if (over) scroller.scrollTop += Math.max(-12, Math.min(12, over / 4))
        if (scroller.scrollTop !== before) paint()
      }
      frame = requestAnimationFrame(scrollAtEdges)
    }

    function stopListening() {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape, true)
      delete document.documentElement.dataset.reordering
    }
    function clear() {
      clearTimeout(settling)
      stopListening()
      for (const el of rows) {
        el.style.transition = ''
        el.style.transform = ''
      }
      delete row!.dataset.lifted
      drop = null
    }
    function settle(at: number) {
      stopListening()
      if (!lifted) return clear()
      to = at
      shift()
      row!.dataset.lifted = 'down'
      row!.style.transition = `transform ${SETTLE_MS}ms ${EASE_OUT}`
      row!.style.transform = `translateY(${reorderSettle(boxes, from, at)}px)`
      settling = setTimeout(
        async () => {
          // The new order and the rows without their offsets, in the same frame.
          if (at !== from) {
            opts.onMove(from, at)
            await nextTick()
          }
          clear()
        },
        motionAllowed() ? SETTLE_MS : 0,
      )
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== down.pointerId) return
      pointerY = e.clientY
      if (!lifted && Math.abs(pointerY - down.clientY) < LIFT_AFTER_PX) return
      if (!lifted) lift()
      paint()
    }
    function release(e: PointerEvent) {
      if (e.pointerId === down.pointerId) settle(to)
    }
    function cancel(e: PointerEvent) {
      if (e.pointerId === down.pointerId) settle(from)
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || !lifted) return
      e.preventDefault()
      e.stopPropagation()
      settle(from)
    }

    try {
      // Let go outside the window, it still hears about it.
      handle.setPointerCapture(down.pointerId)
    } catch {
      // A pointer the browser no longer knows: the window's listeners do.
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape, true)
    drop = clear
  }

  /** v-bind on the row. */
  function rowBindings(index: number) {
    return { [ROW]: index }
  }

  /** v-bind on the handle. */
  function handleBindings(index: number, count: number) {
    return {
      style: { touchAction: 'none' },
      onPointerdown: (e: PointerEvent) => press(e, index),
      onKeydown: (e: KeyboardEvent) => {
        const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : null
        if (to === null) return
        e.preventDefault()
        if (drop || to < 0 || to >= count || !allowed(index, to)) return
        opts.onMove(index, to)
      },
    }
  }

  return { rowBindings, handleBindings }
}
