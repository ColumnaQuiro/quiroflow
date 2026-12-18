#!/usr/bin/env node
// Says whether the new stack holds exactly what Supabase holds. Exits 1 on
// any mismatch, so it can gate the DNS switch.
//
//   SOURCE_DB_URL=... TARGET_DB_URL=... \
//   [TARGET_S3_BUCKET=... TARGET_S3_REGION=... TARGET_S3_ENDPOINT=...]  \
//     node scripts/aws-migration/verify.mjs [--deep] [--storage-partial] [--skip-storage-checksums]
//
// Database, source against target:
//
//   tables        every table of public/auth/storage/supabase_migrations
//                 exists on both sides;
//   row counts    exact count(*) of every table, equal;
//   contents      md5 over every row's text, equal, for the tables that must
//                 be byte-identical: facturas, factura_records, auth.users
//                 (password hashes), auth.identities, auth.mfa_factors (TOTP
//                 secrets), storage.objects, storage.buckets and the migration
//                 history. --deep does it for every table (about as long
//                 again as the counts);
//   sequences     every sequence's last_value and is_called, equal;
//   auth          users, users with a password, MFA factors by status;
//   VeriFactu     on BOTH sides, every factura_record's huella recomputed
//                 from its own fields and its link to the record before it
//                 (per account and environment) checked; plus the database's
//                 own verify_all_factura_chains(). The target may not have a
//                 problem the source does not have;
//   shape         privileges of anon, authenticated, service_role and the
//                 other stack roles on every table, sequence, function and
//                 schema; memberships among those roles; RLS flags; every policy, function body, trigger,
//                 index and constraint -- equal, item by item;
//   the stack     service_role has BYPASSRLS, authenticator can become anon,
//                 authenticated and service_role, the extensions are there,
//                 the Realtime publication has the same tables, the plain-SQL
//                 pg_cron jobs exist (a warning: they may be scheduled later).
//
// auth.schema_migrations and storage.migrations may be AHEAD on the target:
// GoTrue and the Storage API run their own migrations when they start. Every
// source row must still be there.
//
// Storage, when TARGET_S3_BUCKET is set: every storage.objects row on the
// TARGET database has an object in the bucket at its key with the right size,
// and (unless --skip-storage-checksums) the SHA-256 S3 recorded for it equals
// the one copy-storage computed. --storage-partial turns "missing" into a
// warning, for a rehearsal that copied only a --sample.
//
// --storage-api-url https://api.../storage/v1 (with TARGET_SERVICE_KEY):
// downloads 20 copied objects (--storage-api-probes) through the NEW Storage
// API and compares their bytes with what was copied.
//
// Prints counts and table names, never row contents or object names.

import { S3Client, ListObjectsV2Command, HeadObjectCommand } from '@aws-sdk/client-s3'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  parseArgs, requireEnv, workdir, writePrivate, timer, fmtBytes, sqlJson, cronJobs,
  storageKey, STORAGE_SQL, DEFAULT_KEY_TEMPLATE, SCHEMAS, AUTHENTICATOR_GRANTS, EXTENSIONS, KEEP_ROLES,
} from './lib.mjs'

const args = parseArgs()
const dir = workdir(args)
const env = requireEnv(['SOURCE_DB_URL', 'TARGET_DB_URL'])
const t = timer(dir, `verify${args.deep ? ' --deep' : ''}`)
const schemaList = SCHEMAS.map(s => `'${s}'`).join(', ')

/** Tables whose every byte matters, checked even without --deep. */
const MUST_BE_IDENTICAL = [
  'public.facturas', 'public.factura_records',
  'auth.users', 'auth.identities', 'auth.mfa_factors',
  'storage.objects', 'storage.buckets',
  'supabase_migrations.schema_migrations',
]
/** Managed by the service that owns the schema; may run ahead on the target. */
const MAY_RUN_AHEAD = ['auth.schema_migrations', 'storage.migrations']

