// Shared plumbing for the Supabase -> AWS migration scripts
// (dump-db.mjs, copy-storage.mjs, verify.mjs). See
// docs/aws/migration-runbook.md for the order they run in.
//
// Nothing here prints a connection string, a key or an object name: the
// repository is public, and so are the logs of anything that runs it in CI.

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, appendFileSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, dirname } from 'node:path'

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

/** `--flag`, `--key value` and `--key=value`; anything else is positional. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { out._.push(a); continue }
    const eq = a.indexOf('=')
    if (eq > 0) { out[camel(a.slice(2, eq))] = a.slice(eq + 1); continue }
    const key = camel(a.slice(2))
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++ } else out[key] = true
  }
  return out
}

function camel(s) {
  return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
}

export function requireEnv(names) {
  const missing = names.filter(n => !process.env[n])
  if (missing.length) fail(`Missing environment: ${missing.join(', ')}`)
  return Object.fromEntries(names.map(n => [n, process.env[n]]))
}

export function fail(message, code = 1) {
  console.error(`\n✗ ${message}`)
  process.exit(code)
}

// ---------------------------------------------------------------------------
// Work directory. Dumps and manifests hold patient data: outside the repo,
// owner-only.
// ---------------------------------------------------------------------------

export function workdir(args) {
  const dir = resolve(args.workdir ?? process.env.MIGRATION_WORKDIR ?? `${homedir()}/quiroflow-aws-migration`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  return dir
}

export function writePrivate(path, content) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, content, { mode: 0o600 })
}

export function appendPrivate(path, line) {
  appendFileSync(path, line, { mode: 0o600 })
}

// ---------------------------------------------------------------------------
// Timing: every step says how long it took, and each run appends its numbers
// to <workdir>/timings.jsonl, so a rehearsal leaves them behind.
// ---------------------------------------------------------------------------

export function timer(dir, script) {
  const started = Date.now()
  const steps = []
  return {
    async step(name, fn) {
      const t0 = Date.now()
      console.log(`→ ${name}`)
      try {
        const result = await fn()
        const ms = Date.now() - t0
        steps.push({ name, ms })
        console.log(`  ✓ ${name} (${fmtMs(ms)})`)
        return result
      } catch (e) {
        console.log(`  ✗ ${name} FAILED after ${fmtMs(Date.now() - t0)}`)
        throw e
      }
    },
    finish(extra = {}) {
      const total = Date.now() - started
      const record = { script, at: new Date().toISOString(), total_ms: total, steps, ...extra }
      appendPrivate(`${dir}/timings.jsonl`, JSON.stringify(record) + '\n')
      console.log(`\n${script}: ${fmtMs(total)} in total`)
      return record
    },
  }
}

export function fmtMs(ms) {
  if (ms < 1000) return `${ms} ms`
  const s = ms / 1000
  if (s < 90) return `${s.toFixed(1)} s`
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
}

export function fmtBytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`
}

// ---------------------------------------------------------------------------
// PostgreSQL client tools
//
// pg_dump / pg_restore / psql from PATH (the machine the night runs on has
// the PostgreSQL 17 client installed). Where they are missing, as on a laptop
// with only Docker, they run in a throwaway container of PG_DOCKER_IMAGE
// (default postgres:17): the work directory is mounted at the same path, and
// localhost in a URL becomes host.docker.internal.
// ---------------------------------------------------------------------------

let dockerMode = null

function useDocker() {
  if (dockerMode !== null) return dockerMode
  if (process.env.PG_DOCKER_IMAGE) return (dockerMode = true)
  const probe = spawnSync('pg_dump', ['--version'], { stdio: 'ignore' })
  dockerMode = probe.status !== 0
  return dockerMode
}

export function pgToolsDescription() {
  return useDocker() ? `docker image ${process.env.PG_DOCKER_IMAGE ?? 'postgres:17'}` : 'PATH'
}

function dockerUrl(url) {
  return url.replace(/@(localhost|127\.0\.0\.1)([:/])/, '@host.docker.internal$2')
}

/**
 * Runs a client tool against `url`. The URL travels in the environment and
 * reaches the tool as -d "$PG_CONN", so it never appears in a process list.
 */
