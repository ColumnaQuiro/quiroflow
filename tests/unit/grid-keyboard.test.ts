import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { nextGridCell, useGridKeyboard, type GridCell } from '../../composables/useGridKeyboard'

// The calendar grid's keyboard cell (composables/useGridKeyboard).

describe('arrow keys', () => {
  const at = { col: 2, min: 60 }

  it('move a slot up or down and a column left or right', () => {
    expect(nextGridCell(at, 'ArrowUp', 5, 600, 15)).toEqual({ col: 2, min: 45 })
    expect(nextGridCell(at, 'ArrowDown', 5, 600, 15)).toEqual({ col: 2, min: 75 })
    expect(nextGridCell(at, 'ArrowLeft', 5, 600, 15)).toEqual({ col: 1, min: 60 })
    expect(nextGridCell(at, 'ArrowRight', 5, 600, 15)).toEqual({ col: 3, min: 60 })
  })

  it('stop at the edges of the grid', () => {
    expect(nextGridCell({ col: 0, min: 0 }, 'ArrowUp', 5, 600, 15)).toEqual({ col: 0, min: 0 })
    expect(nextGridCell({ col: 0, min: 0 }, 'ArrowLeft', 5, 600, 15)).toEqual({ col: 0, min: 0 })
    expect(nextGridCell({ col: 5, min: 600 }, 'ArrowDown', 5, 600, 15)).toEqual({ col: 5, min: 600 })
    expect(nextGridCell({ col: 5, min: 600 }, 'ArrowRight', 5, 600, 15)).toEqual({ col: 5, min: 600 })
  })

  it('ignore every other key', () => {
    expect(nextGridCell(at, 'a', 5, 600, 15)).toBeNull()
  })
})

describe('the keyboard cell', () => {
  const key = (k: string) => ({ key: k, preventDefault: vi.fn() }) as unknown as KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> }
  let activated: GridCell[]
  let focusVisible: boolean
  let blurred: number
  const grid = ref({
    matches: () => focusVisible,
    contains: (n: unknown) => n === 'inside',
    blur: () => blurred++,
  } as unknown as HTMLElement)

  function setup() {
    return useGridKeyboard({
      grid,
      columns: () => 3,
      totalMin: () => 120,
      slotMin: () => 30,
      startCell: () => ({ col: 1, min: 30 }),
      activate: (cell) => activated.push(cell),
    })
  }

  beforeEach(() => {
    activated = []
    focusVisible = true
    blurred = 0
    vi.stubGlobal('document', { querySelector: () => null })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('appears where it starts on keyboard focus, not on a click', () => {
    const kb = setup()
    focusVisible = false
    kb.onFocus()
    expect(kb.hasFocus.value).toBe(false)
    focusVisible = true
    kb.onFocus()
    expect(kb.hasFocus.value).toBe(true)
    expect(kb.focusCell.value).toEqual({ col: 1, min: 30 })
  })

  it('comes back on the first arrow after a click, without moving yet', () => {
    const kb = setup()
    const e = key('ArrowDown')
    kb.onKeydown(e)
    expect(e.preventDefault).toHaveBeenCalled()
    expect(kb.hasFocus.value).toBe(true)
    expect(kb.focusCell.value).toEqual({ col: 1, min: 30 })
  })

  it('moves with the arrows inside the grid, as the keyboard', () => {
    const kb = setup()
    kb.onFocus()
    kb.byTouch.value = true
    kb.onKeydown(key('ArrowDown'))
    kb.onKeydown(key('ArrowDown'))
    kb.onKeydown(key('ArrowDown'))
    kb.onKeydown(key('ArrowRight'))
    kb.onKeydown(key('ArrowRight'))
    expect(kb.focusCell.value).toEqual({ col: 2, min: 90 })
    expect(kb.byTouch.value).toBe(false)
  })

  it('acts on the cell with Enter or Space, and leaves with Escape', () => {
    const kb = setup()
    kb.onFocus()
    kb.onKeydown(key('Enter'))
    kb.onKeydown(key(' '))
    expect(activated).toEqual([{ col: 1, min: 30 }, { col: 1, min: 30 }])
    kb.onKeydown(key('Escape'))
    expect(blurred).toBe(1)
  })

  it('keeps focus while it moves inside the grid, and drops it when it leaves', () => {
    const kb = setup()
    kb.onFocus()
    kb.onBlur({ relatedTarget: 'inside' } as unknown as FocusEvent)
    expect(kb.hasFocus.value).toBe(true)
    kb.onBlur({ relatedTarget: null } as unknown as FocusEvent)
    expect(kb.hasFocus.value).toBe(false)
    // The cell stays where it was for the next time.
    expect(kb.focusCell.value).toEqual({ col: 1, min: 30 })
  })
})
