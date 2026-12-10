import type Anthropic from '@anthropic-ai/sdk'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { requirePermission } from '~/server/utils/requirePermission'
import { SERVICE_TRANSLATE_MODEL } from '~/server/utils/serviceTranslate'
import { cleanExerciseTranslation, EXERCISE_TRANSLATE_INSTRUCTIONS_MAX, EXERCISE_TRANSLATE_NAME_MAX, EXERCISE_TRANSLATE_SCHEMA, EXERCISE_TRANSLATE_SYSTEM_PROMPT, exerciseTranslateUserMessage } from '~/utils/exerciseTranslate'

// The exercise editor's "Traducir desde …": one exercise's name and
// instructions into another language (utils/exerciseTranslate.ts).
//
// Nothing is written here, as with the other translators: the words land in
// the editor's tab for that language, and the person's own Save -- under
// the exercises policy -- is what keeps them, corrected or not.
//
// Haiku, as for the booking page's services: a name and a paragraph is a
// translation any model gets right, and somebody is waiting for it.

const FEATURE = 'exercise_translate'
// A clinic putting its library into a third language may do a few hundred
// in a sitting.
const LIMITS = { perHour: 200, perDay: 600 }
const TIMEOUT_MS = 25_000
const CODE = /^[a-z]{2}$/

export default defineEventHandler(async (event) => {
  // The exercise library's own gate (utils/routePermissions.ts).
  const { teamMember } = await requirePermission(event, 'exercises_manage')

  const body = (await readBody<{ name?: unknown; instructions?: unknown; from?: unknown; to?: unknown }>(event)) ?? {}
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const instructions = typeof body.instructions === 'string' ? body.instructions.trim() : ''
  const from = typeof body.from === 'string' ? body.from : ''
  const to = typeof body.to === 'string' ? body.to : ''
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
  if (!CODE.test(from) || !CODE.test(to) || from === to) throw createError({ statusCode: 400, statusMessage: 'from and to must be two different languages' })
  if (name.length > EXERCISE_TRANSLATE_NAME_MAX || instructions.length > EXERCISE_TRANSLATE_INSTRUCTIONS_MAX) throw createError({ statusCode: 400, statusMessage: 'Too long to translate' })

  const apiKey = useRuntimeConfig().anthropicApiKey
  // Not configured is a normal state (local, CI): the editor says so.
  if (!apiKey) return { available: false as const }

  const service = serverSupabaseServiceRole<Database>(event)
  if (await aiDraftOverLimit(service, teamMember.account_id, FEATURE, LIMITS)) return { available: true as const, limited: true as const }

  const client = await createAnthropicClient(apiKey, { feature: FEATURE, accountId: teamMember.account_id })
  try {
    const message = await client.beta.messages.create(
      {
        model: SERVICE_TRANSLATE_MODEL,
        max_tokens: 4000,
        thinking: { type: 'disabled' },
        output_config: { format: { type: 'json_schema', schema: EXERCISE_TRANSLATE_SCHEMA as unknown as Record<string, unknown> } },
        system: EXERCISE_TRANSLATE_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: exerciseTranslateUserMessage({ name, instructions, from, to }) }],
      },
      { timeout: TIMEOUT_MS, maxRetries: 0 },
    )
    if (message.stop_reason !== 'end_turn') return { available: true as const, translation: null }
    const text = message.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
    let value: unknown = null
    try {
      value = JSON.parse(text)
    } catch {
      // Structured output rules this out; nothing usable is null below.
    }
    return { available: true as const, translation: cleanExerciseTranslation(value) }
  } catch (err) {
    console.error('[exercises/translate] model request failed:', (err as Error)?.message ?? err)
    return { available: true as const, translation: null }
  }
})
