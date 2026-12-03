import { serverSupabaseServiceRole } from '#supabase/server'
import { requireReceptionist } from '~/server/utils/requireGrowth'

// "Deshacer" after dismissing: the suggestion is waiting again. Only a
// dismissal can be undone here; an applied suggestion has become lines on a
// card, which are edited or removed on the card itself.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireReceptionist(event)
  const id = getRouterParam(event, 'id')
  const service = serverSupabaseServiceRole(event) as any
  const { data, error } = await service
    .from('receptionist_suggestions')
    .update({ status: 'pending', dismiss_reason: null, decided_at: null, decided_by: null })
    .eq('id', id)
    .eq('account_id', teamMember.account_id)
    .eq('status', 'dismissed')
    .select('id')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  if (!data?.length) throw createError({ statusCode: 409, statusMessage: 'not_dismissed' })
  return { ok: true }
})