export function pgSpawn(tool, args, { url, mounts = [], stdin = 'ignore', stdout = 'pipe' } = {}) {
  const env = { ...process.env, PGOPTIONS: `${process.env.PGOPTIONS ?? ''} -c timezone=UTC -c statement_timeout=0`.trim() }
  if (url) env.PG_CONN = useDocker() ? dockerUrl(url) : url
  const db = url ? ['-d', '$PG_CONN'] : []
  if (!useDocker()) {
    const real = [...db, ...args].map(a => (a === '$PG_CONN' ? env.PG_CONN : a))
    return spawn(tool, real, { env, stdio: [stdin, stdout, 'pipe'] })
  }
  const image = process.env.PG_DOCKER_IMAGE ?? 'postgres:17'
  const vol = [...new Set(mounts)].flatMap(m => ['-v', `${m}:${m}`])
  const interactive = stdin === 'ignore' ? [] : ['-i']
  const script = `exec ${tool} ${[...db, ...args].map(a => (a === '$PG_CONN' ? '"$PG_CONN"' : shellQuote(a))).join(' ')}`
  return spawn('docker', ['run', '--rm', ...interactive, '--add-host=host.docker.internal:host-gateway',
    '-e', 'PG_CONN', '-e', 'PGOPTIONS', ...vol, image, 'sh', '-c', script], { env, stdio: [stdin, stdout, 'pipe'] })
}

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`
}

/** Waits for a spawned tool; rejects with its (redacted) stderr on failure. */
export function waitFor(child, label) {
  return new Promise((resolvePromise, reject) => {
    let out = ''
    let err = ''
    child.stdout?.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('error', reject)
    child.on('close', code => {
      if (code === 0) resolvePromise({ out, err })
      else reject(new Error(`${label} exited ${code}:\n${redact(err).slice(-4000)}`))
    })
  })
}

/** Removes anything that looks like a password from a tool's message. */
export function redact(s) {
  return String(s).replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/g, '$1***@')
}

/**
 * Rows of a query as JSON. The query must return ONE column, usually a
 * json_build_object(...) per row; the result is the array of those values.
 */
export async function sqlJson(url, sql) {
  const child = pgSpawn('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c',
    `select coalesce(json_agg(q.j), '[]'::json) from (${sql}) q(j)`], { url })
  const { out } = await waitFor(child, 'psql')
  return JSON.parse(out.trim().split('\n').filter(Boolean).pop())
}

/** The first column of the first row, or null. */
export async function sqlValue(url, sql) {
  const rows = await sqlJson(url, sql)
  return rows.length ? rows[0] : null
}

/** Runs SQL for its effect, in one transaction. */
export async function sqlExec(url, sql) {
  const child = pgSpawn('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-1', '-f', '-'], { url, stdin: 'pipe' })
  child.stdin.end(sql)
  return waitFor(child, 'psql')
}

/**
 * pg_cron's jobs, or null where pg_cron is not installed. Asked separately:
 * a query that names cron.job fails to parse without it, even in a branch
 * that would never run.
 */
export async function cronJobs(url) {
  if (!(await sqlValue(url, `select to_regclass('cron.job') is not null`))) return null
  return sqlJson(url, `
    select json_build_object('jobname', jobname, 'schedule', schedule, 'command', command,
                             'database', database, 'active', active, 'calls_http', command ~* 'net\\.http_')
    from cron.job order by jobname`)
}

export const quoteIdent = s => `"${String(s).replace(/"/g, '""')}"`
export const quoteLiteral = s => `'${String(s).replace(/'/g, "''")}'`

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

export function sha256File(path) {
  return new Promise((res, rej) => {
    const h = createHash('sha256')
    createReadStream(path).on('data', d => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')))
  })
}

// ---------------------------------------------------------------------------
// What moves, and how roles map
// ---------------------------------------------------------------------------

/** Schemas whose objects AND data move to RDS. */
export const SCHEMAS = ['public', 'auth', 'storage', 'supabase_migrations']

/**
 * Roles the new stack connects as or grants to. They are created on RDS when
 * missing, with the attributes they have on Supabase but without LOGIN or a
 * password: the infrastructure gives authenticator, supabase_auth_admin and
 * supabase_storage_admin those. Every other Supabase role that owns or is
 * granted something in SCHEMAS (supabase_admin, dashboard_user, ...) exists
 * on the target only for the length of the restore; then what it owns goes to
 * the target's admin and what it was granted goes with it.
 */
export const KEEP_ROLES = {
  anon: 'nologin',
  authenticated: 'nologin',
  service_role: 'nologin bypassrls',
  authenticator: 'nologin noinherit',
  supabase_auth_admin: 'nologin noinherit createrole',
  supabase_storage_admin: 'nologin noinherit createrole',
}

/** Roles PostgREST's authenticator switches to. */
export const AUTHENTICATOR_GRANTS = ['anon', 'authenticated', 'service_role']

/**
 * Extensions the schema needs that RDS for PostgreSQL 17 offers, and the
 * schema each lives in on Supabase. pg_net, supabase_vault and pg_graphql do
 * not exist on RDS: pg_net's callers are replaced (EventBridge and the queue),
 * the vault holds no secrets and GraphQL is unused. pg_cron is optional: RDS
 * has it (with shared_preload_libraries), and the four jobs that are plain
 * SQL stay in it.
 */
export const EXTENSIONS = {
  'uuid-ossp': 'extensions',
  pgcrypto: 'extensions',
  pg_stat_statements: 'extensions',
  unaccent: 'extensions',
  pg_trgm: 'public',
}
export const NOT_ON_RDS = ['pg_net', 'supabase_vault', 'pg_graphql', 'pgsodium', 'pgjwt']

// ---------------------------------------------------------------------------
// Storage objects
// ---------------------------------------------------------------------------

/**
 * Where the self-hosted Storage API (STORAGE_BACKEND=s3) keeps an object in
 * its one S3 bucket: <tenant>/<bucket_id>/<name>/<version>, without the
 * version segment for an object that has none.
 */
export const DEFAULT_KEY_TEMPLATE = '{tenant}/{bucket}/{name}/{version}'

export function storageKey(o, template = DEFAULT_KEY_TEMPLATE, tenant = 'stub') {
  return template
    .replace('{tenant}', tenant)
    .replace('{bucket}', o.bucket)
    .replace('{name}', o.name)
    .replace('{version}', o.version ?? '')
    .replace(/\/+$/, '')
}

/** One row per storage.objects row, as copy-storage and verify read them. */
export const STORAGE_SQL = `
  select json_build_object(
    'bucket', bucket_id, 'name', name, 'version', version,
    'size', (metadata->>'size')::bigint,
    'mimetype', metadata->>'mimetype',
    'cache_control', metadata->>'cacheControl',
    'etag', trim(both '"' from metadata->>'eTag'))
  from storage.objects
  order by bucket_id, name`
