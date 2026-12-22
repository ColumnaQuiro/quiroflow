import { describe, expect, it } from 'vitest'
import { readCalendarReference } from '../../utils/calendarReference'

function fakeSupabase(answer: { data: unknown; error: unknown }) {
  const calls: { fn: string; args: unknown }[] = []
  return {
    calls,
    rpc(fn: string, args: unknown) {
      calls.push({ fn, args })
      return Promise.resolve(answer)
    },
  }
}

describe('readCalendarReference', () => {
  it('asks calendar_reference for the clinic, once', async () => {
    const sb = fakeSupabase({ data: {}, error: null })
    await readCalendarReference(sb, 'clinic-1')
    expect(sb.calls).toEqual([{ fn: 'calendar_reference', args: { p_clinic_id: 'clinic-1' } }])
  })

  it('passes what it answers through', async () => {
    const answer = {
      appointment_types: [{ id: 't1', name: 'Ajuste', duration_minutes: 15, color: '#000', default_price_cents: 4000, sort_order: 1, archived_at: null }],
      team_members: [{ id: 'm1', full_name: 'Ana Ejemplo', color: '#111', business_hours: null }],
      overrides: [{ appointment_type_id: 't1', team_member_id: 'm1', duration_minutes: null, price_cents: 4500 }],
      team_member_clinics: [{ team_member_id: 'm1', clinic_id: 'clinic-1', business_hours: null }],
      rooms: [{ id: 'r1', name: 'Camilla 1' }],
      day_hours: [{ team_member_id: 'm1', day: '2027-01-08', ranges: [['09:00', '14:00']], like_weekday: null }],
      open_room_clinic_ids: ['clinic-1'],
    }
    const sb = fakeSupabase({ data: answer, error: null })
    expect(await readCalendarReference(sb, 'clinic-1')).toEqual(answer)
  })

  it('answers empty lists for what is missing (a database behind the code, or no clinic)', async () => {
    const sb = fakeSupabase({ data: { team_members: [{ id: 'm1', full_name: 'Ana Ejemplo', color: '#111', business_hours: null }] }, error: null })
    const ref = await readCalendarReference(sb, null)
    expect(ref.team_members).toHaveLength(1)
    expect(ref).toMatchObject({ appointment_types: [], overrides: [], team_member_clinics: [], rooms: [], day_hours: [] })
    expect(sb.calls[0].args).toEqual({ p_clinic_id: null })
  })

  it('answers empty lists when the function answers nothing', async () => {
    const ref = await readCalendarReference(fakeSupabase({ data: null, error: null }), 'clinic-1')
    expect(ref).toEqual({ appointment_types: [], team_members: [], overrides: [], team_member_clinics: [], rooms: [], day_hours: [], open_room_clinic_ids: [] })
  })

  it('throws when the read fails, rather than answering a team with no hours', async () => {
    const error = { message: 'permission denied for function calendar_reference' }
    await expect(readCalendarReference(fakeSupabase({ data: null, error }), 'clinic-1')).rejects.toBe(error)
  })
})
