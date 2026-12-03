import { serverSupabaseServiceRole } from '#supabase/server'
import { requireReceptionist } from '~/server/utils/requireGrowth'
import { DISMISS_REASONS, type DismissReason } from '~/utils/receptionistSuggestions'

// Dismissing a suggestion, with why. It stays in the table as dismissed, and
// the weekly run shows the model what was dismissed so it is not proposed
// again (receptionistSuggestions.ts).
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireReceptionist(event)
  const id = getRouterParam(event, 'id')
  const body = (await readBody<{ reason?: unknown }>(event).catch(() => null)) ?? {}
  const reason = DISMISS_REASONS.includes(body.reason as DismissReason) ? (body.reason as DismissReason) : null
  if (!reason) throw createError({ statusCode: 400, statusMessage: 'Say why it is dismissed' })

  const service = serverSupabaseServiceRole(event) as any
  const { data, error } = await service
    .from('receptionist_suggestions')
    .update({ status: 'dismissed', dismiss_reason: reason, decided_at: new Date().toISOString(), decided_by: teamMember.id })
    .eq('id', id)
    .eq('account_id', teamMember.account_id)
    .eq('status', 'pending')
    .select('id')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  if (!data?.length) throw createError({ statusCode: 409, statusMessage: 'already_decided' })
  return { ok: true }
})
