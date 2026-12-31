import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { confirmationRoutes } from '~/server/utils/confirmationRoutes'
import { patientSendRoutes } from '~/server/utils/patientSendRoutes'

// Which ways this patient can be written to, for "Enviar" (utils/sendRoutes.ts).
// ?for=confirmation asks it of a booking confirmation instead, which can go to
// a guardian and needs a template or an email written; ?for=list,
// marketing or document, under those rules (RouteOptions).
const PURPOSES = ['list', 'marketing', 'document'] as const

export default defineEventHandler(async (event) => {
  const patientId = getRouterParam(event, 'id')!
  const { supabase, teamMember } = await requireTeamMember(event)
  const service = serverSupabaseServiceRole<Database>(event)
  if (getQuery(event).for === 'confirmation') return confirmationRoutes(supabase, service, teamMember.account_id, patientId)
  const [answer] = await patientSendRoutes(supabase, service, teamMember.account_id, [patientId], { as: PURPOSES.find((p) => p === getQuery(event).for) ?? 'person' })
  if (!answer) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
  return answer
})
