/** What «Atender» and «Atendido por» read back: who has the visit now, and how. */
export interface AttendedRow {
  id: string
  practitioner_id: string | null
  flow_with_practitioner_at: string | null
  practitioner_by_flow: boolean
}
export const ATTENDED_COLUMNS = 'id, practitioner_id, flow_with_practitioner_at, practitioner_by_flow'

/**
 * «Atender»: the patient is with whoever presses it. On a visit seen by
 * whoever is on duty («Sala abierta») that nobody has yet, the database puts
 * the practitioner who pressed on it (appointments_attended_on_duty), so every
 * screen says the same. Pressed by somebody who is not a practitioner it only
 * leaves the time.
 *
 * Only the first press counts: `row` is null when another one got there first.
 */
export async function attendVisit(supabase: any, appointmentId: string): Promise<{ row: AttendedRow | null; error: string | null }> {
  const { data, error } = await supabase
    .from('appointments')
    .update({ flow_with_practitioner_at: new Date().toISOString() })
    .eq('id', appointmentId)
    .is('flow_with_practitioner_at', null)
    .select(ATTENDED_COLUMNS)
  return { row: ((data ?? []) as AttendedRow[])[0] ?? null, error: (error?.message as string | undefined) ?? null }
}
