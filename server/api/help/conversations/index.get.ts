import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requireTeamMember } from '~/server/utils/requirePermission'

// "Conversaciones": this person's own, and the clinic's threads with the
// QuiroFlow team that somebody else opened.
export default defineEventHandler(async (event) => {
  const { teamMember: me } = await requireTeamMember(event)
  const db = serverSupabaseServiceRole<Database>(event)
  const [own, threads] = await Promise.all([
    db.from('help_conversations').select('id, title, last_message_at, support_conversation_id').eq('team_member_id', me.id).order('last_message_at', { ascending: false }).limit(60),
    db.from('support_conversations').select('id, subject, status, clinic_unread, last_message_at, opened_by_team_member_id, team_members(full_name)').eq('account_id', me.account_id).order('last_message_at', { ascending: false }).limit(60),
  ])
  if (own.error || threads.error) throw createError({ statusCode: 400, statusMessage: (own.error ?? threads.error)!.message })
  const byId = new Map(threads.data.map((x) => [x.id, x]))
  const mine = new Set(own.data.map((c) => c.support_conversation_id))
  return {
    own: own.data.map((c) => {
      const thread = c.support_conversation_id ? byId.get(c.support_conversation_id) : undefined
      const at = thread && thread.last_message_at > c.last_message_at ? thread.last_message_at : c.last_message_at
      return { id: c.id, title: c.title, at, answered: thread?.status === 'answered', unread: !!thread?.clinic_unread }
    }).sort((a, b) => b.at.localeCompare(a.at)),
    clinic: threads.data
      .filter((x) => !mine.has(x.id))
      .map((x) => ({ threadId: x.id, title: x.subject, at: x.last_message_at, by: (x.team_members as { full_name?: string } | null)?.full_name ?? null, answered: x.status === 'answered', unread: x.clinic_unread && x.opened_by_team_member_id === me.id })),
  }
})
