import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { videoConfigured } from '~/server/utils/dailyVideo'
import { videoVisitByCode, videoVisitState } from '~/server/utils/videoVisits'

// The patient's waiting room asks this every few seconds: is the
// consultation open, and has the professional started it. The code in the
// link is the only key, so it is throttled like the other public doors, and
// it says nothing about the patient beyond their first name.
export default defineEventHandler(async (event) => {
  await throttlePublic(event, { scope: 'video-call', limit: 300, windowSeconds: 600 })
  const code = String(getRouterParam(event, 'code') ?? '').toLowerCase()
  const service = serverSupabaseServiceRole<Database>(event)
  const visit = await videoVisitByCode(service, code)
  if (!visit) throw createError({ statusCode: 404, statusMessage: 'This link is not valid.' })

  const state = videoVisitState(visit)
  // The first time they are in the open waiting room is when they "came".
  if ((state === 'waiting' || state === 'live') && !visit.patientJoinedAt) {
    await service.from('video_visits').update({ patient_joined_at: new Date().toISOString() }).eq('appointment_id', visit.appointmentId).is('patient_joined_at', null)
  }

  return {
    state,
    available: videoConfigured(),
    startsAt: visit.startsAt,
    endsAt: visit.endsAt,
    opensAt: new Date(new Date(visit.startsAt).getTime() - visit.opensMinutesBefore * 60_000).toISOString(),
    timezone: visit.clinicTimezone,
    typeName: visit.typeName,
    practitionerName: visit.practitionerName,
    clinicName: visit.clinicName,
    firstName: visit.patientFirstName,
  }
})
