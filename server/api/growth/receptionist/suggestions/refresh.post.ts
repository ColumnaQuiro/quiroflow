import { serverSupabaseServiceRole } from '#supabase/server'
import { requireReceptionist } from '~/server/utils/requireGrowth'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { SUGGESTIONS_FEATURE, generateReceptionistSuggestions } from '~/server/utils/receptionistSuggestions'

// "Revisar ahora": the weekly look, on demand -- for a clinic that has just
// switched the receptionist on and would otherwise wait for Monday. A model
// call over the last week each time, so a few a day at most.
const LIMITS = { perHour: 2, perDay: 4 }

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireReceptionist(event)
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole(event)
  if (await aiDraftOverLimit(service, accountId, SUGGESTIONS_FEATURE, LIMITS)) {
    throw createError({ statusCode: 429, statusMessage: 'Looked recently; try again later' })
  }
  try {
    return await generateReceptionistSuggestions(service, accountId)
  } catch (err) {
    console.error('[receptionist-suggestions] refresh', accountId, (err as Error)?.message ?? err)
    throw createError({ statusCode: 500, statusMessage: 'Could not look for suggestions' })
  }
})
