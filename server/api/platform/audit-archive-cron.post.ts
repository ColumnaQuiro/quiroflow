import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'

// Moves activity-log rows nobody reads day to day into files
// (server/utils/auditArchive.ts, 20261209172501_audit_log_archive.sql):
// first the per-record rows imports left behind, then anything older than a
// year, then rewrites any file that mentions a patient anonymised since.
//
// Every 10 minutes. Each run works for up to BUDGET_MS and stops between
// batches, never inside one; a batch is ~4,000 rows. The backlog of 9 Dec
// 2026 (~430,000 import rows) clears in a couple of hours; after that a run
// finds nothing and costs one query per account.
//
// Same X-Cron-Secret pattern as every other scheduled job; the pg_cron job is
// created by hand against production (CLAUDE.md, "Scheduling a cron").
const BUDGET_MS = 30_000

export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const admin = serverSupabaseServiceRole<Database>(event)
  const deadline = Date.now() + BUDGET_MS
  const archived: Record<AuditArchiveKind, number> = { imported: 0, retention: 0 }
  let files = 0
  let scrubbed = 0

  for (const kind of ['imported', 'retention'] as const) {
    while (Date.now() < deadline) {
      const n = await archiveAuditBatch(admin, kind)
      if (n === null) break
      archived[kind] += n
      files++
    }
  }
  while (Date.now() < deadline && (await scrubAuditArchive(admin))) scrubbed++

  return { archived, files, scrubbed }
})
