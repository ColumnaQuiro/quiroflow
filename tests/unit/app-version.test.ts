import { describe, it, expect } from 'vitest'
import { isAppVersionBelow } from '../../mobile/utils/appVersion'

// mobile/utils/appVersion.ts: whether the update gate stops this copy.

describe('isAppVersionBelow', () => {
  it('compares part by part as numbers, not as text', () => {
    expect(isAppVersionBelow('1.9', '1.10')).toBe(true)
    expect(isAppVersionBelow('1.10', '1.9')).toBe(false)
    expect(isAppVersionBelow('1.29.4', '1.30')).toBe(true)
    expect(isAppVersionBelow('2.0', '1.30')).toBe(false)
  })

  it('treats a missing part as 0', () => {
    expect(isAppVersionBelow('1.30', '1.30.0')).toBe(false)
    expect(isAppVersionBelow('1.30', '1.30.1')).toBe(true)
  })

  it('lets the same version through', () => {
    expect(isAppVersionBelow('1.30', '1.30')).toBe(false)
  })

  it('never stops a version it cannot read', () => {
    expect(isAppVersionBelow('', '1.30')).toBe(false)
    expect(isAppVersionBelow('1.30-beta', '1.31')).toBe(false)
    expect(isAppVersionBelow('1.30', 'soon')).toBe(false)
  })
})