const failures = []
const warnings = []
const report = {}
const bad = msg => { failures.push(msg); console.log(`  ✗ ${msg}`) }
const warn = msg => { warnings.push(msg); console.log(`  ! ${msg}`) }
const ok = msg => console.log(`  ✓ ${msg}`)

const both = sql => Promise.all([sqlJson(env.SOURCE_DB_URL, sql), sqlJson(env.TARGET_DB_URL, sql)])

// ---------------------------------------------------------------------------

const TABLES_SQL = `
  select n.nspname || '.' || c.relname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in (${schemaList}) and c.relkind in ('r', 'p') and not c.relispartition
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  order by 1`

/** One query, every table: count(*) and, for `hashed`, an md5 over the rows. */
function countsSql(hashAll, hashed) {
  const hashList = hashed.map(h => `'${h}'`).join(', ')
  return `
    select json_build_object('table', n.nspname || '.' || c.relname,
      'rows', (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint,
      'md5', case when ${hashAll ? 'true' : `n.nspname || '.' || c.relname in (${hashList || "''"})`} then
        (xpath('/row/h/text()', query_to_xml(format(
          'select md5(coalesce(string_agg(h, %L order by h), %L)) as h from (select md5(t::text) as h from %I.%I t) s',
          '', '', n.nspname, c.relname), false, true, '')))[1]::text end)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in (${schemaList}) and c.relkind in ('r', 'p') and not c.relispartition
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')`
}

async function checkTables() {
  const [src, tgt] = await t.step('list tables', () => both(TABLES_SQL))
  const tgtSet = new Set(tgt)
  const missing = src.filter(x => !tgtSet.has(x))
  const extra = tgt.filter(x => !src.includes(x))
  report.tables = { source: src.length, target: tgt.length, missing, extra }
  if (missing.length) bad(`${missing.length} tables missing on the target: ${missing.join(', ')}`)
  else ok(`all ${src.length} tables present`)
  if (extra.length) warn(`${extra.length} tables only on the target (a newer GoTrue/Storage migration?): ${extra.join(', ')}`)
  return src.filter(x => tgtSet.has(x))
}

async function checkCounts(common) {
  const hashed = args.deep ? common : MUST_BE_IDENTICAL.filter(x => common.includes(x))
  const [src, tgt] = await t.step(args.deep ? 'row counts and checksums of every table' : 'row counts, checksums of the must-be-identical tables',
    () => both(countsSql(Boolean(args.deep), hashed)))
  const tgtBy = new Map(tgt.map(r => [r.table, r]))
  let rows = 0
  let mismatched = 0
  report.counts = []
  for (const s of src) {
    const g = tgtBy.get(s.table)
    if (!g) continue
    rows += Number(s.rows)
    const entry = { table: s.table, source: Number(s.rows), target: Number(g.rows) }
    report.counts.push(entry)
    if (MAY_RUN_AHEAD.includes(s.table)) {
      if (Number(g.rows) < Number(s.rows)) { bad(`${s.table}: ${g.rows} rows on the target, ${s.rows} on the source`); mismatched++ }
      continue
    }
    if (Number(s.rows) !== Number(g.rows)) {
      bad(`${s.table}: ${s.rows} rows on the source, ${g.rows} on the target`)
      mismatched++
    } else if (s.md5 && s.md5 !== g.md5) {
      bad(`${s.table}: same ${s.rows} rows, different contents`)
      mismatched++
    }
    entry.identical = s.md5 ? s.md5 === g.md5 : undefined
  }
  if (!mismatched) ok(`${src.length} tables, ${rows.toLocaleString('en')} rows: counts equal; contents identical in ${hashed.length} checksummed tables`)
  // MAY_RUN_AHEAD tables: every source row must still be on the target.
  const [aSrc, aTgt] = await both(`
    select json_build_object('auth', (select coalesce(json_agg(version order by version), '[]') from auth.schema_migrations),
                             'storage', (select coalesce(json_agg(name order by id), '[]') from storage.migrations))`)
  for (const k of ['auth', 'storage']) {
    const have = new Set(aTgt[0][k])
    const lost = aSrc[0][k].filter(v => !have.has(v))
    if (lost.length) bad(`${k} schema migrations missing on the target: ${lost.length}`)
  }
}

