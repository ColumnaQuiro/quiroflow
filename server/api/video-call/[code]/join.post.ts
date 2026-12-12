import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { VideoUnavailableError, videoToken } from '~/server/utils/dailyVideo'
import { videoRoomFor, videoVisitByCode, videoVisitState } from '~/server/utils/videoVisits'

// The patient enters the call, once the professional has started it. The
// token is not an owner's: they cannot let anybody else in or end the call.
export default defineEventHandler(async (event) => {
  await throttlePublic(event, { scope: 'video-call-join', limit: 30, windowSeconds: 600 })
  const code = String(getRouterParam(event, 'code') ?? '').toLowerCase()
  const service = serverSupabaseServiceRole<Database>(event)
  const visit = await videoVisitByCode(service, code)
  if (!visit) throw createError({ statusCode: 404, statusMessage: 'This link is not valid.' })
  if (videoVisitState(visit) !== 'live') throw createError({ statusCode: 409, statusMessage: 'The consultation has not started yet.' })

  try {
    const room = await videoRoomFor(service, visit)
    const token = await videoToken(room.name, { userName: visit.patientFirstName || 'Paciente', isOwner: false, exp: room.exp })
    return { url: room.url, token }
  } catch (err) {
    if (err instanceof VideoUnavailableError) throw createError({ statusCode: 503, statusMessage: 'Video calls are not available yet.' })
    console.error('[video] join failed', visit.appointmentId, (err as Error).message)
    throw createError({ statusCode: 502, statusMessage: 'Could not connect to the call. Try again in a moment.' })
  }
})
