import { gunzipSync, gzipSync } from 'node:zlib'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'

// Moves activity-log rows out of audit_logs into gzipped JSON-lines files in
// the private `audit-archive` bucket, and keeps those files clean of
// patients anonymised later. Why, and what the database guarantees, is in
// 20261209172501_audit_log_archive.sql; the cron that drives this is
// server/api/platform/audit-archive-cron.post.ts.
//
// The order is what makes it safe: write the file, read it back and check
// every row is in it, and only then ask the database to record the file and
// delete those rows -- which it does in one transaction, refusing if a
// single one of them is not there. A run cut off at any point leaves either
// nothing changed or, at worst, a file with no record, whose rows are still
// in audit_logs and go into the next file.

export const AUDIT_ARCHIVE_BUCKET = 'audit-archive'
export type AuditArchiveKind = 'imported' | 'retention'

export interface AuditArchiveRow {
  id: string
  account_id: string
  created_at: string
  entity_type: string
  patient_id: string | null
  summary: string | null
  changes: unknown
  snapshot: unknown
  [column: string]: unknown
}

type Admin = SupabaseClient<Database>

/** <account>/<kind>/<first day>_<id>.jsonl.gz: listed by account, sorted by date. */
export function auditArchivePath(accountId: string, kind: AuditArchiveKind, firstAt: string, id: string) {
  return `${accountId}/${kind}/${firstAt.slice(0, 10)}_${id}.jsonl.gz`
}

/** One JSON object per line, gzipped: readable with `zcat | jq` and nothing else. */
export function encodeAuditArchive(rows: AuditArchiveRow[]): Buffer {
  return gzipSync(Buffer.from(rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'))
}

export function decodeAuditArchive(file: Buffer | Uint8Array): AuditArchiveRow[] {
  return gunzipSync(file)
    .toString('utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AuditArchiveRow)
}

/**
 * What anonymize_patient does to a patient's rows in audit_logs
 * (20261017182107_record_retention.sql), done to a file: who did what and
 * when stays, what the record said goes. Money keeps its amounts.
 */
export function blankAnonymisedAuditRows(rows: AuditArchiveRow[], patientIds: Iterable<string>): AuditArchiveRow[] {
  const gone = new Set(patientIds)
  const money = new Set(['payment', 'invoice', 'account_credit'])
  return rows.map((r) => {
    if (!r.patient_id || !gone.has(r.patient_id) || (r.snapshot == null && r.changes == null)) return r
    const keep = money.has(r.entity_type)
    return { ...r, snapshot: null, changes: keep ? r.changes : null, summary: keep ? r.summary : 'Datos anonimizados' }
  })
}

/** The file as written, read back: the same rows, in the same order, byte for byte. */
async function readBack(admin: Admin, path: string, expected: AuditArchiveRow[]) {
  const { data, error } = await admin.storage.from(AUDIT_ARCHIVE_BUCKET).download(path)
  if (error || !data) throw new Error(`audit archive ${path}: could not read it back (${error?.message ?? 'no data'})`)
  const read = decodeAuditArchive(Buffer.from(await data.arrayBuffer()))
  const same = read.length === expected.length && read.every((r, i) => JSON.stringify(r) === JSON.stringify(expected[i]))
  if (!same) throw new Error(`audit archive ${path}: read back ${read.length} rows that do not match the ${expected.length} written`)
}

/**
 * Archives the next batch of one kind. Returns how many rows left
 * audit_logs, or null when there is nothing of that kind to archive.
 */
export async function archiveAuditBatch(admin: Admin, kind: AuditArchiveKind, limit = 4000): Promise<number | null> {
  const { data, error } = await admin.rpc('audit_logs_archive_batch', { p_kind: kind, p_limit: limit })
  if (error) throw new Error(`audit archive: reading a batch failed (${error.message})`)
  const batch = data as { account_id: string; rows: AuditArchiveRow[] } | null
  if (!batch?.rows?.length) return null

  const path = auditArchivePath(batch.account_id, kind, batch.rows[0]!.created_at, crypto.randomUUID())
  const { error: upload } = await admin.storage.from(AUDIT_ARCHIVE_BUCKET).upload(path, encodeAuditArchive(batch.rows), { contentType: 'application/gzip', upsert: false })
  if (upload) throw new Error(`audit archive ${path}: upload failed (${upload.message})`)
  await readBack(admin, path, batch.rows)

  const { error: commit } = await admin.rpc('audit_logs_archive_commit', {
    p_account_id: batch.account_id,
    p_kind: kind,
    p_path: path,
    p_ids: batch.rows.map((r) => r.id),
  })
  if (commit) throw new Error(`audit archive ${path}: recording it failed, nothing was deleted (${commit.message})`)
  return batch.rows.length
}

/**
 * Rewrites the next file that mentions a patient anonymised since it was
 * written. Returns false when there is none. The nightly backup keeps the
 * previous version in S3, as it keeps every patient file a clinic deletes.
 */
export async function scrubAuditArchive(admin: Admin): Promise<boolean> {
  // Taken before the list is read: a patient anonymised while this runs is
  // later than it, so the file comes up again next time.
  const startedAt = new Date().toISOString()
  const { data, error } = await admin.rpc('audit_archives_needing_scrub', { p_limit: 1 })
  if (error) throw new Error(`audit archive: finding files to scrub failed (${error.message})`)
  const archive = data?.[0]
  if (!archive) return false

  const bucket = admin.storage.from(AUDIT_ARCHIVE_BUCKET)
  const { data: file, error: download } = await bucket.download(archive.path)
  if (download || !file) throw new Error(`audit archive ${archive.path}: could not read it to scrub (${download?.message ?? 'no data'})`)
  const rows = blankAnonymisedAuditRows(decodeAuditArchive(Buffer.from(await file.arrayBuffer())), archive.anonymized_patient_ids)

  const { error: upload } = await bucket.upload(archive.path, encodeAuditArchive(rows), { contentType: 'application/gzip', upsert: true })
  if (upload) throw new Error(`audit archive ${archive.path}: rewriting it failed (${upload.message})`)
  await readBack(admin, archive.path, rows)

  const { error: mark } = await admin.from('audit_log_archives').update({ scrubbed_at: startedAt }).eq('id', archive.id)
  if (mark) throw new Error(`audit archive ${archive.path}: scrubbed, but marking it failed (${mark.message})`)
  return true
}
