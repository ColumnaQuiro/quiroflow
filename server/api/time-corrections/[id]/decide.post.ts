import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { pushCorrection } from '~/server/utils/timeCorrections'

// The answer to a clocking correction: an owner's to what somebody asked
// for, or the person's to what an owner proposed. decide_time_correction()
// refuses anyone else; whoever started it is told.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireActiveAccount(event)
  const id = getRouterParam(event, 'id')
  const body = await readBody<{ approve?: boolean }>(event)
  if (!id || typeof body?.approve !== 'boolean') throw createError({ statusCode: 400, statusMessage: 'approve is required' })

  const { data: correction, error } = await supabase.rpc('decide_time_correction', { p_correction_id: id, p_approve: body.approve })
  if (error || !correction) throw createError({ statusCode: error?.code === '42501' ? 403 : 400, statusMessage: error?.message ?? 'Could not decide it' })

  await pushCorrection(serverSupabaseServiceRole<Database>(event), correction, body.approve ? 'approved' : 'rejected', teamMember.id)
  return { correction }
})
