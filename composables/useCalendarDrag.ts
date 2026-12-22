import { nextTick, onScopeDispose, ref } from 'vue'
import { gridMinuteAt, type HourTops } from '../utils/calendarRows'
import { addDays, toDateKey } from '../utils/localDates'

// Dragging a visit on the calendar grid to move or resize it (pages/calendar.vue).
//
// Mutates the real appointment row live during the drag rather than tracking
// a separate shadow position -- the per-column layout functions already key
// off a row's own starts_at/ends_at/room_id, so this gets a fully WYSIWYG
// live preview (including realistic overlap-column behaviour) for free
// instead of a separate rendering path just for the dragged block.
//
// What happens on the drop -- asking about hours and clashes, saving, the
// reschedule dialog -- stays with the page (`onDrop`). So do the rules on who
// may drag what: the page calls `start` only once those pass.

/** What a drag moves: an appointment row, changed in place. */
export interface DraggableRow {
  id: string
  starts_at: string
  ends_at: string
  room_id: string | null
  clinic_id?: string | null
  practitioner_id?: string | null
}

/** A column of the grid: one room (or person) on one day, in one clinic. */
export interface DragColumn {
  roomId: string | null
  dayKey: string
  clinicId: string | null
  /** The column is a person, not a room («Sala abierta»): the row keeps its
   *  room and goes with them, or stays with whoever it is with (null). */
  person?: { practitionerId: string | null }
}

export interface CalendarDragState {
  apptId: string
  mode: 'move' | 'resize'
  pointerId: number
  startClientX: number
  startClientY: number
  origStartsAt: string
  origEndsAt: string
  origRoomId: string | null
  origClinicId: string | null
  origPractitionerId?: string | null
  // The grid scrolls under a drag (the edge auto-scroll below, or the
  // wheel), so the time is measured from where the pointer is in the grid,
  // not on the screen.
  startScrollTop: number
  // Where in the grid the pointer went down, in px from its top: a drag is
  // measured in minutes under the pointer, which in rows mode are not the
  // same number of px in every hour.
  startGridY: number
  // The column the block was last over. Over the time gutter or a
  // period-change strip there is no column, and the block stays where it was
  // rather than jumping back to the day it came from.
  lastCol: DragColumn | null
}

/** The visible part of the grid, below its header, in viewport px. */
export interface StripBox {
  top: number
  bottom: number
  left: number
  right: number
}

// --- Carrying a block past what is on screen ---
// The grid is taller than the window, and a visit often has to go to another
// week. Holding a dragged block near the top or bottom of the grid scrolls
// it; holding it over the strip at either side turns to the previous or next
// week (day, in Day view). Each waits a moment first, so passing through on
// the way somewhere else does neither.
export const DRAG_EDGE_ZONE_PX = 36
const EDGE_SCROLL_DWELL_MS = 200
export const DRAG_PERIOD_STRIP_PX = 32
// The left strip sits just past the hour labels, which say where the block
// is going and are not to be covered; the pointer over the labels counts too.
export const DRAG_TIME_GUTTER_PX = 58
const PERIOD_DWELL_MS = 650
const PERIOD_REPEAT_MS = 1100
/** How far the pointer has to travel before a press is a drag, not a click. */
const DRAG_THRESHOLD_PX = 5

// How far a drag has gone, as a signed minute delta snapped to the slot:
// the minutes under where the pointer is now less those under where it went
// down. On a linear grid that is px / hourPx x 60; in rows mode a tall hour
// takes more px to cross than a short one, and the delta follows the hour
// lines the pointer actually passes.
export function dragDeltaMinutes(startY: number, dy: number, tops: HourTops, slotMin: number) {
  const total = gridMinuteAt(tops, startY + dy) - gridMinuteAt(tops, startY)
  return Math.round(total / slotMin) * slotMin
}

/**
 * Where the dragged row goes for a delta. A resize moves only the end, and
 * never past one slot after the start. A move keeps the duration and, over a
 * column, lands at the same clock time on that column's day, room and clinic.
 */
