import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { requireReceptionist } from '~/server/utils/requireGrowth'
import { readClinicWebsite, type SheetFillResult } from '~/server/utils/receptionistKnowledgeModel'
import { modelFailureMessage } from '~/utils/modelFailure'
import { cleanSheet, mergeFound } from '~/utils/receptionistKnowledge'
import { clinicWebsiteUrl } from '~/utils/receptionistKnowledgeInterview'

// "Preparar a Alba" > "Leer la web": the clinic's website, read into the
// sheet the page is filling in. Only empty fields are filled (mergeFound), and
// nothing is saved: the sheet goes back to the page, and the clinic's Save on
// "Lo que sabe" is what the receptionist ever reads.

// The interview's own budget, apart from the other builders'.
const KNOWLEDGE_AI_FEATURE = 'receptionist_knowledge'
const LIMITS = { perHour: 60, perDay: 200 }

interface Body {
  url?: unknown
  sheet?: unknown
}

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireReceptionist(event)
  const body = (await readBody<Body>(event).catch(() => null)) ?? {}
  const url = typeof body.url === 'string' ? clinicWebsiteUrl(body.url) : null
  if (!url) throw createError({ statusCode: 400, statusMessage: 'That does not look like a website address' })
  const sheet = cleanSheet(body.sheet)

  const apiKey = useRuntimeConfig().anthropicApiKey
  // Not configured is a normal state (local, CI): the page carries on with the questions.
  if (!apiKey) return { available: false as const }

  const service = serverSupabaseServiceRole<Database>(event)
  const limit = await aiDraftOverLimit(service, teamMember.account_id, KNOWLEDGE_AI_FEATURE, LIMITS)
  if (limit) return { available: true as const, limit }

  let result: SheetFillResult
  try {
    result = await readClinicWebsite(await createAnthropicClient(apiKey, { feature: KNOWLEDGE_AI_FEATURE, accountId: teamMember.account_id }), url)
  } catch (err) {
    console.error('[receptionist/knowledge/read-website] model request failed:', (err as Error)?.message ?? err)
    throw createError({ statusCode: 502, statusMessage: modelFailureMessage(err) })
  }
  if (result.outcome !== 'filled') return { available: true as const, outcome: result.outcome }
  const merged = mergeFound(sheet, result.value)
  return { available: true as const, outcome: 'filled' as const, sheet: merged.sheet, sections: merged.sections }
})
