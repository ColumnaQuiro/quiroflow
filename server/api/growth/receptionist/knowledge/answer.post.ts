import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { requireReceptionist } from '~/server/utils/requireGrowth'
import { readInterviewAnswer, type SheetFillResult } from '~/server/utils/receptionistKnowledgeModel'
import { modelFailureMessage } from '~/utils/modelFailure'
import { cleanSheet, mergeFound } from '~/utils/receptionistKnowledge'
import { applyVerbatim, interviewQuestion } from '~/utils/receptionistKnowledgeInterview'

// "Preparar a Alba": one written answer, put into the fields of the sheet it
// speaks to. The question is one of the interview's own (by key), so the
// section it is about is ours and not the page's to say. An answer about that
// section replaces what the sheet had there; anything else it mentions fills
// only empty fields. Nothing is saved here.

const FEATURE = 'receptionist_knowledge'
const LIMITS = { perHour: 60, perDay: 200 }
const ANSWER_MAX = 2000

interface Body {
  questionKey?: unknown
  /** The question as the page showed it, in the person's language. */
  question?: unknown
  answer?: unknown
  sheet?: unknown
}

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireReceptionist(event)
  const body = (await readBody<Body>(event).catch(() => null)) ?? {}
  const question = typeof body.questionKey === 'string' ? interviewQuestion(body.questionKey) : null
  if (!question) throw createError({ statusCode: 400, statusMessage: 'Unknown question' })
  const answer = typeof body.answer === 'string' ? body.answer.trim().slice(0, ANSWER_MAX) : ''
  if (!answer) throw createError({ statusCode: 400, statusMessage: 'Write an answer, or skip the question' })
  const sheet = cleanSheet(body.sheet)
  const asked = typeof body.question === 'string' && body.question.trim() ? body.question.trim().slice(0, 400) : question.ask(sheet).es

  const apiKey = useRuntimeConfig().anthropicApiKey
  // Without a model the answer is kept as written, where the question puts it.
  if (!apiKey) return { sheet: applyVerbatim(sheet, question.key, answer), sections: [question.section], placed: false }

  const service = serverSupabaseServiceRole<Database>(event)
  const limit = await aiDraftOverLimit(service, teamMember.account_id, FEATURE, LIMITS)
  if (limit) return { sheet: applyVerbatim(sheet, question.key, answer), sections: [question.section], placed: false, limit }

  let result: SheetFillResult
  try {
    result = await readInterviewAnswer(await createAnthropicClient(apiKey, { feature: FEATURE, accountId: teamMember.account_id }), { question: asked, answer })
  } catch (err) {
    console.error('[receptionist/knowledge/answer] model request failed:', (err as Error)?.message ?? err)
    throw createError({ statusCode: 502, statusMessage: modelFailureMessage(err) })
  }
  const merged = result.outcome === 'filled' ? mergeFound(sheet, result.value, { overwrite: [question.section] }) : null
  // Nothing placed (a refusal, an answer the model could not read): kept as written.
  if (!merged || !merged.sections.length) return { sheet: applyVerbatim(sheet, question.key, answer), sections: [question.section], placed: false }
  return { sheet: merged.sheet, sections: merged.sections, placed: true }
})
