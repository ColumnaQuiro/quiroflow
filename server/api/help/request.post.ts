import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database, Json } from '~/types/database.types'
import { requireTeamMember } from '~/server/utils/requirePermission'
import type { HelpPayload } from '~/utils/helpAnswer'
import { helpScreenCrumb, helpScreenOf } from '~/utils/helpScreens'

// "Pedírselo a Ana": what this person's role cannot open becomes a task for a
// colleague who can. It lands in their bell, saying who asks for it.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember: me } = await requireTeamMember(event)
  const db = serverSupabaseServiceRole<Database>(event)
  const body = await readBody<{ messageId?: string; memberId?: string; language?: string }>(event)

  const { data: answer } = await db.from('help_assistant_messages').select('id, conversation_id, created_at, payload').eq('id', body?.messageId ?? '').eq('team_member_id', me.id).maybeSingle()
  const payload = answer?.payload as unknown as HelpPayload | null
  const person = payload?.canDo?.find((p) => p.id === body?.memberId)
  if (!answer || !payload || !person) throw createError({ statusCode: 404, statusMessage: 'Answer not found' })
  if (payload.asked?.includes(person.id)) return { asked: payload.asked }

  const { data: question } = await db
    .from('help_assistant_messages')
    .select('body')
    .eq('conversation_id', answer.conversation_id ?? '')
    .eq('role', 'user')
    .lte('created_at', answer.created_at)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const screen = helpScreenOf(payload.screen ?? '')
  const where = screen ? helpScreenCrumb(screen, (en, es) => (body?.language === 'en' ? en : es)) : ''
  const asked = (question?.body ?? '').replace(/\s+/g, ' ').trim()
  const short = asked.length > 160 ? `${asked.slice(0, 157).trimEnd()}…` : asked
  // As the person themselves: the policy "staff add tasks" says who may be
  // given one, and the database stamps who asked.
  const { error } = await supabase.from('staff_tasks').insert({ account_id: me.account_id, team_member_id: person.id, title: where ? `${short} (${where})` : short })
  if (error) throw createError({ statusCode: 400, statusMessage: error.message })

  const all = [...(payload.asked ?? []), person.id]
  await db.from('help_assistant_messages').update({ payload: { ...payload, asked: all } as unknown as Json }).eq('id', answer.id)
  return { asked: all }
})
