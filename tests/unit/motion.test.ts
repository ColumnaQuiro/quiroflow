import { describe, expect, it } from 'vitest'
import { flipTransform, rubberBand, velocityTilt } from '../../utils/motion'
import { intersectBoxes } from '../../utils/skeletonHandoff'
import { uploadPercent } from '../../utils/storageUpload'

describe('rubberBand', () => {
  it('gives a little, less each time, and never reaches the limit', () => {
    expect(rubberBand(0, 28)).toBe(0)
    expect(rubberBand(-20, 28)).toBe(0)
    const at = [10, 20, 40, 400, 4000].map((d) => rubberBand(d, 28))
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeGreaterThan(at[i - 1])
    expect(at[0]).toBeLessThan(10)
    expect(at[1] - at[0]).toBeLessThan(at[0])
    expect(at[4]).toBeLessThan(28)
  })
})

describe('velocityTilt', () => {
  it('leans against the movement and stops at the maximum', () => {
    expect(velocityTilt(0)).toBe(0)
    expect(velocityTilt(0.5)).toBe(-6)
    expect(velocityTilt(-0.5)).toBe(6)
    expect(velocityTilt(50)).toBe(-14)
  })
})

describe('flipTransform', () => {
  it('draws the target where the source was', () => {
    expect(flipTransform({ left: 10, top: 20, width: 80, height: 45 }, { left: 110, top: 70, width: 560, height: 315 })).toBe(
      `translate(-100px, -50px) scale(${80 / 560}, ${45 / 315})`,
    )
  })
})

describe('intersectBoxes', () => {
  const pane = { left: 0, top: 100, width: 300, height: 200 }
  it('cuts what scrolls out of the pane', () => {
    expect(intersectBoxes({ left: 10, top: 280, width: 100, height: 60 }, pane)).toEqual({ left: 10, top: 280, width: 100, height: 20 })
  })
  it('is empty when nothing shows', () => {
    expect(intersectBoxes({ left: 10, top: 400, width: 100, height: 60 }, pane).height).toBe(0)
  })
})

describe('uploadPercent', () => {
  it('covers every file, and says 100 only when all of it has gone', () => {
    expect(uploadPercent(0, 200)).toBe(0)
    expect(uploadPercent(199, 200)).toBe(99)
    expect(uploadPercent(200, 200)).toBe(100)
    expect(uploadPercent(5, 0)).toBe(0)
  })
})