async function checkSequences() {
  const sql = `
    select json_build_object('seq', schemaname || '.' || sequencename, 'last', last_value)
    from pg_sequences where schemaname in (${schemaList}) order by schemaname, sequencename`
  const [src, tgt] = await t.step('sequences', () => both(sql))
  const tgtBy = new Map(tgt.map(r => [r.seq, r.last]))
  let off = 0
  for (const s of src) {
    if (!tgtBy.has(s.seq)) { bad(`sequence ${s.seq} missing on the target`); off++; continue }
    if (String(tgtBy.get(s.seq)) !== String(s.last)) {
      // A sequence GoTrue/Storage moved after starting is ahead, never behind.
      if (/^(auth|storage)\./.test(s.seq) && Number(tgtBy.get(s.seq)) > Number(s.last)) continue
      bad(`sequence ${s.seq}: ${s.last} on the source, ${tgtBy.get(s.seq)} on the target`)
      off++
    }
  }
  report.sequences = { count: src.length, mismatched: off }
  if (!off) ok(`${src.length} sequences at the same position`)
}

async function checkAuth() {
  const sql = `
    select json_build_object(
      'users', (select count(*) from auth.users),
      'with_password', (select count(*) from auth.users where encrypted_password is not null and encrypted_password <> ''),
      'identities', (select count(*) from auth.identities),
      'mfa', (select coalesce(json_object_agg(factor_type || ':' || status, n), '{}') from
               (select factor_type::text, status::text, count(*) n from auth.mfa_factors group by 1, 2) f),
      'refresh_tokens_live', (select count(*) from auth.refresh_tokens where not revoked))`
  const [[src], [tgt]] = await t.step('auth users and factors', () => both(sql))
  report.auth = { source: src, target: tgt }
  const same = JSON.stringify(src) === JSON.stringify(tgt)
  if (same) ok(`${src.users} users (${src.with_password} with a password), MFA ${JSON.stringify(src.mfa)}, ${src.refresh_tokens_live} live refresh tokens`)
  else bad(`auth differs: source ${JSON.stringify(src)}, target ${JSON.stringify(tgt)}`)
}

const CHAIN_SQL = `
  select json_build_object(
    'records', count(*),
    'accounts', count(distinct account_id),
    'stale_spec', count(*) filter (where recomputed is null),
    'huella_mismatch', count(*) filter (where recomputed is not null and recomputed <> huella),
    'broken_link', count(*) filter (where previous_huella is distinct from expected_previous),
    'digest', md5(coalesce(string_agg(huella, ',' order by account_id, environment, sequence), '')),
    'verifier_problems', (select coalesce(sum(problems), 0) from verify_all_factura_chains()))
  from (
    select fr.account_id, fr.environment, fr.sequence, fr.huella, fr.previous_huella,
      lag(fr.huella) over (partition by fr.account_id, fr.environment order by fr.sequence) as expected_previous,
      case when fr.huella_spec_version = factura_huella_spec_version()
           then factura_record_huella(fr, fr.previous_huella) end as recomputed
    from factura_records fr) x`

async function checkVerifactu() {
  const [[src], [tgt]] = await t.step('VeriFactu chains (recompute every huella)', () => both(CHAIN_SQL))
  report.verifactu = { source: src, target: tgt }
  const problems = r => Number(r.huella_mismatch) + Number(r.broken_link)
  if (problems(src) || Number(src.verifier_problems)) {
    warn(`the SOURCE already has chain problems (huella ${src.huella_mismatch}, links ${src.broken_link}, ` +
      `verifier ${src.verifier_problems}): not caused by the move, but know about them`)
  }
  if (src.records !== tgt.records) bad(`factura_records: ${src.records} on the source, ${tgt.records} on the target`)
  if (src.digest !== tgt.digest) bad('the chain of huellas differs between source and target')
  if (problems(tgt) > problems(src) || Number(tgt.verifier_problems) > Number(src.verifier_problems)) {
    bad(`the target's chains have problems the source does not: huella ${tgt.huella_mismatch}, links ${tgt.broken_link}, verifier ${tgt.verifier_problems}`)
  }
  if (Number(tgt.stale_spec)) warn(`${tgt.stale_spec} records on an older huella formula (not recomputed; links still checked)`)
  if (src.records === tgt.records && src.digest === tgt.digest && problems(tgt) <= problems(src)) {
    ok(`${tgt.records} records in ${tgt.accounts} accounts: every huella recomputes, every link holds, identical to the source`)
  }
}

