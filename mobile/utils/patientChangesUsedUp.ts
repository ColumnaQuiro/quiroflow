import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Whether the clinic has to make this change (its limit on the changes a
 * patient makes on their own), said before they choose a time rather than
 * after. Moving a visit needs a change left; a new one is the clinic's only
 * past the limit (appointment_change_limit). If the read fails the answer is
 * no, and the database refuses the booking itself.
 */
export async function patientChangesUsedUp(supabase: SupabaseClient<any>, forPatient: { p_patient_id?: string }, rescheduling: boolean): Promise<boolean> {
  const { data } = await supabase.rpc('get_my_change_allowance', forPatient)
  const { max, used } = (data ?? {}) as { max?: number | null; used?: number }
  if (max == null || used == null) return false
  return rescheduling ? used >= max : used > max
}
