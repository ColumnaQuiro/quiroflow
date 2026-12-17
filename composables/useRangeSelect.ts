import { onScopeDispose, shallowRef } from 'vue'
import type { HourTops } from '../utils/calendarRows'

// Selecting a stretch of time on the calendar grid (pages/calendar.vue).
//
// Pressing on an empty slot and dragging down (or up) selects a stretch of
// time; letting go there opens "Bloquear horario" for exactly that stretch,
// the way PracticeHub creates availability. A press that does not leave its
// slot is still a click, and books as before. Mouse only.

/** Where on the grid the selection is: one column of one day. */
export interface RangeWhere {
  dayKey: string
  roomId: string
}

export interface RangeSelection extends RangeWhere {
  tops: HourTops
  el: HTMLElement
  /** The slot pressed, and the slot under the pointer now, in grid minutes. */
  anchor: number
  cur: number
  /** It has left the slot it started in: a selection, not a click. */
  dragged: boolean
  /** Let go: drawn under the dialog until it closes. */
  done: boolean
}

/** The minutes a selection covers, whichever way it was dragged: from the first slot's start to the last one's end. */
export function selectedStretch(anchor: number, cur: number, slotMin: number) {
  return { from: Math.min(anchor, cur), to: Math.max(anchor, cur) + slotMin }
}

export interface RangeSelectOptions {
  /** Something else has the grid: read-only, picking a time, loading, a drag, a panel. */
  blocked: () => boolean
  /** The slot a y offset in a column falls in, in grid minutes. */
  snap: (offsetY: number, tops: HourTops) => number
  slotMin: () => number
  /** The press has become a selection. */
  onDragStart: () => void
  /** Let go after dragging. */
  onSelect: (selection: RangeSelection, stretch: { from: number; to: number }) => void
}

export function useRangeSelect(options: RangeSelectOptions) {
  const selection = shallowRef<RangeSelection | null>(null)
  // The click that follows a release would book the slot it landed on.
  let suppressClick = false

  function start(e: PointerEvent, where: RangeWhere, tops: HourTops) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target !== e.currentTarget) return
    if (options.blocked()) return
    const el = e.currentTarget as HTMLElement
    const min = options.snap(e.clientY - el.getBoundingClientRect().top, tops)
    selection.value = { ...where, tops, el, anchor: min, cur: min, dragged: false, done: false }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey)
  }
  function stopListening() {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', onKey)
    document.body.style.userSelect = ''
  }
  function onMove(e: PointerEvent) {
    const sel = selection.value
    if (!sel || sel.done) return
    const min = options.snap(e.clientY - sel.el.getBoundingClientRect().top, sel.tops)
    if (min === sel.cur) return
    const dragged = sel.dragged || min !== sel.anchor
    if (dragged && !sel.dragged) {
      document.body.style.userSelect = 'none'
      window.getSelection()?.removeAllRanges()
      options.onDragStart()
    }
    selection.value = { ...sel, cur: min, dragged }
  }
  function onUp() {
    const sel = selection.value
    stopListening()
    if (!sel || !sel.dragged) {
      selection.value = null
      return
    }
    suppressClick = true
    setTimeout(() => (suppressClick = false), 0)
    const done = { ...sel, done: true }
    selection.value = done
    options.onSelect(done, selectedStretch(sel.anchor, sel.cur, options.slotMin()))
  }
  function cancel() {
    stopListening()
    selection.value = null
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') cancel()
  }
  /** Whether a click on the grid is the tail of a selection, and should do nothing. Asking spends it. */
  function takeSuppressedClick() {
    const was = suppressClick
    suppressClick = false
    return was
  }
  /** The dialog it opened has closed: stop drawing the selection. */
  function clearDone() {
    if (selection.value?.done) selection.value = null
  }

  onScopeDispose(stopListening)

  return { selection, start, cancel, takeSuppressedClick, clearDone }
}
