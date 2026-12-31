import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { patientSendRoutes } from '~/server/utils/patientSendRoutes'

// The same as patients/[id]/send-routes for a list of them: how many of the
// ticked patients each channel reaches, before anything is sent. A POST for
// the length of the list; it writes nothing.
const MAX = 200

export default defineEventHandler(async (event) => {
  const body = await readBody<{ patientIds?: unknown; marketing?: boolean }>(event)
  const ids = Array.isArray(body?.patientIds) ? [...new Set(body.patientIds.filter((id): id is string => typeof id === 'string'))] : []
  if (!ids.length || ids.length > MAX) throw createError({ statusCode: 400, statusMessage: `patientIds is required, at most ${MAX}` })
  const { supabase, teamMember } = await requirePermission(event, 'recalls_access')
  return patientSendRoutes(supabase, serverSupabaseServiceRole<Database>(event), teamMember.account_id, ids, { as: body.marketing ? 'marketing' : 'list' })
})
