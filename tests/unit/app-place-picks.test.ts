import { describe, expect, it } from 'vitest'
import { tapPick, type PlacePick } from '../../mobile/utils/placePicks'

const at = (date: string, minute: number, practitionerId: string | null = 'p1', roomId?: string | null): PlacePick => ({ date, minute, practitionerId, roomId })

describe('tapping moments on the agenda', () => {
  it('adds one per tap, across days, in order of time', () => {
    let picks = tapPick([], at('2026-02-12', 600), 30)
    picks = tapPick(picks, at('2026-02-10', 630), 30)
    picks = tapPick(picks, at('2026-02-10', 540), 30)
    expect(picks.map((p) => `${p.date} ${p.minute}`)).toEqual(['2026-02-10 540', '2026-02-10 630', '2026-02-12 600'])
  })

  it('takes one back when tapped again, anywhere along the visit', () => {
    expect(tapPick([at('2026-02-10', 600)], at('2026-02-10', 600), 45)).toEqual([])
    expect(tapPick([at('2026-02-10', 600)], at('2026-02-10', 630), 45)).toEqual([])
    expect(tapPick([at('2026-02-10', 600)], at('2026-02-10', 645), 45)).toHaveLength(2)
  })

  it('moves the same time to another practitioner instead of booking both', () => {
    expect(tapPick([at('2026-02-10', 600)], at('2026-02-10', 600, 'p2'), 30)).toEqual([at('2026-02-10', 600, 'p2')])
  })

  it('tells one room column from another', () => {
    expect(tapPick([at('2026-02-10', 600, 'p1', 'r1')], at('2026-02-10', 615, 'p1', 'r2'), 30)).toHaveLength(2)
  })
})
