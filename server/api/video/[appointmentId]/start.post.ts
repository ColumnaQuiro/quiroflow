import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { VideoUnavailableError, videoToken } from '~/server/utils/dailyVideo'
import { videoJoinUrl, videoRoomFor, videoVisitByAppointment, videoVisitState } from '~/server/utils/videoVisits'

// The professional opens the call of an online visit. Makes the room the
// first time, marks the call started -- which is what lets the patient in
// from the waiting room -- and hands back a token that owns the room.
//
// Whoever can open the patient's record can hold their video visit, the same
// rule as everything else about a visit.
export default defineEventHandler(async (event) => {
  const appointmentId = getRouterParam(event, 'appointmentId')
  if (!appointmentId) throw createError({ statusCode: 400, statusMessage: 'Missing appointment id' })

  const { supabase, teamMember } = await requireActiveAccount(event)
  // The caller's own client first: an appointment they cannot see is a 404.
  const { data: appt } = await supabase.from('appointments').select('id, patient_id').eq('id', appointmentId).eq('account_id', teamMember.account_id).maybeSingle()
  if (!appt) throw createError({ statusCode: 404, statusMessage: 'Appointment not found' })
  if (appt.patient_id) await requirePatientAccess(event, appt.patient_id)

  const service = serverSupabaseServiceRole<Database>(event)
  const visit = await videoVisitByAppointment(service, appointmentId)
  if (!visit) throw createError({ statusCode: 409, statusMessage: 'This visit is not an online visit.' })
  const state = videoVisitState(visit)
  if (state === 'cancelled') throw createError({ statusCode: 409, statusMessage: 'This visit was cancelled.' })
  if (state === 'not_online') throw createError({ statusCode: 409, statusMessage: 'This visit is not an online visit.' })

  const { data: me } = await service.from('team_members').select('full_name').eq('id', teamMember.id).maybeSingle()

  try {
    const room = await videoRoomFor(service, visit)
    const token = await videoToken(room.name, { userName: me?.full_name || 'Profesional', isOwner: true, exp: room.exp })
    // Started again after ending it by mistake: the call reopens.
    await service.from('video_visits').update({ started_at: visit.startedAt ?? new Date().toISOString(), ended_at: null }).eq('appointment_id', appointmentId)
    return {
      url: room.url,
      token,
      joinUrl: videoJoinUrl(getRequestURL(event).origin, visit.joinCode),
      patientJoinedAt: visit.patientJoinedAt,
    }
  } catch (err) {
    if (err instanceof VideoUnavailableError) throw createError({ statusCode: 503, statusMessage: 'Video calls are not available yet. Contact QuiroFlow.' })
    console.error('[video] start failed', appointmentId, (err as Error).message)
    throw createError({ statusCode: 502, statusMessage: 'The video call could not be opened. Try again in a moment.' })
  }
})
