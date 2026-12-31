import { describe, expect, it } from 'vitest'
import { reorderRange, reorderSettle, reorderShift, reorderTarget } from '../../utils/dragReorder'

// Four rows, the third one taller: 0-50, 50-100, 100-180, 180-230.
const rows = [
  { top: 0, height: 50 },
  { top: 50, height: 50 },
  { top: 100, height: 80 },
  { top: 180, height: 50 },
]
const anywhere: [number, number] = [0, 3]

describe('reorderTarget', () => {
  it('stays put until an edge passes the middle of the next row', () => {
    expect(reorderTarget(rows, 0, 24, anywhere)).toBe(0)
    expect(reorderTarget(rows, 0, 26, anywhere)).toBe(1)
    expect(reorderTarget(rows, 3, -39, anywhere)).toBe(3)
    expect(reorderTarget(rows, 3, -41, anywhere)).toBe(2)
  })

  it('crosses several rows and stops at the ends', () => {
    expect(reorderTarget(rows, 0, 1000, anywhere)).toBe(3)
    expect(reorderTarget(rows, 3, -1000, anywhere)).toBe(0)
  })

  it('does not go past the rows it may not cross', () => {
    const range = reorderRange(4, 0, (to) => to < 2)
    expect(range).toEqual([0, 1])
    expect(reorderTarget(rows, 0, 1000, range)).toBe(1)
    expect(reorderRange(4, 1, () => false)).toEqual([1, 1])
  })
})

describe('where everything ends up', () => {
  // What the drag draws has to be what the list looks like in its new order,
  // or the rows jump as it settles.
  it('draws the new order, whatever moves where', () => {
    for (let from = 0; from < rows.length; from++) {
      for (let to = 0; to < rows.length; to++) {
        const order = rows.map((_, i) => i)
        order.splice(to, 0, ...order.splice(from, 1))
        let top = 0
        for (const i of order) {
          const drawn = rows[i]!.top + (i === from ? reorderSettle(rows, from, to) : reorderShift(rows, i, from, to))
          expect(drawn).toBe(top)
          top += rows[i]!.height
        }
      }
    }
  })
})
