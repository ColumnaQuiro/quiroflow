import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { readSendChannel } from '~/utils/sendRoutes'
// Fires right after a staff-created appointment (calendar's AppointmentModal /
// NewAppointmentPanel), same fire-and-forget call style as
// fire('appointment.booked', ...) next to it -- a failed confirmation send
// should never undo or block the booking that already succeeded.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ appointmentId: string; channel?: unknown; again?: boolean }>(event)
  if (!body?.appointmentId) {
    throw createError({ statusCode: 400, statusMessage: 'appointmentId is required' })
  }

  const { supabase, teamMember } = await requireTeamMember(event)

  const { data: appt } = await supabase.from('appointments').select('id').eq('id', body.appointmentId).eq('account_id', teamMember.account_id).maybeSingle()
  if (!appt) {
    throw createError({ statusCode: 404, statusMessage: 'Appointment not found' })
  }

  // Service role for the send itself, not the staff-scoped client that
  // authorised it above. Sending now includes push, and device_push_tokens
  // is owned by its user ("users manage own device_push_tokens") -- read
  // through a staff session it returns zero rows, so every push from this
  // path would have silently reached nobody. The cron and public-booking
  // paths already call it this way.
  const serviceSupabase = serverSupabaseServiceRole<Database>(event)
  const sent = await sendAppointmentConfirmation(serviceSupabase, teamMember.account_id, body.appointmentId, readSendChannel(body.channel), body.again === true)
  // Asked for by hand from the visit, so it is told when nothing went.
  if (body.again === true && !sent) throw createError({ statusCode: 502, statusMessage: 'The confirmation could not be sent' })

  return { success: true }
})
