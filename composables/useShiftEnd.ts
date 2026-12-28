import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { wholeWeek, type BusinessHours } from '../utils/businessHours'
import { shiftForDay, type ShiftRanges } from '../utils/staffShifts'

// When somebody's shift ended on a date ("19:00"), or null when they have no
// hours that day: the time My Day suggests for a salida that was forgotten.
// The same shift "Mi jornada" shows (components/timeclock/MyLeave.vue).
export async function loadShiftEnd(supabase: SupabaseClient<Database>, opts: { accountId: string; teamMemberId: string; date: string }): Promise<string | null> {
  const [{ data: m }, { data: clinic }, { data: day }] = await Promise.all([
    supabase.from('team_members').select('business_hours, is_practitioner, team_member_clinics(business_hours)').eq('id', opts.teamMemberId).maybeSingle(),
    supabase.from('clinics').select('business_hours').eq('account_id', opts.accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle(),
    supabase.from('shift_days').select('ranges').eq('team_member_id', opts.teamMemberId).eq('day', opts.date).maybeSingle(),
  ])
  const row = m as unknown as { business_hours: BusinessHours | null; is_practitioner: boolean; team_member_clinics: { business_hours: BusinessHours | null }[] | null } | null
  if (!row) return null
  const clinicHours = (clinic as { business_hours: BusinessHours | null } | null)?.business_hours ?? null
  const hours = wholeWeek(row.is_practitioner ? clinicHours : null, row.business_hours, row.team_member_clinics)
  const shift = shiftForDay(opts.date, { is_practitioner: row.is_practitioner, business_hours: hours }, clinicHours, (day as { ranges: ShiftRanges } | null)?.ranges)
  return shift?.length ? shift[shift.length - 1]![1] : null
}
