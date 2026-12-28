import type { Database } from '~/types/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { notifyInboxTeamMembers } from '~/server/utils/pushNotifications'
import { helpAnswerAsText, helpNoteParts, helpTitle, type HelpPayload } from '~/utils/helpAnswer'
import { helpScreenCrumb, helpScreenOf } from '~/utils/helpScreens'
import { readKeptHelpImage } from '~/server/utils/helpConversations'

// The thread between a clinic and the QuiroFlow team
// (support_conversations, support_messages), and its copy in the Inbox of
// the account that answers (support_platform). The database copies the
// messages (support_messages_to_inbox); this adds what a colleague of the
// person asking should not read in the thread itself: the conversation with
// the assistant, where they were, and their screenshots.
//
// Written with the service role: a clinic cannot set admin_unread or status
// for itself, so every statement is pinned to the caller's own account.

type Db = SupabaseClient<Database>
interface Sender {
  id: string
  account_id: string
}

export async function openSupportThread(db: Db, me: Sender, message: string): Promise<string> {
  const { data, error } = await db
    .from('support_conversations')
    .insert({ account_id: me.account_id, opened_by_team_member_id: me.id, subject: helpTitle(message), last_message_at: new Date().toISOString() })
    .select('id')
    .single()
  if (error || !data) throw createError({ statusCode: 400, statusMessage: error?.message ?? 'Could not start the conversation' })
  return data.id
}

export async function writeToSupport(db: Db, me: Sender, threadId: string, message: string, imagePath: string | null) {
  const { data: thread, error } = await db
    .from('support_conversations')
    .update({ status: 'open', admin_unread: true, last_message_at: new Date().toISOString() })
    .eq('id', threadId)
    .eq('account_id', me.account_id)
    .select('id')
    .maybeSingle()
  if (error) throw createError({ statusCode: 400, statusMessage: error.message })
  if (!thread) throw createError({ statusCode: 404, statusMessage: 'Conversation not found' })
  const { data, error: failed } = await db
    .from('support_messages')
    .insert({ conversation_id: threadId, account_id: me.account_id, direction: 'from_clinic', body: message, author_team_member_id: me.id, image_path: imagePath })
    .select('*')
    .single()
  if (failed || !data) throw createError({ statusCode: 400, statusMessage: failed?.message ?? 'Could not send the message' })
  return data
}

/**
 * Tells the account that answers: a push, and on the first message what came
 * with it. The message has been sent by now, so nothing here may fail it.
 */
export async function tellSupportTeam(db: Db, me: Sender, threadId: string, message: string, imagePath: string | null, first?: { helpConversationId: string | null; screen: string | null }): Promise<void> {
  const { data: platform } = await db.from('support_platform').select('account_id').maybeSingle()
  if (!platform) return
  const to = platform.account_id
  const key = `support:${threadId}`
  const [{ data: account }, { data: person }] = await Promise.all([
    db.from('accounts').select('name').eq('id', me.account_id).maybeSingle(),
    db.from('team_members').select('full_name, account_roles(name)').eq('id', me.id).maybeSingle(),
  ])

  const images: (string | null)[] = [imagePath]
  if (first) {
    const { data: said } = first.helpConversationId
      ? await db.from('help_assistant_messages').select('role, body, payload, image_path').eq('conversation_id', first.helpConversationId).eq('team_member_id', me.id).order('created_at').limit(60)
      : { data: [] }
    const screen = helpScreenOf(first.screen ?? '')
    const role = (person?.account_roles as { name?: string } | null)?.name
    const about = [
      `Clínica: ${account?.name ?? ''}`,
      `Persona: ${person?.full_name ?? ''}${role ? ` (${role})` : ''}`,
      ...(screen ? [`Pantalla: ${helpScreenCrumb(screen, (_en, es) => es)}`] : []),
    ].join('\n')
    const talk = (said ?? []).map((m) => (m.role === 'user' ? `${m.image_path ? '[Captura] ' : ''}Pregunta: ${m.body}` : `Asistente: ${helpAnswerAsText(m.body, m.payload as unknown as HelpPayload | null) || 'sin respuesta en la ayuda'}`)).join('\n\n')
    for (const part of helpNoteParts([about, talk].filter(Boolean).join('\n\n'))) {
      const { error } = await db.from('inbox_notes').insert({ account_id: to, conversation_key: key, body: part })
      if (error) console.error('[support] context not added to the Inbox:', error.message)
    }
    images.unshift(...(said ?? []).map((m) => m.image_path))
  }
  for (const from of images) {
    const bytes = from ? await readKeptHelpImage(db, from) : null
    if (!from || !bytes) continue
    const ext = from.split('.').pop()!
    const type = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
    const path = `${to}/support/${crypto.randomUUID()}.${ext}`
    const { error } = await db.storage.from('whatsapp-media').upload(path, bytes, { contentType: type })
    if (error) console.error('[support] screenshot not copied:', error.message)
    else await db.from('whatsapp_messages').insert({ account_id: to, channel: 'support', direction: 'inbound', status: 'received', external_contact_id: key, media_type: 'image', media_mime_type: type, media_storage_path: path })
  }
  await notifyInboxTeamMembers(db as never, to, [account?.name, person?.full_name].filter(Boolean).join(' · ') || 'QuiroFlow', message.slice(0, 120), { channel: 'support', key })
}
