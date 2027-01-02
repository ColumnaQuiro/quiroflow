import { describe, expect, it } from 'vitest'
import { copyOnlineHours, onlineHoursOutline, onlineHoursSources } from '~/utils/onlineHoursCopy'

const WINDOWS = {
  all: { mon: [['09:00', '09:30'], ['10:30', '11:00']], thu: [['16:30', '17:00']] } as Record<string, [string, string][]>,
  practitioners: { ana: { wed: [['17:00', '18:00']] as [string, string][] }, left: { fri: [['09:00', '10:00']] as [string, string][] } },
}

describe('copying online hours between appointment types', () => {
  it('copies every day, and own hours only of who does the type', () => {
    const copy = copyOnlineHours(WINDOWS, ['ana'])
    expect(copy.all.mon).toEqual([['09:00', '09:30'], ['10:30', '11:00']])
    expect(copy.all.tue).toEqual([])
    expect(Object.keys(copy.own)).toEqual(['ana'])
    expect(copy.own.ana!.wed).toEqual([['17:00', '18:00']])
  })

  it('is a copy: changing it leaves the type it came from alone', () => {
    const copy = copyOnlineHours(WINDOWS, [])
    copy.all.mon![0]![0] = '08:00'
    expect(WINDOWS.all.mon![0]![0]).toBe('09:00')
  })

  it('offers only types that have some hours', () => {
    const types = [
      { id: 'a', name: 'A', windows: WINDOWS },
      { id: 'b', name: 'B', windows: null },
      { id: 'c', name: 'C', windows: { all: { mon: [] } } },
      { id: 'd', name: 'D', windows: { practitioners: { ana: { mon: [['09:00', '10:00']] as [string, string][] } } } },
    ]
    expect(onlineHoursSources(types).map((x) => x.id)).toEqual(['a', 'd'])
  })

  it('says how many ranges and on which days', () => {
    expect(onlineHoursOutline(WINDOWS)).toEqual({ ranges: 3, days: [0, 3], own: 2 })
    expect(onlineHoursOutline(null)).toEqual({ ranges: 0, days: [], own: 0 })
  })
})
