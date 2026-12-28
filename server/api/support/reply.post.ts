import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requirePermission } from '~/server/utils/requirePermission'

// The QuiroFlow team answering a clinic from its own Inbox. Only the account
// that answers for QuiroFlow (support_platform) can; the reply goes to the
// thread, which is what the clinic's Help panel shows, and the database
// copies it back into the Inbox it was written in.
export default defineEventHandler(async (event) => {
  const { teamMember: me } = await requirePermission(event, 'inbox_access')
  const db = serverSupabaseServiceRole<Database>(event)
  const body = await readBody<{ recipientId?: string; text?: string }>(event)
  const text = (body?.text ?? '').trim()
  const threadId = /^support:([0-9a-f-]{36})$/.exec(body?.recipientId ?? '')?.[1]
  if (!threadId || !text) throw createError({ statusCode: 400, statusMessage: 'recipientId and text are required' })
  if (text.length > 5000) throw createError({ statusCode: 400, statusMessage: 'That message is too long' })

  const { data: platform } = await db.from('support_platform').select('account_id').maybeSingle()
  if (!platform || platform.account_id !== me.account_id) throw createError({ statusCode: 403, statusMessage: 'Only the QuiroFlow team can answer here' })

  const [{ data: person }, { data: thread }] = await Promise.all([
    db.from('team_members').select('full_name').eq('id', me.id).maybeSingle(),
    db.from('support_conversations').select('id, account_id').eq('id', threadId).maybeSingle(),
  ])
  if (!thread) throw createError({ statusCode: 404, statusMessage: 'Conversation not found' })
  const { data: sent, error } = await db
    .from('support_messages')
    .insert({ conversation_id: thread.id, account_id: thread.account_id, direction: 'from_support', body: text, author_name: person?.full_name.split(' ')[0] ?? null })
    .select('created_at')
    .single()
  if (error || !sent) throw createError({ statusCode: 400, statusMessage: error?.message ?? 'Could not send the message' })
  await db.from('support_conversations').update({ status: 'answered', clinic_unread: true, admin_unread: false, last_message_at: sent.created_at }).eq('id', thread.id)
  return { ok: true }
})
