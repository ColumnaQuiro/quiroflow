#!/usr/bin/env node
// Copies every Supabase Storage object into the new stack's S3 bucket, at the
// key the self-hosted Storage API will look for it under.
//
//   SOURCE_DB_URL=...                       # storage.objects: what exists
//   SUPABASE_S3_ENDPOINT=https://<ref>.storage.supabase.co/storage/v1/s3
//   SUPABASE_S3_REGION=eu-west-1
//   SUPABASE_S3_ACCESS_KEY_ID=... SUPABASE_S3_SECRET_ACCESS_KEY=...
//   TARGET_S3_BUCKET=... TARGET_S3_REGION=eu-west-1
//   [TARGET_S3_ENDPOINT=http://127.0.0.1:59000]   # a local S3 (MinIO) only
//   [TARGET_ACCESS_KEY_ID=... TARGET_SECRET_ACCESS_KEY=...]  # else the default chain
//     node scripts/aws-migration/copy-storage.mjs [--dry-run] [--concurrency 16]
//          [--sample 200] [--tenant stub] [--key-template '{tenant}/{bucket}/{name}/{version}']
//
// Where things are:
//
//   - The list of objects is storage.objects, not a bucket listing: the
//     database is what the Storage API answers from, so every row must have
//     its bytes, and a file with no row is not reachable anyway.
//   - The self-hosted Storage API (STORAGE_BACKEND=s3) keeps every object of
//     every bucket in ONE S3 bucket, at <tenant>/<bucket_id>/<name>/<version>
//     (no /<version> for an object that has none). --key-template and
//     --tenant (default stub, the Storage API's TENANT_ID in single-tenant
//     mode) must match how it is configured.
//
// Integrity, per object:
//
//   - downloaded size must equal storage.objects.metadata.size;
//   - when Supabase's eTag is a plain MD5 (single-part upload), the
//     downloaded bytes must hash to it;
//   - the upload carries x-amz-checksum-sha256, so S3 itself refuses a body
//     that does not match, and verify.mjs can compare it later. (S3's ETag is
//     not an MD5 under SSE-KMS, so it is not used.)
//
// Resumable and repeatable: every copied object is appended to
// <workdir>/storage-copied.jsonl with its key, size and sha256, and is skipped
// on the next run. An upsert gives an object a new version, so a new key: a
// run days before the night copies the 21 GB, and the run on the night copies
// only what changed since. Nothing is ever deleted from the target.
//
// It prints counts and sizes, never an object name: names carry patients'
// uploaded file names.

