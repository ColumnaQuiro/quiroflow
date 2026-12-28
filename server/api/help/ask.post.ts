import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { requireTeamMember } from '~/server/utils/requirePermission'
import { askHelpAssistant, type HelpTurn } from '~/server/utils/helpAssistant'
import { dropOldHelpImages, helpMessageOut, keepHelpImage, ownHelpConversation, readHelpImage, saveHelpMessage, startHelpConversation, whoCanOpen, type HelpDb } from '~/server/utils/helpConversations'
import { helpQuestionLimit } from '~/utils/helpAssistantGuard'
import { HELP_MAX_IMAGE_BYTES, HELP_MAX_QUESTION, helpAnswerAsText, helpTitle, type HelpPayload } from '~/utils/helpAnswer'
import { helpScreenOf } from '~/utils/helpScreens'
import { isUiLanguage } from '~/utils/uiLanguage'

// A question to the help assistant, in a new conversation or one of theirs.
//
// Whatever happens to the model, an answer is stored and returned: `outcome`
// says which, and the panel words it ("no lo tengo", "ahora no puedo") and
// offers a person.

/** How much of the conversation the model is reminded of. */
const HISTORY = 16

export default defineEventHandler(async (event) => {
  const { supabase, teamMember: me } = await requireTeamMember(event)
  const db = serverSupabaseServiceRole<Database>(event)

  const body = await readBody<{ conversationId?: string; question?: string; language?: string; screen?: string; clinicId?: string; image?: string }>(event)
  const question = (body?.question ?? '').trim()
  if (!question) throw createError({ statusCode: 400, statusMessage: 'A question is required' })
  if (question.length > HELP_MAX_QUESTION) throw createError({ statusCode: 400, statusMessage: 'That question is too long' })
  const image = body?.image ? readHelpImage(body.image) : null
  if (body?.image && (!image || image.bytes.length > HELP_MAX_IMAGE_BYTES)) throw createError({ statusCode: 400, statusMessage: 'That image cannot be used' })
  const language = isUiLanguage(body?.language) ? body.language : 'es'
  const screen = helpScreenOf(String(body?.screen ?? ''))?.path ?? null

  // Counted before anything is stored, so a burst cannot grow the table.
  const limit = helpQuestionLimit(await countQuestions(db, me.id))

  const conversation = body?.conversationId ? await ownHelpConversation(db, me, body.conversationId) : await startHelpConversation(db, me, helpTitle(question))
  const { data: before } = await db
    .from('help_assistant_messages')
    .select('role, body, payload, image_path')
    .eq('conversation_id', conversation.id)
    .order('created_at', { ascending: false })
    .limit(HISTORY)

  const imagePath = image && !limit ? await keepHelpImage(db, me, image) : null
  const asked = await saveHelpMessage(db, me, conversation.id, { role: 'user', body: question, screen, imagePath })

  let answerBody = ''
  let source: string | null = null
  let payload: HelpPayload = { outcome: limit ? (limit === 'hour' ? 'limit_hour' : 'limit_day') : 'unavailable' }
  const apiKey = useRuntimeConfig().anthropicApiKey
  if (!limit && apiKey) {
    try {
      // Only this account's own location: it goes to the model as "here".
      const { data: clinic } = body?.clinicId ? await db.from('clinics').select('id').eq('id', body.clinicId).eq('account_id', me.account_id).maybeSingle() : { data: null }
      const answer = await askHelpAssistant({
        apiKey,
        language,
        question,
        history: turnsOf((before ?? []).reverse()),
        image,
        screen,
        clinicId: clinic?.id ?? null,
        context: { user: supabase as never, service: db as never, accountId: me.account_id, personName: '', clientName: 'help' },
      })
      if (answer) {
        answerBody = answer.body
        source = answer.source
        payload = { ...answer.payload, ...(answer.slots ? { slots: answer.slots } : {}) }
        if (payload.screen) {
          const who = await whoCanOpen(db, me, payload.screen)
          if (who === 'nobody') payload = { ...payload, screen: undefined, guide: undefined }
          else if (who !== 'me') {
            payload = { outcome: 'denied', screen: payload.screen, canDo: who }
            answerBody = ''
          }
        }
      }
    } catch (err) {
      console.error('[help/ask] no answer:', (err as Error)?.message ?? err)
    }
  }

  const answered = await saveHelpMessage(db, me, conversation.id, { role: 'assistant', body: answerBody, payload, source })
  await dropOldHelpImages(db, me.account_id).catch((e) => console.error('[help/ask] old screenshots:', e?.message ?? e))
  return { conversationId: conversation.id, question: await helpMessageOut(db, asked), answer: await helpMessageOut(db, answered) }
})

/** What was said, as turns that alternate and start with the person, which is what the model takes. */
function turnsOf(rows: { role: string; body: string; payload: unknown; image_path: string | null }[]): HelpTurn[] {
  const turns: HelpTurn[] = []
  for (const r of rows) {
    const role = r.role === 'user' ? 'user' : 'assistant'
    const payload = r.payload as HelpPayload | null
    const text = role === 'user' ? `${r.image_path ? '[With a screenshot] ' : ''}${r.body}` : helpAnswerAsText(r.body, payload) || `(${payload?.outcome ?? 'no answer'})`
    const last = turns[turns.length - 1]
    if (!last && role === 'assistant') continue
    if (last?.role === role) last.text += `\n${text}`
    else turns.push({ role, text })
  }
  // The question being asked now is the next one.
  if (turns[turns.length - 1]?.role === 'user') turns.pop()
  return turns
}

/** Questions this member has asked in the last hour and day. */
async function countQuestions(db: HelpDb, teamMemberId: string): Promise<{ lastHour: number; lastDay: number }> {
  const count = async (ms: number) => {
    const { count, error } = await db
      .from('help_assistant_messages')
      .select('id', { count: 'exact', head: true })
      .eq('team_member_id', teamMemberId)
      .eq('role', 'user')
      .gte('created_at', new Date(Date.now() - ms).toISOString())
    // Unreadable counts as over the limit: a budget that fails open is no budget.
    if (error) {
      console.error('[help/ask] could not count questions:', error.message)
      return Number.POSITIVE_INFINITY
    }
    return count ?? 0
  }
  const [lastHour, lastDay] = await Promise.all([count(3600_000), count(86400_000)])
  return { lastHour, lastDay }
}
