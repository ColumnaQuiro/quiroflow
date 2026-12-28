import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requireTeamMember } from '~/server/utils/requirePermission'
import { helpImageUrl, helpMessageOut, ownHelpConversation } from '~/server/utils/helpConversations'
import type { HelpMessage } from '~/utils/helpAnswer'

// One conversation with everything in it: what the assistant said and, once
// passed on, the thread with the QuiroFlow team. ?id= is one's own;
// ?thread= is a thread of the clinic's.
//
// Opening it puts out the dot, but only for whoever opened the thread: a
// colleague reading the answer first must not hide it from the one waiting.
export default defineEventHandler(async (event) => {
  const { teamMember: me } = await requireTeamMember(event)
  const db = serverSupabaseServiceRole<Database>(event)
  const query = getQuery(event)
  const conversation = query.id ? await ownHelpConversation(db, me, String(query.id)) : null
  const threadId = conversation ? conversation.support_conversation_id : String(query.thread ?? '')

  const messages: HelpMessage[] = []
  if (conversation) {
    const { data, error } = await db.from('help_assistant_messages').select('*').eq('conversation_id', conversation.id).order('created_at', { ascending: false }).limit(200)
    if (error) throw createError({ statusCode: 400, statusMessage: error.message })
    messages.push(...(await Promise.all(data.reverse().map((row) => helpMessageOut(db, row)))))
  }

  let title = conversation?.title ?? ''
  if (threadId) {
    const { data: thread } = await db.from('support_conversations').select('id, subject, opened_by_team_member_id').eq('id', threadId).eq('account_id', me.account_id).maybeSingle()
    if (!thread) throw createError({ statusCode: 404, statusMessage: 'Conversation not found' })
    title ||= thread.subject
    const { data, error } = await db.from('support_messages').select('*, team_members(full_name)').eq('conversation_id', thread.id).order('created_at', { ascending: false }).limit(200)
    if (error) throw createError({ statusCode: 400, statusMessage: error.message })
    for (const m of data.reverse()) {
      const mine = m.author_team_member_id === me.id
      messages.push({
        id: m.id,
        from: m.direction === 'from_support' ? 'team' : mine ? 'me' : 'colleague',
        body: m.body,
        at: m.created_at,
        author: m.direction === 'from_support' ? m.author_name : mine ? null : ((m.team_members as { full_name?: string } | null)?.full_name ?? null),
        imageUrl: mine ? await helpImageUrl(db, m.image_path) : null,
      })
    }
    if (thread.opened_by_team_member_id === me.id) await db.from('support_conversations').update({ clinic_unread: false }).eq('id', thread.id).eq('clinic_unread', true)
  } else if (!conversation) throw createError({ statusCode: 400, statusMessage: 'id or thread is required' })

  return { id: conversation?.id ?? null, threadId: threadId || null, title, handedOverAt: conversation?.handed_over_at ?? null, messages }
})