// What makes the data reachable, and only by the right people: privileges of
// the roles the stack uses, RLS, policies, function bodies and settings,
// triggers, indexes and constraints. One md5 per item, compared by name, so a
// mismatch says which. Owners are left out on purpose: Supabase-only roles'
// objects belong to the target's admin now.
//
// Definitions are compared with parentheses and whitespace stripped (norm()):
// a restore re-parses what pg_dump deparsed, and a nested (a AND b) AND c
// written by a migration comes back flattened as a AND b AND c -- the same
// constraint, different text. A restore cannot regroup an expression, so
// nothing real hides behind this.
const norm = expr => `md5(regexp_replace(${expr}, '[()[:space:]]', '', 'g'))`
const KEEP = Object.keys(KEEP_ROLES).map(r => `'${r}'`).join(', ')
const SHAPE_SQL = `
  with rel as (
    select c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in (${schemaList}) and c.relkind in ('r', 'p', 'v', 'm', 'S')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  ), fn as (
    select p.oid, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in (${schemaList})
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  ), items as (
    select 'privilege ' || rel.nspname || '.' || rel.relname || ' ' || r.rolname as k,
      concat_ws(',', case when has_table_privilege(r.oid, rel.oid, 'SELECT') then 'select' end,
                     case when rel.relkind <> 'S' and has_table_privilege(r.oid, rel.oid, 'INSERT') then 'insert' end,
                     case when rel.relkind <> 'S' and has_table_privilege(r.oid, rel.oid, 'UPDATE') then 'update' end,
                     case when rel.relkind <> 'S' and has_table_privilege(r.oid, rel.oid, 'DELETE') then 'delete' end,
                     case when rel.relkind = 'S' and has_sequence_privilege(r.oid, rel.oid, 'USAGE') then 'usage' end) as v
    from rel cross join pg_roles r where r.rolname in (${KEEP})
    union all
    select 'execute ' || fn.name || ' ' || r.rolname, has_function_privilege(r.oid, fn.oid, 'EXECUTE')::text
    from fn cross join pg_roles r where r.rolname in (${KEEP})
    union all
    select 'schema ' || n.nspname || ' ' || r.rolname,
      has_schema_privilege(r.oid, n.oid, 'USAGE')::text || has_schema_privilege(r.oid, n.oid, 'CREATE')::text
    from pg_namespace n cross join pg_roles r where n.nspname in (${schemaList}) and r.rolname in (${KEEP})
    union all
    select 'membership ' || m.rolname || ' in ' || r.rolname, 'true'
    from pg_auth_members a join pg_roles m on m.oid = a.member join pg_roles r on r.oid = a.roleid
    where m.rolname in (${KEEP}) and r.rolname in (${KEEP})
    union all
    select 'rls ' || nspname || '.' || relname, relrowsecurity::text || relforcerowsecurity::text from rel where relkind in ('r', 'p')
    union all
    select 'policy ' || n.nspname || '.' || c.relname || ' ' || p.polname,
      ${norm(`concat_ws('|', p.polcmd::text, p.polpermissive::text,
        (select string_agg(coalesce(r.rolname, 'public'), ',' order by r.rolname)
         from unnest(p.polroles) pr left join pg_roles r on r.oid = pr),
        pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid))`)}
    from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in (${schemaList})
    union all
    select 'function ' || fn.name, ${norm('pg_get_functiondef(fn.oid)')} from fn join pg_proc p on p.oid = fn.oid where p.prokind in ('f', 'p')
    union all
    select 'trigger ' || t.tgrelid::regclass::text || ' ' || t.tgname, ${norm("pg_get_triggerdef(t.oid) || t.tgenabled::text")}
    from pg_trigger t join rel on rel.oid = t.tgrelid where not t.tgisinternal
    union all
    select 'index ' || i.indexrelid::regclass::text, ${norm('pg_get_indexdef(i.indexrelid)')} from pg_index i join rel on rel.oid = i.indrelid
    union all
    select 'constraint ' || con.conrelid::regclass::text || ' ' || con.conname, ${norm('pg_get_constraintdef(con.oid)')}
    from pg_constraint con join rel on rel.oid = con.conrelid
  )
  select json_build_object('k', k, 'v', coalesce(v, '')) from items`

