import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { deleteVideoRoom } from '~/server/utils/dailyVideo'
import { videoVisitByAppointment } from '~/server/utils/videoVisits'

// The professional ends the call: everybody still in it is let out, and the
// patient's link says the consultation has ended. Marking the visit done is
// the note's own "finish", on the page, as in Mi día.
export default defineEventHandler(async (event) => {
  const appointmentId = getRouterParam(event, 'appointmentId')
  if (!appointmentId) throw createError({ statusCode: 400, statusMessage: 'Missing appointment id' })

  const { supabase, teamMember } = await requireActiveAccount(event)
  const { data: appt } = await supabase.from('appointments').select('id, patient_id').eq('id', appointmentId).eq('account_id', teamMember.account_id).maybeSingle()
  if (!appt) throw createError({ statusCode: 404, statusMessage: 'Appointment not found' })
  if (appt.patient_id) await requirePatientAccess(event, appt.patient_id)

  const service = serverSupabaseServiceRole<Database>(event)
  const visit = await videoVisitByAppointment(service, appointmentId)
  if (!visit) return { ended: false }
  await service.from('video_visits').update({ ended_at: new Date().toISOString() }).eq('appointment_id', appointmentId)
  if (visit.roomName) await deleteVideoRoom(visit.roomName)
  return { ended: true }
})
