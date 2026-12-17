import { serverSupabaseServiceRole } from '#supabase/server'
import { deliverHttpOutboxJob, drainHttpOutbox, httpOutboxStore } from '~/server/utils/httpOutbox'

// Drains http_outbox (20261217210650_http_outbox_replaces_pg_net.sql): the
// receptionist's one-conversation calls and the clinics' webhooks, which the
// database used to send itself through pg_net. One batch per call.
//
// Called two ways:
//   * Supabase: pg_cron's outbox-worker-minute, every minute and only when
//     http_outbox_due() says there is something to do (or the heartbeat is
//     getting old). Scheduled by that migration, cloned from
//     appointment-same-day-15min, so check:crons-scheduled finds it.
//   * AWS: `node scripts/outbox-worker.mjs` in the worker container, about
//     once a second, straight at the app container (not through Caddy).
//
// The receptionist's calls go to this request's own origin, with the cron
// secret; each is its own function call on Netlify, so a batch of them runs
// in parallel well inside this one's 60 seconds.
const DEFAULT_LIMIT = 20
const CONCURRENCY = 10

export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const body = (await readBody<{ limit?: unknown }>(event).catch(() => null)) ?? {}
  const limit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? Math.min(Math.max(Math.floor(body.limit), 1), 50) : DEFAULT_LIMIT

  const service = serverSupabaseServiceRole(event)
  const appOrigin = getRequestURL(event).origin
  try {
    return await drainHttpOutbox({
      store: httpOutboxStore(service as any),
      deliver: (job) => deliverHttpOutboxJob(job, { appOrigin, cronSecret: runtimeConfig.cronSecret }),
      limit,
      concurrency: CONCURRENCY,
    })
  } catch (err) {
    console.error('[outbox-cron]', (err as Error)?.message ?? err)
    throw createError({ statusCode: 500, statusMessage: 'Could not drain the outbox' })
  }
})