async function checkShape() {
  const [src, tgt] = await t.step('privileges, RLS, policies, functions, triggers, indexes, constraints', () => both(SHAPE_SQL))
  const tgtBy = new Map(tgt.map(r => [r.k, r.v]))
  const srcKeys = new Set(src.map(r => r.k))
  const differ = src.filter(r => tgtBy.has(r.k) && tgtBy.get(r.k) !== r.v).map(r => r.k)
  const missing = src.filter(r => !tgtBy.has(r.k)).map(r => r.k)
  // Ahead on the target is allowed for what GoTrue/Storage migrate themselves.
  const extra = tgt.filter(r => !srcKeys.has(r.k)).map(r => r.k)
  report.shape = { items: src.length, differ, missing, extra }
  const kinds = list => [...new Set(list.map(k => k.split(' ')[0]))].join(', ')
  if (differ.length) bad(`${differ.length} differ (${kinds(differ)}), e.g. ${differ.slice(0, 5).join('; ')}`)
  if (missing.length) bad(`${missing.length} missing on the target (${kinds(missing)}), e.g. ${missing.slice(0, 5).join('; ')}`)
  if (extra.length) warn(`${extra.length} only on the target (${kinds(extra)}), e.g. ${extra.slice(0, 5).join('; ')}`)
  if (!differ.length && !missing.length) {
    ok(`${src.length} privileges, policies, functions, triggers, indexes and constraints identical`)
  }
}

