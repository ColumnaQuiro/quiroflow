import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requestDeposit, sendDepositLink } from '~/server/utils/depositRelease'
import { readSendChannel } from '~/utils/sendRoutes'

// A visit booked at the desk (NewAppointmentPanel) whose type asks for a
// deposit on every booking (appointment_types.deposit_on_every_booking): its
// deposit invoice and deadline, and the pay link on the channel the
// confirmation went on. Unpaid at the
// deadline, the 15-minute job releases the time (server/utils/depositRelease.ts).
//
// Called after the booking has been saved, like send-confirmation beside it:
// a deposit that cannot be asked for never undoes the visit.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ appointmentId?: string; channel?: unknown }>(event)
  if (!body?.appointmentId) throw createError({ statusCode: 400, statusMessage: 'appointmentId is required' })

  const { supabase, teamMember } = await requireActiveAccount(event)
  const { data: appt } = await supabase.from('appointments').select('id').eq('id', body.appointmentId).eq('account_id', teamMember.account_id).maybeSingle()
  if (!appt) throw createError({ statusCode: 404, statusMessage: 'Appointment not found' })

  // The service role after the guard: attributed to the team member in the
  // audit trail (auditActor.ts), and allowed the deposit RPC, which only the
  // service role may call.
  const service = serverSupabaseServiceRole<Database>(event)
  const origin = getRequestURL(event).origin
  const deposit = await requestDeposit(service, origin, body.appointmentId)
  if (!deposit) return { deposit: null, sent: false }
  const sent = await sendDepositLink(event, service, origin, teamMember.account_id, body.appointmentId, deposit, readSendChannel(body.channel))
  return { deposit: { amountCents: deposit.amountCents, dueAt: deposit.dueAt, payLink: deposit.payLink }, sent }
})
