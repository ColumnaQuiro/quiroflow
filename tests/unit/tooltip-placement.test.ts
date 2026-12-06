import { describe, expect, it } from 'vitest'
import { placeTooltip } from '../../utils/tooltipPlacement'

const viewport = { width: 1000, height: 800 }
const tip = { width: 100, height: 30 }

describe('placeTooltip', () => {
  it('goes below the anchor, centred, by default', () => {
    expect(placeTooltip({ top: 100, left: 450, width: 100, height: 40 }, tip, viewport)).toEqual({ side: 'bottom', top: 148, left: 450 })
  })

  it('goes to the right of a collapsed sidebar icon, centred on it', () => {
    expect(placeTooltip({ top: 200, left: 12, width: 36, height: 36 }, tip, viewport, 'right')).toEqual({ side: 'right', top: 203, left: 56 })
  })

  it('flips above when there is no room below', () => {
    expect(placeTooltip({ top: 760, left: 450, width: 100, height: 32 }, tip, viewport).side).toBe('top')
  })

  it('flips left when there is no room on the right', () => {
    expect(placeTooltip({ top: 200, left: 940, width: 40, height: 40 }, tip, viewport, 'right').side).toBe('left')
  })

  it('stays on its side when neither side fits', () => {
    expect(placeTooltip({ top: 0, left: 0, width: 100, height: 800 }, tip, viewport).side).toBe('bottom')
  })

  it('slides in from the window edge instead of being cut off', () => {
    expect(placeTooltip({ top: 10, left: 970, width: 24, height: 24 }, tip, viewport).left).toBe(1000 - 8 - 100)
    expect(placeTooltip({ top: 10, left: 0, width: 24, height: 24 }, tip, viewport).left).toBe(8)
  })
})