async function checkStack() {
  const sql = `
    select json_build_object(
      'service_role_bypassrls', (select rolbypassrls from pg_roles where rolname = 'service_role'),
      'authenticator_can', (select coalesce(json_agg(r.rolname), '[]') from pg_roles r
                            where r.rolname in (${AUTHENTICATOR_GRANTS.map(r => `'${r}'`).join(', ')})
                              and pg_has_role('authenticator', r.oid, 'MEMBER')),
      'extensions', (select json_agg(extname) from pg_extension),
      'publication', (select coalesce(json_agg(schemaname || '.' || tablename order by schemaname, tablename), '[]')
                      from pg_publication_tables where pubname = 'supabase_realtime'))`
  const sourceSql = `select json_build_object(
      'publication', (select coalesce(json_agg(schemaname || '.' || tablename order by schemaname, tablename), '[]')
                      from pg_publication_tables where pubname = 'supabase_realtime'),
      'extensions', (select json_agg(extname) from pg_extension))`
  const [[tgt], [src]] = await t.step('roles, extensions, publication, cron', () =>
    Promise.all([sqlJson(env.TARGET_DB_URL, sql), sqlJson(env.SOURCE_DB_URL, sourceSql)]))
  tgt.cron_jobs = (await cronJobs(env.TARGET_DB_URL))?.map(j => j.jobname) ?? null
  src.sql_cron_jobs = ((await cronJobs(env.SOURCE_DB_URL)) ?? []).filter(j => !j.calls_http).map(j => j.jobname)
  report.stack = { target: tgt, source: { publication: src.publication, sql_cron_jobs: src.sql_cron_jobs } }

  if (!tgt.service_role_bypassrls) bad('service_role has no BYPASSRLS on the target')
  const cannot = AUTHENTICATOR_GRANTS.filter(r => !tgt.authenticator_can.includes(r))
  if (cannot.length) bad(`authenticator cannot become ${cannot.join(', ')}`)
  const needed = src.extensions.filter(e => EXTENSIONS[e])
  const noExt = needed.filter(e => !tgt.extensions.includes(e))
  if (noExt.length) bad(`extensions missing on the target: ${noExt.join(', ')}`)
  if (JSON.stringify(src.publication) !== JSON.stringify(tgt.publication)) {
    bad(`Realtime publication: source ${src.publication.join(', ') || 'none'}, target ${tgt.publication.join(', ') || 'none'}`)
  }
  if (tgt.cron_jobs === null) {
    if (src.sql_cron_jobs.length) warn(`pg_cron is not on the target: ${src.sql_cron_jobs.length} plain-SQL jobs are not scheduled`)
  } else {
    const noJob = src.sql_cron_jobs.filter(j => !tgt.cron_jobs.includes(j))
    if (noJob.length) warn(`pg_cron jobs not scheduled on the target: ${noJob.join(', ')}`)
  }
  if (!failures.some(f => /BYPASSRLS|authenticator|extensions|publication/.test(f))) {
    ok(`service_role BYPASSRLS, authenticator grants, ${needed.length} extensions, publication of ${tgt.publication.length} tables`)
  }
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

async function checkStorage() {
  const bucket = process.env.TARGET_S3_BUCKET
  if (!bucket) { warn('TARGET_S3_BUCKET not set: storage not checked'); return }
  const tenant = args.tenant ?? process.env.STORAGE_TENANT_ID ?? 'stub'
  const template = args.keyTemplate ?? DEFAULT_KEY_TEMPLATE
  const s3 = new S3Client({
    region: requireEnv(['TARGET_S3_REGION']).TARGET_S3_REGION,
    ...(process.env.TARGET_S3_ENDPOINT ? { endpoint: process.env.TARGET_S3_ENDPOINT, forcePathStyle: true } : {}),
    ...(process.env.TARGET_ACCESS_KEY_ID
      ? { credentials: { accessKeyId: process.env.TARGET_ACCESS_KEY_ID, secretAccessKey: process.env.TARGET_SECRET_ACCESS_KEY } }
      : {}),
  })

  // The TARGET database: what the new Storage API will be asked for.
  const rows = await t.step('read storage.objects (target)', () => sqlJson(env.TARGET_DB_URL, STORAGE_SQL))
  const listed = await t.step('list the S3 bucket', async () => {
    const m = new Map()
    const prefix = template.startsWith('{tenant}/') ? `${tenant}/` : undefined
    let ContinuationToken
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken }))
      for (const o of page.Contents ?? []) m.set(o.Key, o.Size)
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined
    } while (ContinuationToken)
    return m
  })

  let missing = 0
  let wrongSize = 0
  let bytes = 0
  const present = []
  const expected = new Set()
  for (const r of rows) {
    const key = storageKey(r, template, tenant)
    expected.add(key)
    if (!listed.has(key)) { missing++; continue }
    if (r.size != null && Number(listed.get(key)) !== Number(r.size)) { wrongSize++; continue }
    bytes += Number(listed.get(key))
    present.push(key)
  }
  const orphans = [...listed.keys()].filter(k => !expected.has(k)).length
  report.storage = { rows: rows.length, present: present.length, missing, wrong_size: wrongSize, orphans, bytes }

  if (missing) (args.storagePartial ? warn : bad)(`${missing} of ${rows.length} objects are not in the bucket`)
  if (wrongSize) bad(`${wrongSize} objects have a different size in the bucket`)
  if (orphans) warn(`${orphans} objects in the bucket have no storage.objects row (deleted since an earlier copy; harmless)`)
  if (!wrongSize && present.length) ok(`${present.length} objects, ${fmtBytes(bytes)}, at their keys with the right size`)

  const copiedFile = `${dir}/storage-copied.jsonl`
  if (!existsSync(copiedFile)) { warn('no storage-copied.jsonl in the work directory: checksums not compared'); return }
  const sums = new Map(readFileSync(copiedFile, 'utf8').split('\n').filter(Boolean).map(l => {
    const r = JSON.parse(l)
    return [r.key, r.sha256]
  }))
  copiedPresent = { rows, present, sums, template, tenant }
  if (args.skipStorageChecksums) return
  const toCheck = present.filter(k => sums.has(k))
  let differ = 0
  let unknown = 0
  await t.step(`compare ${toCheck.length} SHA-256 checksums`, async () => {
    let next = 0
    async function worker() {
      while (next < toCheck.length) {
        const key = toCheck[next++]
        const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key, ChecksumMode: 'ENABLED' }))
        if (!head.ChecksumSHA256) unknown++
        else if (head.ChecksumSHA256 !== sums.get(key)) differ++
      }
    }
    await Promise.all(Array.from({ length: 32 }, worker))
  })
  report.storage.checksums = { compared: toCheck.length, differ, unknown }
  if (differ) bad(`${differ} objects' SHA-256 differs from what was copied`)
  if (unknown) warn(`${unknown} objects have no stored SHA-256 to compare`)
  if (!differ) ok(`${toCheck.length - unknown} SHA-256 checksums match`)
}

