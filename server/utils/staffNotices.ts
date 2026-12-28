import type { serverSupabaseServiceRole } from '#supabase/server'
import type { Database, Json } from '~/types/database.types'

// What the bell's "Avisos" keeps of the things a push says (staff_notices,
// 20261228104500): a push that was missed, or switched off, is still there to
// read. Leave decisions, mentions and finished tasks write their own from
// triggers; these are the ones only the server knows about.
type Service = ReturnType<typeof serverSupabaseServiceRole<Database>>

export interface StaffNotice {
  accountId: string
  kind: 'document' | 'visit' | 'patient_action'
  data: Record<string, Json>
  patientId?: string | null
  appointmentId?: string | null
}

/** Best-effort, as the pushes beside it: never throws. */
export async function noteForStaff(service: Service, teamMemberIds: string[], notice: StaffNotice) {
  const people = [...new Set(teamMemberIds)]
  if (people.length === 0) return
  try {
    const { error } = await service.from('staff_notices').insert(
      people.map((id) => ({
        account_id: notice.accountId,
        team_member_id: id,
        kind: notice.kind,
        data: notice.data,
        patient_id: notice.patientId ?? null,
        appointment_id: notice.appointmentId ?? null,
      })),
    )
    if (error) console.error('[staff-notices] could not be written', notice.kind, error.message)
  } catch (err) {
    console.error('[staff-notices] could not be written', notice.kind, err)
  }
}
