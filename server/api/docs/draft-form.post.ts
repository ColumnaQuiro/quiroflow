import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { draftAiForm, type AiFormDraftResult } from '~/server/utils/aiFormDraftModel'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { requireSettingsPermission } from '~/server/utils/requirePermission'
import { modelFailureMessage, modelTimedOut } from '~/utils/modelFailure'
import { AI_FORM_MAX_DESCRIPTION, AI_FORM_MAX_SOURCE, aiFormLanguage, type AiFormPart } from '~/utils/aiFormDraft'

// Settings > Docs > "Create with AI": a description of a form, or the text
// of one pasted from the clinic's old software, in; a draft of it as editor
// blocks, out (utils/aiFormDraft.ts).
//
// Nothing is written here. The draft goes back to the editor unsaved, and
// the person's own Save -- under the same doc_templates policies as a form
// built by hand -- is what creates the template. So a draft nobody wanted
// leaves nothing behind, and the model never touches the clinic's data.

// A budget per clinic (aiDraftOverLimit), counted per builder, in requests.
// A long pasted form is drafted in parts, one request each (up to ~10 for
// the longest paste the dialog takes), so the counts are higher than one
// draft per request would need. A part is a fraction of a whole form's
// answer, so what an hour can cost is no more than it was at 20 whole forms.
const FEATURE = 'form_builder'
const LIMITS = { perHour: 60, perDay: 180 }

interface Body {
  description?: unknown
  source?: unknown
  language?: unknown
  /** { index, total } when the dialog drafts a long pasted form in parts. */
  part?: unknown
}

function readPart(value: unknown): AiFormPart | null {
  if (!value || typeof value !== 'object') return null
  const { index, total } = value as Record<string, unknown>
  if (!Number.isInteger(index) || !Number.isInteger(total)) return null
  if ((total as number) < 2 || (total as number) > 50 || (index as number) < 0 || (index as number) >= (total as number)) return null
  return { index: index as number, total: total as number }
}

export default defineEventHandler(async (event) => {
  // The Docs page's own gate: settings access and communication_config, as
  // the doc_templates insert policy requires to save what comes back.
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')

  const body = (await readBody<Body>(event)) ?? {}
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  const source = typeof body.source === 'string' ? body.source.trim() : ''
  if (!description && !source) throw createError({ statusCode: 400, statusMessage: 'Describe the form, or paste the one you have' })
  if (description.length > AI_FORM_MAX_DESCRIPTION) throw createError({ statusCode: 400, statusMessage: 'That description is too long' })
  if (source.length > AI_FORM_MAX_SOURCE) throw createError({ statusCode: 400, statusMessage: 'That form is too long to paste in one go' })
  const language = aiFormLanguage(body.language)
  const part = source ? readPart(body.part) : null

  const apiKey = useRuntimeConfig().anthropicApiKey
  // Not configured is a normal state (local, CI): the dialog says so.
  if (!apiKey) return { available: false as const }

  // ai_usage is service-role only: no clinic reads another's spending.
  const service = serverSupabaseServiceRole<Database>(event)
  const limit = await aiDraftOverLimit(service, teamMember.account_id, FEATURE, LIMITS)
  if (limit) return { available: true as const, limit }

  const client = await createAnthropicClient(apiKey, { feature: FEATURE, accountId: teamMember.account_id })
  let result: AiFormDraftResult
  try {
    result = await draftAiForm(client, { description, source, language, part })
  } catch (err) {
    console.error('[docs/draft-form] model request failed:', (err as Error)?.message ?? err, part ? `(part ${part.index + 1} of ${part.total}, ${source.length} chars)` : `(${source.length} chars pasted)`)
    // 504, as the proxy would have answered a few seconds later: the dialog
    // words a timeout itself, in the person's language.
    if (modelTimedOut(err)) throw createError({ statusCode: 504, statusMessage: 'Drafting the form took too long' })
    throw createError({ statusCode: 502, statusMessage: modelFailureMessage(err) })
  }

  if (result.outcome === 'drafted') return { available: true as const, draft: result.draft }
  if (result.outcome === 'refused') return { available: true as const, refused: true as const }
  if (result.outcome === 'too_long') {
    throw createError({ statusCode: 422, statusMessage: 'That form is too long to draft in one go. Try it in parts.' })
  }
  return { available: true as const, empty: true as const }
})