export function draggedPosition(
  s: Pick<CalendarDragState, 'mode' | 'origStartsAt' | 'origEndsAt'> & Partial<Pick<CalendarDragState, 'origRoomId' | 'origPractitionerId'>>,
  deltaMin: number,
  slotMin: number,
  col: DragColumn | null,
): Partial<DraggableRow> {
  const origStart = new Date(s.origStartsAt).getTime()
  const origEnd = new Date(s.origEndsAt).getTime()
  if (s.mode === 'resize') {
    return { ends_at: new Date(Math.max(origEnd + deltaMin * 60000, origStart + slotMin * 60000)).toISOString() }
  }
  const newStart = new Date(origStart + deltaMin * 60000)
  let start = newStart
  const at: Partial<DraggableRow> = {}
  if (col) {
    if (col.person) {
      at.room_id = s.origRoomId ?? null
      at.practitioner_id = col.person.practitionerId ?? s.origPractitionerId ?? null
    } else {
      at.room_id = col.roomId
    }
    // Dropped in another clinic's column (all clinics on screen): that clinic's now.
    at.clinic_id = col.clinicId
    const [y, m, d] = col.dayKey.split('-').map(Number)
    start = new Date(y, m - 1, d, newStart.getHours(), newStart.getMinutes(), 0, 0)
  }
  at.starts_at = start.toISOString()
  at.ends_at = new Date(start.getTime() + (origEnd - origStart)).toISOString()
  return at
}

/** Which period strip the pointer is over: -1 the previous, 1 the next. Only a move changes period. */
export function periodEdgeAt(x: number, y: number, box: StripBox, mode: CalendarDragState['mode']): -1 | 1 | null {
  if (mode !== 'move' || y < box.top || y > box.bottom) return null
  if (x <= box.left + DRAG_TIME_GUTTER_PX + DRAG_PERIOD_STRIP_PX) return -1
  if (x >= box.right - DRAG_PERIOD_STRIP_PX) return 1
  return null
}

/** How far to scroll the grid this frame with the pointer at y: faster the deeper into the edge zone, up to ~16px. */
export function edgeScrollStep(y: number, box: StripBox) {
  const topZone = box.top + DRAG_EDGE_ZONE_PX
  const bottomZone = box.bottom - DRAG_EDGE_ZONE_PX
  const depth = y < topZone ? y - topZone : y > bottomZone ? y - bottomZone : 0
  return depth ? Math.sign(depth) * Math.min(16, 3 + Math.abs(depth) / 3) : 0
}

/** Where a period strip is drawn, in viewport px. */
export function periodStripRect(box: StripBox, side: -1 | 1) {
  return {
    top: box.top,
    height: box.bottom - box.top,
    left: side === -1 ? box.left + DRAG_TIME_GUTTER_PX : box.right - DRAG_PERIOD_STRIP_PX,
    width: DRAG_PERIOD_STRIP_PX,
  }
}

export interface CalendarDragOptions<T extends DraggableRow> {
  /** The rows on the grid, live: the dragged one is found here by id. */
  rows: () => T[]
  /** The hour scale of the grid on screen. */
  tops: () => HourTops
  slotMin: () => number
  /** The grid's scroller. */
  scroller: () => HTMLElement | null
  /** Its header's height, which the strips start below. */
  headerPx: () => number
  /** Every column on screen, and where it is. */
  readColumns: () => (DragColumn & { rect: DOMRect })[]
  /** Where a row is when it has no clinic of its own. */
  currentClinicId: () => string | null
  /** Days a period strip turns: 1 in Day view, 7 in Week. */
  periodDays: () => number
  /** Turn the grid one period back (-1) or on (1). */
  turnPeriod: (dir: -1 | 1) => void
  /** A drag is about to start: anything to fix before it does. */
  onStart?: () => void
  /** The press has moved far enough to be a drag. */
  onMoved?: () => void
  /** Let go after really dragging. The row is where it was dropped. */
  onDrop: (state: CalendarDragState) => void
  /** Keep the row on the grid after the drop, while this says so (the reschedule dialog is up). */
  keepAfterDrop: (row: T) => boolean
}

