import { describe, expect, it } from 'vitest'
import { isVideoCallPath, videoCallName, videoCallPath } from '../../utils/videoCallWindow'

// The call's own window (utils/videoCallWindow.ts): which pages must never
// reload by themselves when the account changes in another tab.

describe('the video call window', () => {
  it('is recognised by its address, and the visit screen is not', () => {
    expect(isVideoCallPath(videoCallPath('a1'))).toBe(true)
    expect(isVideoCallPath('/videoconsulta/a1')).toBe(false)
    expect(isVideoCallPath('/calendar')).toBe(false)
  })

  it('has one name per visit', () => {
    expect(videoCallName('a1')).not.toBe(videoCallName('a2'))
  })
})