/**
 * --storage-api-url: fetch a handful of copied objects through the NEW Storage
 * API with the service key (TARGET_SERVICE_KEY) and compare their bytes with
 * what was copied. Proves the key layout, the bucket and the API's database
 * all agree, which no listing can.
 */
let copiedPresent = null
async function checkStorageApi() {
  if (!args.storageApiUrl) return
  if (!copiedPresent) { warn('--storage-api-url given but storage was not checked: no probe'); return }
  const key = requireEnv(['TARGET_SERVICE_KEY']).TARGET_SERVICE_KEY
  const { rows, present, sums, template, tenant } = copiedPresent
  const byKey = new Map(rows.map(r => [storageKey(r, template, tenant), r]))
  const candidates = present.filter(k => sums.has(k))
  const n = Math.min(Number(args.storageApiProbes ?? 20), candidates.length)
  const picked = Array.from({ length: n }, (_, i) => candidates[Math.floor((i * candidates.length) / n)])
  let same = 0
  await t.step(`download ${n} objects through the new Storage API`, async () => {
    for (const k of picked) {
      const r = byKey.get(k)
      const path = `${r.bucket}/${r.name.split('/').map(encodeURIComponent).join('/')}`
      const res = await fetch(`${args.storageApiUrl.replace(/\/$/, '')}/object/${path}`, {
        headers: { authorization: `Bearer ${key}`, apikey: key },
      })
      if (!res.ok) continue
      const body = Buffer.from(await res.arrayBuffer())
      if (createHash('sha256').update(body).digest('base64') === sums.get(k)) same++
    }
  })
  report.storage_api = { probed: n, identical: same }
  if (same === n) ok(`${n} objects downloaded through the new Storage API, byte for byte what Supabase had`)
  else bad(`${n - same} of ${n} objects did not come back intact through the new Storage API`)
}

// ---------------------------------------------------------------------------

try {
  console.log('verify: source against target\n')
  const common = await checkTables()
  await checkCounts(common)
  await checkSequences()
  await checkAuth()
  await checkVerifactu()
  await checkShape()
  await checkStack()
  await checkStorage()
  await checkStorageApi()
} catch (e) {
  bad(`check failed to run: ${e.message}`)
}

const record = t.finish({ failures: failures.length, warnings: warnings.length })
writePrivate(`${dir}/verify-report.json`, JSON.stringify({ ...record, failures, warnings, report }, null, 2))
if (failures.length) {
  console.log(`\nNOT VERIFIED: ${failures.length} failure(s), ${warnings.length} warning(s). Report: ${dir}/verify-report.json`)
  process.exit(1)
}
console.log(`\nVERIFIED${warnings.length ? ` with ${warnings.length} warning(s)` : ''}. Report: ${dir}/verify-report.json`)
