import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requireTeamMember } from '~/server/utils/requirePermission'

// "Me ha servido" / "No me ha servido" under an answer; pressing it again takes it back.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireTeamMember(event)
  const body = await readBody<{ messageId?: string; value?: 'up' | 'down' | null }>(event)
  const value = body?.value ?? null
  if (!body?.messageId || (value !== null && value !== 'up' && value !== 'down')) throw createError({ statusCode: 400, statusMessage: 'messageId and value are required' })
  const { data, error } = await serverSupabaseServiceRole<Database>(event)
    .from('help_assistant_messages')
    .update({ feedback: value })
    .eq('id', body.messageId)
    .eq('team_member_id', teamMember.id)
    .eq('role', 'assistant')
    .select('id')
    .maybeSingle()
  if (error) throw createError({ statusCode: 400, statusMessage: error.message })
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Answer not found' })
  return { ok: true }
})
