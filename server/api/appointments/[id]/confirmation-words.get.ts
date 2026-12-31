import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'

// The confirmation of one visit as the patient would read it, by text and by
// email, for "Send confirmation" on the record (send/Confirmation.vue).
export default defineEventHandler(async (event) => {
  const appointmentId = getRouterParam(event, 'id')!
  const { supabase, teamMember } = await requireTeamMember(event)
  const { data: visit } = await supabase.from('appointments').select('id').eq('id', appointmentId).eq('account_id', teamMember.account_id).maybeSingle()
  const words = visit ? await confirmationWords(serverSupabaseServiceRole<Database>(event), teamMember.account_id, appointmentId) : null
  if (!words) throw createError({ statusCode: 404, statusMessage: 'Appointment not found' })
  return words
})