import { S3Client, GetObjectCommand, PutObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'
import { createWriteStream, createReadStream, existsSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import {
  parseArgs, requireEnv, fail, workdir, writePrivate, appendPrivate, timer, fmtBytes, fmtMs, sqlJson, storageKey,
  STORAGE_SQL, DEFAULT_KEY_TEMPLATE,
} from './lib.mjs'

const args = parseArgs()
const dryRun = Boolean(args.dryRun)
const concurrency = Number(args.concurrency ?? 16)
const sample = args.sample ? Number(args.sample) : null
const tenant = args.tenant ?? process.env.STORAGE_TENANT_ID ?? 'stub'
const keyTemplate = args.keyTemplate ?? DEFAULT_KEY_TEMPLATE
const dir = workdir(args)
const manifestFile = `${dir}/storage-manifest.jsonl`
const copiedFile = `${dir}/storage-copied.jsonl`
const tmpDir = `${dir}/storage-tmp`
const t = timer(dir, `copy-storage${dryRun ? ' --dry-run' : ''}${sample ? ` --sample ${sample}` : ''}`)

const env = requireEnv([
  'SOURCE_DB_URL', 'SUPABASE_S3_ENDPOINT', 'SUPABASE_S3_REGION', 'SUPABASE_S3_ACCESS_KEY_ID',
  'SUPABASE_S3_SECRET_ACCESS_KEY', 'TARGET_S3_BUCKET', 'TARGET_S3_REGION',
])

const source = new S3Client({
  endpoint: env.SUPABASE_S3_ENDPOINT,
  region: env.SUPABASE_S3_REGION,
  forcePathStyle: true,
  credentials: { accessKeyId: env.SUPABASE_S3_ACCESS_KEY_ID, secretAccessKey: env.SUPABASE_S3_SECRET_ACCESS_KEY },
  maxAttempts: 5,
})

const target = new S3Client({
  region: env.TARGET_S3_REGION,
  ...(process.env.TARGET_S3_ENDPOINT ? { endpoint: process.env.TARGET_S3_ENDPOINT, forcePathStyle: true } : {}),
  ...(process.env.TARGET_ACCESS_KEY_ID
    ? { credentials: { accessKeyId: process.env.TARGET_ACCESS_KEY_ID, secretAccessKey: process.env.TARGET_SECRET_ACCESS_KEY } }
    : {}),
  maxAttempts: 5,
})

async function readManifest() {
  const rows = await sqlJson(env.SOURCE_DB_URL, STORAGE_SQL)
  for (const o of rows) o.key = storageKey(o, keyTemplate, tenant)
  return rows
}

function readCopied() {
  const done = new Map()
  if (!existsSync(copiedFile)) return done
  for (const line of readFileSync(copiedFile, 'utf8').split('\n')) {
    if (!line) continue
    const r = JSON.parse(line)
    done.set(r.key, r)
  }
  return done
}

/** Downloads one object to a temp file, hashing as it goes. */
async function download(o, file) {
  const res = await source.send(new GetObjectCommand({ Bucket: o.bucket, Key: o.name }))
  const md5 = createHash('md5')
  const sha = createHash('sha256')
  let bytes = 0
  await pipeline(
    res.Body,
    new Transform({ transform(chunk, _enc, cb) { md5.update(chunk); sha.update(chunk); bytes += chunk.length; cb(null, chunk) } }),
    createWriteStream(file, { mode: 0o600 }),
  )
  return { bytes, md5: md5.digest('hex'), sha256: sha.digest('base64'), contentType: res.ContentType, cacheControl: res.CacheControl }
}

async function copyOne(o, n) {
  const file = `${tmpDir}/${n}`
  try {
    const got = await download(o, file)
    if (o.size != null && got.bytes !== Number(o.size)) {
      throw new Error(`size ${got.bytes} != metadata ${o.size}`)
    }
    if (o.etag && /^[0-9a-f]{32}$/.test(o.etag) && got.md5 !== o.etag) {
      throw new Error('MD5 does not match Supabase\'s eTag')
    }
    await target.send(new PutObjectCommand({
      Bucket: env.TARGET_S3_BUCKET,
      Key: o.key,
      Body: createReadStream(file),
      ContentLength: got.bytes,
      ContentType: o.mimetype ?? got.contentType ?? 'application/octet-stream',
      CacheControl: o.cache_control ?? got.cacheControl,
      ChecksumSHA256: got.sha256,
    }))
    appendPrivate(copiedFile, JSON.stringify({ key: o.key, size: got.bytes, sha256: got.sha256, at: new Date().toISOString() }) + '\n')
    return got.bytes
  } finally {
    if (existsSync(file)) unlinkSync(file)
  }
}

async function run() {
  console.log(`copy-storage${dryRun ? ' (dry run: nothing is copied)' : ''}`)
  console.log(`  key layout ${keyTemplate} with tenant ${tenant}; ${concurrency} at a time\n`)

  let objects = await t.step('read storage.objects', readManifest)
  const totalBytes = objects.reduce((s, o) => s + Number(o.size ?? 0), 0)
  const byBucket = {}
  for (const o of objects) {
    byBucket[o.bucket] ??= { objects: 0, bytes: 0 }
    byBucket[o.bucket].objects++
    byBucket[o.bucket].bytes += Number(o.size ?? 0)
  }
  console.log(`  ${objects.length} objects, ${fmtBytes(totalBytes)}`)
  for (const [b, s] of Object.entries(byBucket)) console.log(`    ${b}: ${s.objects} objects, ${fmtBytes(s.bytes)}`)
  writePrivate(manifestFile, objects.map(o => JSON.stringify(o)).join('\n') + '\n')

  const missingSize = objects.filter(o => o.size == null).length
  if (missingSize) console.log(`  ! ${missingSize} rows have no metadata.size: copied, size not checked against it`)

  const keys = new Set()
  for (const o of objects) {
    if (keys.has(o.key)) fail('Two rows map to the same target key: the key template drops something that tells them apart.')
    keys.add(o.key)
  }

  if (sample) {
    // Spread the sample over every bucket, smallest objects first, so a
    // rehearsal touches each bucket without copying gigabytes.
    const perBucket = Math.max(1, Math.ceil(sample / Object.keys(byBucket).length))
    objects = Object.keys(byBucket).flatMap(b => objects
      .filter(o => o.bucket === b)
      .sort((x, y) => Number(x.size ?? 0) - Number(y.size ?? 0))
      .slice(0, perBucket)).slice(0, sample)
    console.log(`  --sample: copying ${objects.length} of them`)
  }

  const copied = readCopied()
  const todo = objects.filter(o => {
    const c = copied.get(o.key)
    return !c || (o.size != null && c.size !== Number(o.size))
  })
  const todoBytes = todo.reduce((s, o) => s + Number(o.size ?? 0), 0)
  console.log(`  ${objects.length - todo.length} already copied by an earlier run; ${todo.length} to copy (${fmtBytes(todoBytes)})`)

  if (dryRun) {
    await t.step('check target bucket', () => target.send(new HeadBucketCommand({ Bucket: env.TARGET_S3_BUCKET })))
    t.finish({ dry_run: true, objects: objects.length, to_copy: todo.length, to_copy_bytes: todoBytes })
    return
  }

  mkdirSync(tmpDir, { recursive: true, mode: 0o700 })
  const failures = []
  let doneBytes = 0
  let doneCount = 0
  let lastReport = Date.now()
  const started = Date.now()

  await t.step(`copy ${todo.length} objects`, async () => {
    let next = 0
    async function worker() {
      while (next < todo.length) {
        const i = next++
        const o = todo[i]
        try {
          // Not `doneBytes += await …`: that reads doneBytes before the await
          // and drops what other workers added meanwhile.
          const copiedBytes = await copyOne(o, i)
          doneBytes += copiedBytes
          doneCount++
        } catch (e) {
          // The bucket and a position, never the name.
          failures.push({ bucket: o.bucket, index: i, error: String(e.message ?? e).slice(0, 200) })
        }
        if (Date.now() - lastReport > 10_000) {
          lastReport = Date.now()
          const rate = doneBytes / ((Date.now() - started) / 1000)
          const left = rate > 0 ? ((todoBytes - doneBytes) / rate) * 1000 : 0
          console.log(`    ${doneCount}/${todo.length} objects, ${fmtBytes(doneBytes)} (${fmtBytes(rate)}/s, ~${fmtMs(Math.round(left))} left)`)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, todo.length || 1) }, worker))
  })

  const seconds = (Date.now() - started) / 1000
  console.log(`  copied ${doneCount} objects, ${fmtBytes(doneBytes)} in ${fmtMs(Math.round(seconds * 1000))}` +
    (seconds > 0 ? ` (${fmtBytes(doneBytes / seconds)}/s)` : ''))
  t.finish({ objects: objects.length, copied: doneCount, copied_bytes: doneBytes, failures: failures.length })

  if (failures.length) {
    writePrivate(`${dir}/storage-failures.json`, JSON.stringify(failures, null, 2))
    const byB = failures.reduce((m, f) => ({ ...m, [f.bucket]: (m[f.bucket] ?? 0) + 1 }), {})
    fail(`${failures.length} objects failed (${JSON.stringify(byB)}); details in storage-failures.json. ` +
      'Run again: what was copied is skipped.')
  }
}

run().catch(e => fail(e.message ?? String(e)))
