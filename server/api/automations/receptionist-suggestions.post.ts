import { serverSupabaseServiceRole } from '#supabase/server'
import { generateReceptionistSuggestions, receptionistWantsSuggestions } from '~/server/utils/receptionistSuggestions'

// One clinic's weekly "Mejoras sugeridas": called through pg_net by
// same-day-cron (dispatchDueReceptionistSuggestions), which has already
// claimed the week's run for it. A function call of its own so a slow model
// call has the whole 60 seconds and holds up nothing else. Not a *-cron
// endpoint: no pg_cron job calls it, so check:crons-scheduled has nothing to
// look for.
export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const body = (await readBody<{ accountId?: unknown }>(event).catch(() => null)) ?? {}
  const accountId = typeof body.accountId === 'string' ? body.accountId : null
  if (!accountId) throw createError({ statusCode: 400, statusMessage: 'accountId is required' })

  const service = serverSupabaseServiceRole(event)
  // Switched off, or no longer on the subscription, since the cron looked.
  if (!(await receptionistWantsSuggestions(service, accountId))) return { skipped: true }
  try {
    return await generateReceptionistSuggestions(service, accountId)
  } catch (err) {
    console.error('[receptionist-suggestions]', accountId, (err as Error)?.message ?? err)
    throw createError({ statusCode: 500, statusMessage: 'Could not look for suggestions' })
  }
})