export function useCalendarDrag<T extends DraggableRow>(options: CalendarDragOptions<T>) {
  const state = ref<CalendarDragState | null>(null)
  // Distinguishes "dragged" from "clicked" -- a pointerdown/pointerup pair
  // with no meaningful movement in between should still open the edit modal
  // like before, but the browser's own synthesized click after a real drag
  // must NOT reopen it. Reset by the click handler itself once consumed.
  const moved = ref(false)
  // Which strip the pointer is holding over, for its highlight.
  const periodEdge = ref<-1 | 1 | null>(null)
  // Where the strips are drawn: the visible part of the grid, below its header.
  const stripBox = ref<StripBox | null>(null)

  // The row being dragged, held so a range load mid-drag (the drag went on to
  // the next week) keeps it on the grid: the new week's rows do not include it.
  let held: T | null = null
  let lastX = 0
  let lastY = 0
  let columnRects: (DragColumn & { rect: DOMRect })[] = []
  let rectsStale = false
  let edgeScrollRaf = 0
  let edgeScrollSince = 0
  let periodTimer: ReturnType<typeof setTimeout> | null = null

  const rowOf = (id: string) => options.rows().find((a) => a.id === id)

  function start(row: T, mode: CalendarDragState['mode'], e: PointerEvent) {
    // A second finger landing while one block is being dragged does not take
    // the drag over: it used to replace the drag state mid-move, leaving the
    // first block drawn wherever it had got to, neither saved nor put back.
    if (state.value) return
    e.stopPropagation()
    options.onStart?.()
    held = row
    lastX = e.clientX
    lastY = e.clientY
    moved.value = false
    columnRects = options.readColumns()
    rectsStale = false
    // Every column starts at the grid's top, so any of them says where it is.
    const col = columnRects[0]
    state.value = {
      apptId: row.id,
      mode,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origStartsAt: row.starts_at,
      origEndsAt: row.ends_at,
      origRoomId: row.room_id,
      origClinicId: row.clinic_id ?? options.currentClinicId(),
      origPractitionerId: row.practitioner_id ?? null,
      startScrollTop: options.scroller()?.scrollTop ?? 0,
      startGridY: col ? e.clientY - col.rect.top : 0,
      lastCol: null,
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', abort)
    window.addEventListener('keydown', onKeydown)
    // Capture: the grid's own scroller does not bubble its scroll to window.
    window.addEventListener('scroll', onScroll, true)
  }

  function stopListening() {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('blur', abort)
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('scroll', onScroll, true)
    stopEdges()
  }

  function columnAtPoint(x: number, y: number) {
    if (rectsStale) {
      columnRects = options.readColumns()
      rectsStale = false
    }
    return columnRects.find((c) => x >= c.rect.left && x <= c.rect.right && y >= c.rect.top && y <= c.rect.bottom)
  }

  function onScroll() {
    if (!state.value) return
    rectsStale = true
    if (moved.value) apply()
  }

  function measureStripBox(): StripBox | null {
    const el = options.scroller()
    if (!el) return null
    const r = el.getBoundingClientRect()
    // clientWidth leaves the vertical scrollbar out of the right strip.
    return { top: r.top + options.headerPx(), bottom: r.top + el.clientHeight, left: r.left, right: r.left + el.clientWidth }
  }
  function stopEdges() {
    if (edgeScrollRaf) cancelAnimationFrame(edgeScrollRaf)
    edgeScrollRaf = 0
    edgeScrollSince = 0
    if (periodTimer) clearTimeout(periodTimer)
    periodTimer = null
    periodEdge.value = null
    stripBox.value = null
  }
  function edgeScrollTick() {
    edgeScrollRaf = 0
    const el = options.scroller()
    const box = stripBox.value
    if (!el || !box || !state.value) return
    const step = edgeScrollStep(lastY, box)
    if (!step) {
      edgeScrollSince = 0
      return
    }
    const now = performance.now()
    if (!edgeScrollSince) edgeScrollSince = now
    if (now - edgeScrollSince >= EDGE_SCROLL_DWELL_MS) {
      const before = el.scrollTop
      el.scrollTop += step
      if (el.scrollTop === before) return // at the top or bottom already
    }
    edgeScrollRaf = requestAnimationFrame(edgeScrollTick)
  }
  function updateEdges() {
    const s = state.value
    if (!s || !moved.value) return
    if (!stripBox.value) stripBox.value = measureStripBox()
    const box = stripBox.value
    if (!box) return
    if (!edgeScrollRaf) edgeScrollRaf = requestAnimationFrame(edgeScrollTick)
    const edge = periodEdgeAt(lastX, lastY, box, s.mode)
    if (edge === periodEdge.value) return
    periodEdge.value = edge
    if (periodTimer) clearTimeout(periodTimer)
    periodTimer = null
    if (edge) periodTimer = setTimeout(() => turnPeriodWhileDragging(edge), PERIOD_DWELL_MS)
  }
  function turnPeriodWhileDragging(dir: -1 | 1) {
    periodTimer = null
    const s = state.value
    if (!s || periodEdge.value !== dir) return
    // The block lands on the same weekday and room of the period it is
    // carried into, until the pointer finds a column there.
    if (s.lastCol) {
      const [y, m, d] = s.lastCol.dayKey.split('-').map(Number)
      s.lastCol = { ...s.lastCol, dayKey: toDateKey(addDays(new Date(y, m - 1, d), dir * options.periodDays())) }
    }
    options.turnPeriod(dir)
    nextTick(() => {
      rectsStale = true
      apply()
    })
    // Still holding there: keep turning.
    periodTimer = setTimeout(() => turnPeriodWhileDragging(dir), PERIOD_REPEAT_MS)
  }

  // A range load while a block is being carried keeps that block: it is the
  // live row the drag is moving, wherever it has got to. So does one landing
  // while the drop's reschedule dialog is up (the row is held for exactly
  // that): the next week's rows can arrive after the release.
  function keepDraggedRow(rows: T[]) {
    const row = held && (state.value || options.keepAfterDrop(held)) ? held : null
    if (!row) return rows
    const i = rows.findIndex((a) => a.id === row.id)
    if (i >= 0) rows[i] = row
    else rows.push(row)
    return rows
  }
  /** Hold a dropped row on the grid (the reschedule dialog is up), or let it go (null). */
  function holdRow(row: T | null) {
    held = row
  }

  // A drag that ends any way other than a release on the grid puts the block
  // back where it was. On the iPad the browser takes a finger that starts on a
  // block and moves as a scroll, and says so with pointercancel, never
  // pointerup: the block stayed drawn a slot or two away from its real time
  // until the next reload, and the stale "moved" flag swallowed the next tap
  // on any block. Switching apps mid-drag (blur) and Escape end it the same way.
  function abort() {
    const s = state.value
    stopListening()
    held = null
    if (!s) return
    state.value = null
    const row = rowOf(s.apptId)
    if (row) {
      row.starts_at = s.origStartsAt
      row.ends_at = s.origEndsAt
      row.room_id = s.origRoomId
      row.clinic_id = s.origClinicId
      if ('practitioner_id' in row) row.practitioner_id = s.origPractitionerId ?? null
    }
    moved.value = false
  }
  function onCancel(e: PointerEvent) {
    if (state.value && e.pointerId === state.value.pointerId) abort()
  }
  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') abort()
  }

  function onMove(e: PointerEvent) {
    const s = state.value
    if (!s || e.pointerId !== s.pointerId) return
    lastX = e.clientX
    lastY = e.clientY
    if (!moved.value) {
      if (Math.abs(e.clientX - s.startClientX) < DRAG_THRESHOLD_PX && Math.abs(e.clientY - s.startClientY) < DRAG_THRESHOLD_PX) return
      moved.value = true
      options.onMoved?.()
    }
    apply()
    updateEdges()
  }

  // Puts the dragged block where the pointer (and the grid's scroll) says.
  function apply() {
    const s = state.value
    if (!s) return
    const row = rowOf(s.apptId)
    if (!row) return
    const scrolled = (options.scroller()?.scrollTop ?? s.startScrollTop) - s.startScrollTop
    const deltaMin = dragDeltaMinutes(s.startGridY, lastY - s.startClientY + scrolled, options.tops(), options.slotMin())
    if (s.mode === 'move') {
      const over = columnAtPoint(lastX, lastY)
      if (over) s.lastCol = { roomId: over.roomId, dayKey: over.dayKey, clinicId: over.clinicId, ...(over.person ? { person: over.person } : {}) }
    }
    Object.assign(row, draggedPosition(s, deltaMin, options.slotMin(), s.mode === 'move' ? s.lastCol : null))
  }

  function onEnd(e: PointerEvent) {
    const s = state.value
    // Another finger lifting is not the end of this drag. The listeners used to
    // come off first, so it ended the drag without saving or reverting it.
    if (s && e.pointerId !== s.pointerId) return
    stopListening()
    held = null
    if (!s) return
    state.value = null
    if (!moved.value) return
    options.onDrop(s)
  }

  /** Where a period strip is drawn while a block is carried. */
  function stripStyle(side: -1 | 1) {
    const box = stripBox.value
    if (!box) return {}
    const r = periodStripRect(box, side)
    return { top: `${r.top}px`, height: `${r.height}px`, left: `${r.left}px`, width: `${r.width}px` }
  }

  onScopeDispose(stopListening)

  return { state, moved, periodEdge, stripBox, stripStyle, start, keepDraggedRow, holdRow }
}
