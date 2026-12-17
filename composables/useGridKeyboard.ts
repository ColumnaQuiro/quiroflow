import { nextTick, ref, type Ref } from 'vue'

// The calendar grid's keyboard cell (pages/calendar.vue): arrows move a cell
// across rooms, days and slots, Enter or Space acts on it, Escape leaves.
//
// The cell is drawn only for KEYBOARD focus. A mouse click also focuses the
// grid (it is tabbable), and drawing a ghost at the keyboard's cell then
// would fight the one under the pointer. A finger's first tap puts the cell
// on a slot too (`byTouch`): that is a slot about to be booked, not a visit
// being selected.

/** A slot on the grid: its column, left to right, and minutes since the grid's first hour. */
export interface GridCell {
  col: number
  min: number
}

/**
 * Where an arrow key moves the cell, kept inside the grid: `lastCol` is the
 * last column's index, `lastMin` the last slot's start, `step` a slot's
 * length. Null for any other key.
 */
export function nextGridCell(cell: GridCell, key: string, lastCol: number, lastMin: number, step: number): GridCell | null {
  switch (key) {
    case 'ArrowUp':
      return { col: cell.col, min: Math.max(0, cell.min - step) }
    case 'ArrowDown':
      return { col: cell.col, min: Math.min(lastMin, cell.min + step) }
    case 'ArrowLeft':
      return { col: Math.max(0, cell.col - 1), min: cell.min }
    case 'ArrowRight':
      return { col: Math.min(lastCol, cell.col + 1), min: cell.min }
    default:
      return null
  }
}

export interface GridKeyboardOptions {
  grid: Ref<HTMLElement | null>
  /** How many columns are on screen. */
  columns: () => number
  /** The grid's length in minutes. */
  totalMin: () => number
  /** One slot, in minutes. */
  slotMin: () => number
  /** Where the cell starts when the grid first gets keyboard focus. */
  startCell: () => GridCell
  /** Enter or Space on a cell. */
  activate: (cell: GridCell) => void
}

export function useGridKeyboard(options: GridKeyboardOptions) {
  const focusCell = ref<GridCell | null>(null)
  const hasFocus = ref(false)
  const byTouch = ref(false)

  function activateKeyboardFocus() {
    hasFocus.value = true
    byTouch.value = false
    if (!focusCell.value) focusCell.value = options.startCell()
  }
  function onFocus() {
    if (!options.grid.value?.matches(':focus-visible')) return
    activateKeyboardFocus()
  }
  function onBlur(e: FocusEvent) {
    if (options.grid.value?.contains(e.relatedTarget as Node | null)) return
    hasFocus.value = false
  }
  function onKeydown(e: KeyboardEvent) {
    if (!hasFocus.value && e.key.startsWith('Arrow')) {
      e.preventDefault()
      activateKeyboardFocus()
      return
    }
    const cell = focusCell.value
    if (!cell) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      options.activate(cell)
      return
    }
    if (e.key === 'Escape') {
      options.grid.value?.blur()
      return
    }
    const next = nextGridCell(cell, e.key, options.columns() - 1, options.totalMin() - options.slotMin(), options.slotMin())
    if (!next) return
    e.preventDefault()
    byTouch.value = false
    focusCell.value = next
    nextTick(() => document.querySelector('[data-grid-focus]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }

  return { focusCell, hasFocus, byTouch, activateKeyboardFocus, onFocus, onBlur, onKeydown }
}
