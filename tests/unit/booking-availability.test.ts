import { describe, expect, it } from 'vitest'
import {
  blockedRangesFor,
  readBookingBlockedTimes,
  readBookingBusyTimes,
  readOnlineBookingMinNotice,
  readPractitionerDayHours,
  readPractitionerLocationHours,
  readTypeBookingWindows,
} from '../../utils/bookingAvailability'

// The reads online booking makes, shared by the public page and the patient
// app: which RPC, with what, and what a page gets back when it fails.
function fakeSupabase(result: { data?: unknown; error?: { message: string } | null } = {}) {
  const calls: [string, unknown][] = []
  return {
    calls,
    client: {
      rpc: async (name: string, args: unknown) => {
        calls.push([name, args])
        return { data: result.data ?? null, error: result.error ?? null }
      },
    },
  }
}

describe('What a practitioner works', () => {
  it('reads the weeks per location of the people asked for', async () => {
    const row = { team_member_id: 'a', clinic_id: 'c1', business_hours: { mon: [['09:00', '14:00']] } }
    const { client, calls } = fakeSupabase({ data: [row] })
    expect(await readPractitionerLocationHours(client, ['a'])).toEqual([row])
    expect(calls).toEqual([['get_practitioner_location_hours', { p_team_member_ids: ['a'] }]])
  })

  it('asks nothing for nobody, and answers none when the read fails', async () => {
    const none = fakeSupabase()
    expect(await readPractitionerLocationHours(none.client, [])).toEqual([])
    expect(await readPractitionerDayHours(none.client, [], '2026-12-20', '2027-01-20')).toEqual([])
    expect(await readTypeBookingWindows(none.client, [])).toEqual({})
    expect(none.calls).toEqual([])
    const failing = fakeSupabase({ error: { message: 'missing function' } })
    expect(await readPractitionerLocationHours(failing.client, ['a'])).toEqual([])
    expect(await readPractitionerDayHours(failing.client, ['a'], '2026-12-20', '2027-01-20')).toEqual([])
    expect(await readTypeBookingWindows(failing.client, ['t'])).toEqual({})
  })

  it('reads one-off days between two dates', async () => {
    const { client, calls } = fakeSupabase({ data: [{ team_member_id: 'a', day: '2026-12-24', ranges: [] }] })
    expect(await readPractitionerDayHours(client, ['a', 'b'], '2026-12-19', '2028-01-23')).toEqual([{ team_member_id: 'a', day: '2026-12-24', ranges: [] }])
    expect(calls).toEqual([['get_practitioner_day_hours', { p_team_member_ids: ['a', 'b'], p_from: '2026-12-19', p_to: '2028-01-23' }]])
  })
})

describe('What the type and the clinic allow', () => {
  it('files each type’s online windows under its id', async () => {
    const windows = { mon: [['10:00', '12:00']] }
    const { client, calls } = fakeSupabase({ data: [{ appointment_type_id: 't1', online_booking_windows: windows }, { appointment_type_id: 't2', online_booking_windows: null }] })
    expect(await readTypeBookingWindows(client, ['t1', 't2'])).toEqual({ t1: windows, t2: null })
    expect(calls).toEqual([['get_appointment_type_booking_windows', { p_type_ids: ['t1', 't2'] }]])
  })

  it('reads the minimum notice, and none when it is not a number', async () => {
    const set = fakeSupabase({ data: 24 })
    expect(await readOnlineBookingMinNotice(set.client, 'c1')).toBe(24)
    expect(set.calls).toEqual([['get_online_booking_min_notice', { p_clinic_id: 'c1' }]])
    expect(await readOnlineBookingMinNotice(fakeSupabase({ error: { message: 'x' } }).client, 'c1')).toBe(0)
  })
})

describe('Busy and blocked times', () => {
  const range = { clinicId: 'c1', teamMemberId: 'a', appointmentTypeId: 't1', from: '2026-12-19T23:00:00Z', to: '2026-12-22T23:00:00Z' }

  it('reads one practitioner’s busy times for the type being booked', async () => {
    const busy = [{ starts_at: '2026-12-21T09:00:00Z', ends_at: '2026-12-21T09:30:00Z', joinable: true }]
    const { client, calls } = fakeSupabase({ data: busy })
    expect(await readBookingBusyTimes(client, range)).toEqual({ rows: busy, failed: false })
    expect(calls).toEqual([['get_booking_busy_times_for_type', { p_clinic_id: 'c1', p_team_member_id: 'a', p_from: range.from, p_to: range.to, p_appointment_type_id: 't1' }]])
  })

  it('says when a read failed, because that is not a free day', async () => {
    const { client } = fakeSupabase({ error: { message: 'timeout' } })
    expect(await readBookingBusyTimes(client, range)).toEqual({ rows: [], failed: true })
    expect(await readBookingBlockedTimes(client, 'c1', range.from, range.to)).toEqual({ rows: [], failed: true })
  })

  it('reads the clinic’s blocks and keeps those that count for one person', async () => {
    const blocks = [
      { starts_at: '2026-12-24T00:00:00Z', ends_at: '2026-12-25T00:00:00Z', practitioner_id: null },
      { starts_at: '2026-12-21T15:00:00Z', ends_at: '2026-12-21T19:00:00Z', practitioner_id: 'a' },
      { starts_at: '2026-12-22T15:00:00Z', ends_at: '2026-12-22T19:00:00Z', practitioner_id: 'b' },
    ]
    const { client, calls } = fakeSupabase({ data: blocks })
    const read = await readBookingBlockedTimes(client, 'c1', range.from, range.to)
    expect(calls).toEqual([['get_booking_blocked_times', { p_clinic_id: 'c1', p_from: range.from, p_to: range.to }]])
    expect(blockedRangesFor(read.rows, 'a')).toEqual([blocks[0], blocks[1]])
    expect(blockedRangesFor(read.rows, 'c')).toEqual([blocks[0]])
  })
})
