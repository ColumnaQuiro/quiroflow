import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requireTeamMember } from '~/server/utils/requirePermission'
import { dropOldHelpImages, helpImageUrl, keepHelpImage, ownHelpConversation, readHelpImage, startHelpConversation } from '~/server/utils/helpConversations'
import { openSupportThread, tellSupportTeam, writeToSupport } from '~/server/utils/supportThreads'
import { HELP_MAX_IMAGE_BYTES, helpTitle, type HelpMessage } from '~/utils/helpAnswer'
import { helpScreenOf } from '~/utils/helpScreens'

// A message to the QuiroFlow team: passing a conversation to them the first
// time, and writing to them after that. `threadId` is a thread a colleague
// opened, which anybody in the clinic can follow.
export default defineEventHandler(async (event) => {
  const { teamMember: me } = await requireTeamMember(event)
  const db = serverSupabaseServiceRole<Database>(event)
  const body = await readBody<{ conversationId?: string; threadId?: string; message?: string; screen?: string; image?: string }>(event)
  const message = (body?.message ?? '').trim()
  if (!message) throw createError({ statusCode: 400, statusMessage: 'A message is required' })
  if (message.length > 5000) throw createError({ statusCode: 400, statusMessage: 'That message is too long' })
  const image = body?.image ? readHelpImage(body.image) : null
  if (body?.image && (!image || image.bytes.length > HELP_MAX_IMAGE_BYTES)) throw createError({ statusCode: 400, statusMessage: 'That image cannot be used' })

  const conversation = body?.threadId ? null : body?.conversationId ? await ownHelpConversation(db, me, body.conversationId) : await startHelpConversation(db, me, helpTitle(message))
  let threadId = body?.threadId ?? conversation?.support_conversation_id ?? null
  const first = !threadId
  if (!threadId) threadId = await openSupportThread(db, me, message)
  const imagePath = image ? await keepHelpImage(db, me, image) : null
  const sent = await writeToSupport(db, me, threadId, message, imagePath)
  if (conversation) {
    await db
      .from('help_conversations')
      .update({ last_message_at: sent.created_at, ...(first ? { support_conversation_id: threadId, handed_over_at: sent.created_at } : {}) })
      .eq('id', conversation.id)
  }
  try {
    await tellSupportTeam(db, me, threadId, message, imagePath, first ? { helpConversationId: conversation?.id ?? null, screen: helpScreenOf(String(body?.screen ?? ''))?.path ?? null } : undefined)
  } catch (err) {
    console.error('[help/team] the team was not told:', (err as Error)?.message ?? err)
  }
  await dropOldHelpImages(db, me.account_id).catch((e) => console.error('[help/team] old screenshots:', e?.message ?? e))
  const out: HelpMessage = { id: sent.id, from: 'me', body: sent.body, at: sent.created_at, imageUrl: await helpImageUrl(db, imagePath) }
  return { conversationId: conversation?.id ?? null, threadId, handedOverAt: first ? sent.created_at : (conversation?.handed_over_at ?? null), message: out }
})
