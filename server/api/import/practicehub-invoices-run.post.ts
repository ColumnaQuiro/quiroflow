import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { kickInvoicesJob, runInvoicesJobSlice } from '~/server/utils/practicehubInvoicePdfs'

// One run of the invoice-originals job for one account, then the call that
// starts the next (server/utils/practicehubInvoicePdfs.ts). The same shape as
// practicehub-forms-run.post.ts, for the same reasons: called by itself, by
// Settings > Import when a clinic presses start, and by practicehub-web-cron
// every minute for a chain Netlify cut off (server/utils/practicehubWebChain.ts).
export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  const body = await readBody<{ accountId?: string }>(event)
  if (!body?.accountId || !/^[0-9a-f-]{36}$/i.test(body.accountId)) throw createError({ statusCode: 400, statusMessage: 'accountId is required' })

  // Marked as an import's, as practicehub-forms-run.post.ts explains.
  attachAuditActor(event, null, { 'x-audit-import': 'practicehub-invoices' })
  const admin = serverSupabaseServiceRole<Database>(event)
  const job = await runInvoicesJobSlice(admin, body.accountId)
  if (job.status === 'running' && job.leaseUntil === 0) await kickInvoicesJob(getRequestURL(event).origin, body.accountId, runtimeConfig.cronSecret)
  return { status: job.status, cursor: job.cursor, total: job.total, stored: job.stored }
})
