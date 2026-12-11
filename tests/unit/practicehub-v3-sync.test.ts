import { describe, expect, it } from 'vitest'
import { PH_V3_ATTEMPTS, PH_V3_MAX_GAP_MS, PH_V3_STEADY_GAP_MS, practiceHubRetryAfterMs, practiceHubV3Gap, practiceHubV3RetryWait } from '../../utils/practicehubImport/v3Pacing'
import { practiceHubDeletions, practiceHubTombstoneKind, type TombstonedVisit } from '../../utils/practicehubImport/deletions'
import { PRACTICEHUB_V3_INCREMENTAL, PRACTICEHUB_V3_LISTS, PRACTICEHUB_OPTIONAL_LISTS, PRACTICEHUB_STEP_LISTS, practiceHubWatermark } from '../../utils/practicehubImport/types'

// How the PracticeHub sync uses 2.0's API: the pace it keeps under the
// account's shared 120 a minute, the watermark an incremental list is read
// from, and which visits a tombstone deletes here. Ids and dates are invented.

describe('pacing requests to PracticeHub 2.0', () => {
  it('keeps a steady 80 a minute while the budget is healthy', () => {
    expect(60_000 / PH_V3_STEADY_GAP_MS).toBe(80)
    expect(practiceHubV3Gap(null)).toBe(PH_V3_STEADY_GAP_MS)
    expect(practiceHubV3Gap(119)).toBe(PH_V3_STEADY_GAP_MS)
    expect(practiceHubV3Gap(20)).toBe(PH_V3_STEADY_GAP_MS)
  })

  it('spreads what is left over the minute once it runs low, never past the cap', () => {
    expect(practiceHubV3Gap(10)).toBe(6000)
    expect(practiceHubV3Gap(4)).toBe(PH_V3_MAX_GAP_MS)
    expect(practiceHubV3Gap(0)).toBe(PH_V3_MAX_GAP_MS)
  })

  it('reads Retry-After as seconds or as a date', () => {
    expect(practiceHubRetryAfterMs('37')).toBe(37_000)
    expect(practiceHubRetryAfterMs(null)).toBe(null)
    expect(practiceHubRetryAfterMs('soon')).toBe(null)
    const now = Date.parse('2026-12-11T10:00:00Z')
    expect(practiceHubRetryAfterMs('Fri, 11 Dec 2026 10:00:30 GMT', now)).toBe(30_000)
  })

  it('waits out a 429 for as long as PracticeHub asks', () => {
    expect(practiceHubV3RetryWait(429, 1, '37', () => 0)).toBe(37_000)
    // With no Retry-After, backoff.
    expect(practiceHubV3RetryWait(429, 2, null, () => 0)).toBe(2000)
  })

  it('backs off on a 5xx or no answer at all, with jitter, and gives up in the end', () => {
    expect(practiceHubV3RetryWait(503, 1, null, () => 0)).toBe(1000)
    expect(practiceHubV3RetryWait(undefined, 3, null, () => 0)).toBe(4000)
    expect(practiceHubV3RetryWait(500, 1, null, () => 1)).toBe(1250)
    expect(practiceHubV3RetryWait(503, PH_V3_ATTEMPTS, null)).toBe(null)
  })

  it('never retries another 4xx: the request itself is wrong', () => {
    for (const status of [400, 401, 403, 404, 409, 422]) expect(practiceHubV3RetryWait(status, 1, '5')).toBe(null)
  })
})

describe('the watermark of an incremental list', () => {
  it('is when the read started, less five minutes, in UTC to the second', () => {
    expect(practiceHubWatermark(Date.parse('2026-12-11T10:00:00.123Z'))).toBe('2026-12-11T09:55:00Z')
  })

  it('is used only for the tombstone feed, which never changes a row it has given', () => {
    expect(Object.keys(PRACTICEHUB_V3_INCREMENTAL)).toEqual(['/v3/deleted_entities'])
    expect(PRACTICEHUB_V3_INCREMENTAL['/v3/deleted_entities']).toBe('deleted_at')
    expect(PRACTICEHUB_V3_LISTS.has('/v3/deleted_entities')).toBe(true)
    // A key that cannot read it, or a PracticeHub without it, leaves it out rather than failing the read.
    expect(PRACTICEHUB_OPTIONAL_LISTS.has('/v3/deleted_entities')).toBe(true)
    expect(PRACTICEHUB_STEP_LISTS.appointments).toContain('/v3/deleted_entities')
  })
})

describe('what a PracticeHub tombstone is for', () => {
  it('takes either number and any case', () => {
    expect(practiceHubTombstoneKind('appointments')).toBe('appointment')
    expect(practiceHubTombstoneKind('Appointment')).toBe('appointment')
    expect(practiceHubTombstoneKind('patients')).toBe('patient')
    expect(practiceHubTombstoneKind('invoices')).toBe(null)
    expect(practiceHubTombstoneKind(null)).toBe(null)
  })
})

describe('visits deleted in PracticeHub', () => {
  const visit = (over: Partial<TombstonedVisit>): TombstonedVisit => ({
    id: 'v1', ref: '9001', startsAt: '2026-12-20T09:00:00Z', status: 'booked', rescheduled: false, checkedInAt: null, chargedHere: false, ...over,
  })

  it('deletes a booking QuiroFlow never acted on', () => {
    const { remove, kept } = practiceHubDeletions({ visits: [visit({})], listedRefs: new Set(), adopted: new Set() })
    expect(remove.map((v) => v.id)).toEqual(['v1'])
    expect(kept).toEqual([])
  })

  it('keeps one moved, checked in or closed here', () => {
    const { remove, kept } = practiceHubDeletions({
      visits: [visit({ id: 'moved', rescheduled: true }), visit({ id: 'in', checkedInAt: '2026-12-20T08:58:00Z' }), visit({ id: 'done', status: 'completed' }), visit({ id: 'cancelled', status: 'cancelled' })],
      listedRefs: new Set(),
      adopted: new Set(),
    })
    expect(remove).toEqual([])
    expect(kept.map((k) => [k.visit.id, k.reason])).toEqual([['moved', 'acted_here'], ['in', 'acted_here'], ['done', 'acted_here'], ['cancelled', 'acted_here']])
  })

  it('keeps one charged here: PracticeHub itself will not delete a visit with an invoice', () => {
    const { remove, kept } = practiceHubDeletions({ visits: [visit({ chargedHere: true })], listedRefs: new Set(), adopted: new Set() })
    expect(remove).toEqual([])
    expect(kept.map((k) => k.reason)).toEqual(['charged_here'])
  })

  it('leaves alone a visit PracticeHub still lists, or one a re-created appointment takes over', () => {
    const { remove, kept } = practiceHubDeletions({
      visits: [visit({ id: 'listed', ref: '9001' }), visit({ id: 'adopted', ref: '9002' })],
      listedRefs: new Set(['9001']),
      adopted: new Set(['adopted']),
    })
    expect(remove).toEqual([])
    expect(kept).toEqual([])
  })
})
