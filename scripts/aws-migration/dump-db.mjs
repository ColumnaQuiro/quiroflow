#!/usr/bin/env node
// Moves the database from Supabase to RDS: dump, prepare the target, restore.
//
//   SOURCE_DB_URL=postgresql://...supabase...  TARGET_DB_URL=postgresql://...rds...  \
//     node scripts/aws-migration/dump-db.mjs [--phase dump|restore|all] [--dry-run] [--clean]
//
// What moves: every object and row of public, auth, storage and
// supabase_migrations (SCHEMAS in lib.mjs) -- the app's data, auth.users with
// its password hashes, auth.mfa_factors, storage's object metadata, the
// migration history and every sequence's position. Supabase's own schemas
// (extensions' helpers, graphql, realtime, vault, net, cron, _realtime,
// supabase_functions) stay behind: RDS cannot host most of them, and the
// self-hosted Realtime creates its own.
//
// Phases, each safe to repeat:
//
//   dump     pg_dump -Fc of SCHEMAS into <workdir>/db.dump, plus
//            source-facts.json: extensions, roles, the Realtime publication's
//            tables and the pg_cron jobs. Reads only.
//   restore  Refuses a target that already holds any table in SCHEMAS
//            (--clean drops those schemas first, for a rehearsal re-run).
//            Then, on the target:
//              1. the roles the stack uses (anon, authenticated, service_role,
//                 authenticator, supabase_auth_admin, supabase_storage_admin),
//                 with Supabase's attributes; every OTHER Supabase role as a
//                 temporary NOLOGIN placeholder;
//              2. the extensions, in the schemas Supabase keeps them in;
//              3. pg_restore of the dump in ONE transaction -- it lands whole
//                 or not at all. pg_dump puts triggers, foreign keys and
//                 indexes after the data, so no trigger fires on a restored
//                 row: the VeriFactu chain and the audit trail are copied, not
//                 re-derived;
//              4. each placeholder's objects reassigned to the target's admin,
//                 its grants dropped, the role dropped;
//              5. the supabase_realtime publication with the same tables;
//              6. the pg_cron jobs that are plain SQL, if pg_cron is on the
//                 target (the ones calling pg_net move to EventBridge);
//              7. ANALYZE, so the first queries are planned on statistics.
//
// --dry-run connects, checks versions, extensions, roles and emptiness, says
// what it would do, and changes nothing anywhere.
//
// Environment: SOURCE_DB_URL (dump), TARGET_DB_URL (restore). Optional:
// MIGRATION_WORKDIR (or --workdir; default ~/quiroflow-aws-migration),
// PG_DOCKER_IMAGE to run the client tools in Docker.

import { existsSync, statSync, readFileSync, chmodSync } from 'node:fs'
import {
  parseArgs, requireEnv, fail, workdir, writePrivate, timer, fmtBytes,
  pgSpawn, waitFor, sqlJson, sqlExec, cronJobs, quoteIdent, quoteLiteral, sha256File, pgToolsDescription,
  SCHEMAS, KEEP_ROLES, AUTHENTICATOR_GRANTS, EXTENSIONS, NOT_ON_RDS,
} from './lib.mjs'

const args = parseArgs()
const phase = args.phase ?? 'all'
if (!['dump', 'restore', 'all'].includes(phase)) fail(`--phase must be dump, restore or all, not ${phase}`)
const dryRun = Boolean(args.dryRun)
const dir = workdir(args)
const dumpFile = `${dir}/db.dump`
const factsFile = `${dir}/source-facts.json`
const t = timer(dir, `dump-db${phase === 'all' ? '' : ` --phase ${phase}`}${dryRun ? ' --dry-run' : ''}`)

const schemaList = SCHEMAS.map(quoteLiteral).join(', ')
const majorOf = v => Math.floor(Number(v) / 10000)
const PLACEHOLDER_MARK = 'quiroflow aws-migration placeholder: dropped after the restore'

// Per-role settings (ALTER ROLE ... SET) are not in a schema dump, and the
// stack needs them: GoTrue finds its tables through supabase_auth_admin's
// search_path=auth (without it, it tries to create auth's schema_migrations
// in public and stops), Storage through supabase_storage_admin's, and the API
// roles carry their statement timeouts. Copied for these roles only.
const SETTINGS_ROLES = ['anon', 'authenticated', 'service_role', 'authenticator',
  'supabase_auth_admin', 'supabase_storage_admin', 'postgres']
// Not carried: Supabase's own preload libraries (supautils, safeupdate) do
// not exist on RDS; log_* settings are its logging choices, not ours; and
// app.settings.* is Supabase's legacy jwt_exp, which nothing here reads and
// RDS refuses ("permission denied to set parameter").
//
// default_transaction_read_only is how the cutover freezes the SOURCE (the
// runbook's T+5), so at dump time it is always on there. Copied, it made the
// RDS database read-only too: on 19 Dec 2026 the restore itself went through
// (one transaction, opened before the setting applied) and then the very
// next step, the Realtime publication, failed with psql exit 3, as would
// every write the app made after cutover. It is a state of the old database,
// never a setting of the new one.
const SKIPPED_SETTINGS = /^(session_preload_libraries|log_|app\.settings\.|default_transaction_read_only$)/
// List-valued settings go in as written; quoting would make them one element.
const LIST_SETTINGS = new Set(['search_path'])

console.log(`dump-db: phase ${phase}${dryRun ? ' (dry run: nothing is changed)' : ''}`)
console.log(`  work directory ${dir}; client tools from ${pgToolsDescription()}\n`)

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

async function inspectSource(url) {
  const [info] = await sqlJson(url, `
    select json_build_object(
      'server_version_num', current_setting('server_version_num')::int,
      'database', current_database(),
      'database_bytes', pg_database_size(current_database()),
      'schema_bytes', (select coalesce(sum(pg_total_relation_size(c.oid)), 0) from pg_class c
                       join pg_namespace n on n.oid = c.relnamespace
                       where n.nspname in (${schemaList}) and c.relkind in ('r', 'm', 'p')),
      'extensions', (select json_agg(json_build_object('name', extname, 'schema', extnamespace::regnamespace::text) order by extname) from pg_extension),
      'roles', (select json_agg(json_build_object('name', rolname, 'login', rolcanlogin, 'bypassrls', rolbypassrls,
                                                 'inherit', rolinherit, 'createrole', rolcreaterole) order by rolname)
                from pg_roles where rolname !~ '^pg_'),
      'publication', (select coalesce(json_agg(schemaname || '.' || tablename order by schemaname, tablename), '[]'::json)
                      from pg_publication_tables where pubname = 'supabase_realtime'),
      'memberships', (select coalesce(json_agg(json_build_object('member', m.rolname, 'role', r.rolname)), '[]'::json)
                      from pg_auth_members a join pg_roles m on m.oid = a.member join pg_roles r on r.oid = a.roleid
                      where m.rolname !~ '^pg_' and r.rolname !~ '^pg_'),
      -- Who owns objects in each migrated schema, and whether the source lets
      -- them create there: ALTER ... OWNER TO needs CREATE on the schema, and
      -- the restore only reaches the schema grants at its very end.
      'schema_owner_roles', (select coalesce(json_agg(json_build_object('schema', o.nsp, 'role', o.r,
                               'create', has_schema_privilege(o.r, o.nsp, 'CREATE'),
                               'usage', has_schema_privilege(o.r, o.nsp, 'USAGE'))), '[]'::json)
                             from (select distinct n.nspname nsp, x.owner::regrole::text r
                                   from (select relnamespace ns, relowner owner from pg_class
                                         union select pronamespace, proowner from pg_proc
                                         union select typnamespace, typowner from pg_type) x
                                   join pg_namespace n on n.oid = x.ns
                                   where n.nspname in (${schemaList})) o),
      'role_settings', (select coalesce(json_agg(json_build_object('role', r.rolname, 'setting', c) order by r.rolname), '[]'::json)
                        from pg_roles r, unnest(r.rolconfig) c
                        where r.rolname in (${SETTINGS_ROLES.map(quoteLiteral).join(', ')})),
      'database_settings', (select coalesce(json_agg(c), '[]'::json)
                            from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase, unnest(s.setconfig) c
                            where s.setrole = 0 and d.datname = current_database()),
      'auth_schema_version', (select max(version) from auth.schema_migrations),
      'storage_schema_version', (select max(id) from storage.migrations),
      'mfa_secret_shapes', (select json_object_agg(shape, n) from (
                              select case when secret ~ '^[A-Z2-7]+=*$' then 'base32' when secret like '{%' then 'encrypted_json' else 'other' end shape, count(*) n
                              from auth.mfa_factors where secret is not null group by 1) s)
    )`)
  return info
}

function checkExtensions(facts) {
  const known = new Set(['plpgsql', 'pg_cron', ...Object.keys(EXTENSIONS), ...NOT_ON_RDS])
  const unknown = facts.extensions.filter(e => !known.has(e.name))
  if (unknown.length) {
    fail(`The source uses extensions this script has no rule for: ${unknown.map(e => e.name).join(', ')}.\n` +
      '  Add each to EXTENSIONS (RDS has it) or NOT_ON_RDS (it stays behind) in scripts/aws-migration/lib.mjs.')
  }
  const left = facts.extensions.filter(e => NOT_ON_RDS.includes(e.name)).map(e => e.name)
  if (left.length) console.log(`  stays behind (not on RDS): ${left.join(', ')}`)
}

async function dump(url) {
  const facts = await t.step('inspect source', async () => ({ ...(await inspectSource(url)), cron_jobs: (await cronJobs(url)) ?? [] }))
  console.log(`  PostgreSQL ${facts.server_version_num}, database ${fmtBytes(facts.database_bytes)}, ` +
    `of which the migrated schemas ${fmtBytes(facts.schema_bytes)}`)
  console.log(`  extensions: ${facts.extensions.map(e => e.name).join(', ')}`)
  checkExtensions(facts)
  console.log(`  Realtime publication: ${facts.publication.length} tables; pg_cron: ${facts.cron_jobs.length} jobs ` +
    `(${facts.cron_jobs.filter(j => j.calls_http).length} call pg_net and move to EventBridge)`)
  console.log(`  auth schema ${facts.auth_schema_version}, storage schema migration ${facts.storage_schema_version}`)
  if (facts.mfa_secret_shapes) console.log(`  MFA secrets: ${JSON.stringify(facts.mfa_secret_shapes)}`)
  if (facts.mfa_secret_shapes?.encrypted_json) {
    console.log('  ! Some MFA secrets are encrypted by GoTrue: the new GoTrue needs the same\n' +
      '    GOTRUE_SECURITY_DB_ENCRYPTION_* keys, or those people cannot pass two-factor.')
  }

  if (dryRun) {
    console.log(`\n  would dump schemas ${SCHEMAS.join(', ')} to ${dumpFile}`)
    return facts
  }

  // Cron commands carry the cron secret: the facts file is 0600 in a 0700
  // directory, and nothing prints a command.
  writePrivate(factsFile, JSON.stringify(facts, null, 2))

  await t.step('pg_dump', async () => {
    const child = pgSpawn('pg_dump', [
      '--format=custom', '--compress=6', '--no-publications', '--no-subscriptions',
      ...SCHEMAS.flatMap(s => ['--schema', s]),
      '--file', dumpFile,
    ], { url, mounts: [dir] })
    await waitFor(child, 'pg_dump')
  })
  // Password hashes and MFA secrets are in there: owner-only, like the rest
  // of the work directory (pg_dump, especially inside Docker, writes 0644).
  chmodSync(dumpFile, 0o600)
  const sha = await sha256File(dumpFile)
  const size = statSync(dumpFile).size
  writePrivate(`${dir}/db.dump.sha256`, `${sha}  db.dump\n`)
  console.log(`  ${fmtBytes(size)}, sha256 ${sha.slice(0, 16)}…`)
  return facts
}

// ---------------------------------------------------------------------------
// Target
// ---------------------------------------------------------------------------

async function inspectTarget(url) {
  const [info] = await sqlJson(url, `
    select json_build_object(
      'server_version_num', current_setting('server_version_num')::int,
      'database', current_database(),
      'user', current_user,
      'superuser', (select rolsuper from pg_roles where rolname = current_user),
      'bypassrls', (select rolbypassrls from pg_roles where rolname = current_user),
      'owns_database', pg_has_role(current_user, (select datdba from pg_database where datname = current_database()), 'MEMBER'),
      'roles', (select json_agg(json_build_object('name', rolname, 'bypassrls', rolbypassrls, 'login', rolcanlogin)) from pg_roles),
      'available_extensions', (select json_agg(name) from pg_available_extensions),
      'installed_extensions', (select json_agg(extname) from pg_extension),
      -- pg_settings rather than current_setting(): a role without
      -- pg_read_all_settings gets no row instead of an error.
      'preload', (select setting from pg_settings where name = 'shared_preload_libraries'),
      'tables_present', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                         where n.nspname in (${schemaList}) and c.relkind in ('r', 'p')
                           and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
      'schemas_present', (select coalesce(json_agg(nspname), '[]'::json) from pg_namespace where nspname in (${schemaList})),
      'placeholders_left', (select coalesce(json_agg(rolname), '[]'::json) from pg_roles
                            where shobj_description(oid, 'pg_authid') = ${quoteLiteral(PLACEHOLDER_MARK)})
    )`)
  return info
}

function restorePlan(facts, target) {
  const targetRoles = new Set(target.roles.map(r => r.name))
  const sourceRoles = facts.roles.map(r => r.name)
  const create = Object.keys(KEEP_ROLES).filter(r => !targetRoles.has(r))
  // A placeholder an earlier, failed run created is still one: it carries
  // PLACEHOLDER_MARK as its comment.
  const placeholders = sourceRoles.filter(r => !KEEP_ROLES[r] && (!targetRoles.has(r) || target.placeholders_left.includes(r)))
  const createPlaceholders = placeholders.filter(r => !targetRoles.has(r))
  // A Supabase role the target already has on purpose (the Realtime user, if
  // infra named it supabase_admin) keeps what it owned on Supabase, so the
  // restoring user must be able to SET ROLE to it too.
  const adopted = sourceRoles.filter(r => !KEEP_ROLES[r] && !placeholders.includes(r) && r !== target.user)
  const extensions = facts.extensions
    .filter(e => EXTENSIONS[e.name])
    .map(e => ({ name: e.name, schema: EXTENSIONS[e.name] }))
  const cronOnTarget = target.installed_extensions.includes('pg_cron') ||
    (target.available_extensions.includes('pg_cron') && /\bpg_cron\b/.test(target.preload ?? ''))
  const memberships = (facts.memberships ?? []).filter(m => KEEP_ROLES[m.member] && KEEP_ROLES[m.role] &&
    !(m.member === 'authenticator' && AUTHENTICATOR_GRANTS.includes(m.role)))
  return { create, placeholders, createPlaceholders, adopted, extensions, cronOnTarget, memberships, schemaOwnerRoles: facts.schema_owner_roles }
}

async function restore(url, dumpedFacts) {
  // A dry run of --phase all dumps nothing, so it checks the target against
  // the facts it just read rather than a file.
  if (!dumpedFacts && (!existsSync(factsFile) || (!existsSync(dumpFile) && !dryRun))) {
    fail(`No dump in ${dir}: run --phase dump first.`)
  }
  const facts = dumpedFacts ?? JSON.parse(readFileSync(factsFile, 'utf8'))
  if (!dryRun) {
    const expected = readFileSync(`${dir}/db.dump.sha256`, 'utf8').split(' ')[0]
    const actual = await sha256File(dumpFile)
    if (expected !== actual) fail('db.dump does not match db.dump.sha256: dump again.')
  }

  const target = await t.step('inspect target', () => inspectTarget(url))
  console.log(`  PostgreSQL ${target.server_version_num} as ${target.user}` +
    `${target.superuser ? ' (superuser)' : ''}; ${target.tables_present} tables already in ${SCHEMAS.join('/')}`)

  if (majorOf(target.server_version_num) < majorOf(facts.server_version_num)) {
    fail(`Target is PostgreSQL ${majorOf(target.server_version_num)}, source ${majorOf(facts.server_version_num)}: ` +
      'a dump does not restore into an older major version.')
  }
  if (!target.owns_database) {
    fail(`${target.user} does not own database ${target.database}; restore as the RDS master user.`)
  }
  const plan = restorePlan(facts, target)
  const missingExt = plan.extensions.filter(e => !target.available_extensions.includes(e.name)).map(e => e.name)
  if (missingExt.length) fail(`Extensions not available on the target: ${missingExt.join(', ')}`)

  const serviceRole = target.roles.find(r => r.name === 'service_role')
  if (serviceRole && !serviceRole.bypassrls) {
    console.log('  ! service_role exists without BYPASSRLS; the restore will try to add it.')
  }

  console.log(`  roles to create: ${plan.create.join(', ') || 'none'}`)
  console.log(`  temporary placeholders, folded into ${target.user} afterwards: ${plan.placeholders.join(', ') || 'none'}`)
  if (plan.adopted.length) {
    console.log(`  ! already on the target, so they keep what they owned on Supabase: ${plan.adopted.join(', ')}`)
  }
  console.log(`  extensions: ${plan.extensions.map(e => `${e.name} (${e.schema})`).join(', ')}`)
  console.log(`  Realtime publication: ${facts.publication.length} tables`)
  const settings = settingsSql(facts, target)
  console.log(`  role and database settings: ${settings.length}${settings.skipped ? ` (${settings.skipped} not carried)` : ''}`)
  const sqlJobs = facts.cron_jobs.filter(j => !j.calls_http)
  console.log(`  pg_cron: ${plan.cronOnTarget ? `${sqlJobs.length} SQL jobs scheduled` : 'not on the target; SQL jobs NOT scheduled'}`)

  if (target.tables_present > 0 && !args.clean) {
    fail(`The target already has ${target.tables_present} tables in ${SCHEMAS.join(', ')}.\n` +
      '  This restore only fills an empty database. For a rehearsal re-run, pass --clean to drop them first.')
  }
  if (dryRun) {
    console.log(`\n  would ${args.clean && target.tables_present ? 'drop the migrated schemas, then ' : ''}restore ${dumpFile}`)
    return
  }

  if (args.clean && target.schemas_present.length) {
    await t.step('clean target', () => sqlExec(url, `
      drop publication if exists supabase_realtime;
      drop schema if exists auth, storage, supabase_migrations cascade;
      drop schema if exists public cascade;
      create schema public authorization pg_database_owner;
      grant usage on schema public to public;
      comment on schema public is 'standard public schema';
    `))
  }

  await t.step('roles and extensions', () => sqlExec(url, bootstrapSql(plan, target)).catch(e => {
    if (/bypassrls|BYPASSRLS/i.test(e.message)) {
      throw new Error(`${e.message}\n\nservice_role needs BYPASSRLS: the server reads every clinic through it.\n` +
        '  See "service_role and BYPASSRLS" in docs/aws/migration-runbook.md.')
    }
    throw e
  }))

  await t.step('pg_restore (one transaction)', async () => {
    // The schemas themselves were created above (public always exists), so
    // their CREATE SCHEMA entries are left out of the archive's table of
    // contents. Their grants and comments still apply.
    const listing = await waitFor(pgSpawn('pg_restore', ['--list', dumpFile], { mounts: [dir] }), 'pg_restore --list')
    const schemaEntry = new RegExp(`^\\d+; \\d+ \\d+ SCHEMA - (${SCHEMAS.join('|')}) `)
    const toc = listing.out.split('\n').map(l => (schemaEntry.test(l) ? `;${l}` : l)).join('\n')
    writePrivate(`${dir}/db.dump.toc`, toc)
    const child = pgSpawn('pg_restore', ['--exit-on-error', '--single-transaction', '--use-list', `${dir}/db.dump.toc`, dumpFile],
      { url, mounts: [dir] })
    await waitFor(child, 'pg_restore')
  })

  const revokes = revokeSql(plan, target)
  if (revokes) await t.step('schema privileges back to the source\'s', () => sqlExec(url, revokes))

  if (plan.placeholders.length) {
    await t.step('fold Supabase-only roles into the admin', () => sqlExec(url, plan.placeholders.map(r => `
      reassign owned by ${quoteIdent(r)} to current_user;
      drop owned by ${quoteIdent(r)};
      drop role ${quoteIdent(r)};`).join('\n')))
  }

  if (settings.length) await t.step('role and database settings', () => sqlExec(url, settings.join('\n')))

  if (facts.publication.length) {
    await t.step('Realtime publication', () => sqlExec(url, `
      do $$ begin
        if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
          create publication supabase_realtime;
        end if;
      end $$;
      ${facts.publication.map(tbl => `
      do $$ begin
        if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                       and schemaname || '.' || tablename = ${quoteLiteral(tbl)}) then
          alter publication supabase_realtime add table ${tbl.split('.').map(quoteIdent).join('.')};
        end if;
      end $$;`).join('')}
    `))
  }

  if (plan.cronOnTarget && sqlJobs.length) {
    await t.step('pg_cron SQL jobs', () => sqlExec(url, `
      create extension if not exists pg_cron;
      ${sqlJobs.map(j => `select cron.schedule(${quoteLiteral(j.jobname)}, ${quoteLiteral(j.schedule)}, ${quoteLiteral(j.command)});
      ${j.active ? '' : `update cron.job set active = false where jobname = ${quoteLiteral(j.jobname)};`}`).join('\n')}
    `))
  }

  await t.step('ANALYZE', () => sqlExec(url, 'analyze;').catch(() => {
    // Inside -1 ANALYZE of a table we cannot analyse is a warning, not an error;
    // a real failure is still worth knowing but not worth stopping for.
    console.log('  ANALYZE reported an error; run it by hand before opening.')
  }))
}

/** ALTER ROLE / ALTER DATABASE ... SET for the source's settings that apply here. */
function settingsSql(facts, target) {
  const present = new Set(target.roles.map(r => r.name))
  const statements = []
  let skipped = 0
  const assignment = (entry) => {
    const eq = entry.indexOf('=')
    const name = entry.slice(0, eq)
    const value = entry.slice(eq + 1)
    if (SKIPPED_SETTINGS.test(name)) return null
    return `${quoteIdent(name)} = ${LIST_SETTINGS.has(name) ? value : quoteLiteral(value)}`
  }
  for (const { role, setting } of facts.role_settings ?? []) {
    const a = assignment(setting)
    // A role this restore creates is in the plan, not yet on the target.
    if (!a || !(present.has(role) || SETTINGS_ROLES.includes(role))) { skipped++; continue }
    statements.push(`alter role ${quoteIdent(role)} set ${a};`)
  }
  for (const setting of facts.database_settings ?? []) {
    const a = assignment(setting)
    if (!a) { skipped++; continue }
    statements.push(`alter database ${quoteIdent(target.database)} set ${a};`)
  }
  return Object.assign(statements, { skipped })
}

function tempSchemaGrants(plan, target) {
  return plan.schemaOwnerRoles.filter(o => o.role !== target.user)
}

/** After the restore: the schema privileges exactly as on the source. */
function revokeSql(plan, target) {
  return tempSchemaGrants(plan, target)
    .filter(o => !plan.placeholders.includes(o.role))
    .flatMap(o => [
      ...(o.create ? [] : [`revoke create on schema ${quoteIdent(o.schema)} from ${quoteIdent(o.role)};`]),
      ...(o.usage ? [] : [`revoke usage on schema ${quoteIdent(o.schema)} from ${quoteIdent(o.role)};`]),
    ]).join('\n')
}

function bootstrapSql(plan, target) {
  const lines = ['create schema if not exists extensions;', 'grant usage on schema extensions to public;']
  for (const role of plan.create) lines.push(`create role ${quoteIdent(role)} ${KEEP_ROLES[role]};`)
  if (!plan.create.includes('service_role')) {
    lines.push(`do $$ begin
      if not (select rolbypassrls from pg_roles where rolname = 'service_role') then
        alter role service_role bypassrls;
      end if;
    end $$;`)
  }
  for (const role of plan.createPlaceholders) {
    lines.push(`create role ${quoteIdent(role)} nologin;`)
    lines.push(`comment on role ${quoteIdent(role)} is ${quoteLiteral(PLACEHOLDER_MARK)};`)
  }
  // ALTER ... OWNER TO x needs the restoring user to be able to SET ROLE x.
  for (const role of [...Object.keys(KEEP_ROLES), ...plan.placeholders, ...plan.adopted]) {
    if (role === target.user) continue
    lines.push(`grant ${quoteIdent(role)} to current_user;`)
  }
  lines.push(`grant ${AUTHENTICATOR_GRANTS.map(quoteIdent).join(', ')} to authenticator;`)
  // Every other membership between the stack's own roles, as on Supabase:
  // supabase_storage_admin is a member of authenticator, which is how the
  // Storage API takes on the caller's role.
  for (const m of plan.memberships) {
    lines.push(`grant ${quoteIdent(m.role)} to ${quoteIdent(m.member)};`)
  }
  // The migrated schemas, owned by the admin as the placeholders' would end up,
  // and for the length of the restore CREATE and USAGE for every role that
  // owns something in them. revokeSql() takes back what the source did not grant.
  for (const s of SCHEMAS.filter(x => x !== 'public')) lines.push(`create schema if not exists ${quoteIdent(s)};`)
  for (const o of tempSchemaGrants(plan, target)) lines.push(`grant create, usage on schema ${quoteIdent(o.schema)} to ${quoteIdent(o.role)};`)
  // pg_cron where the target has it (RDS: shared_preload_libraries). A
  // --clean that dropped public may have taken it along.
  if (plan.cronOnTarget) lines.push('create extension if not exists pg_cron;')
  for (const e of plan.extensions) {
    lines.push(`create extension if not exists ${quoteIdent(e.name)} with schema ${quoteIdent(e.schema)};`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------

try {
  let facts
  if (phase === 'dump' || phase === 'all') facts = await dump(requireEnv(['SOURCE_DB_URL']).SOURCE_DB_URL)
  if (phase === 'restore' || phase === 'all') await restore(requireEnv(['TARGET_DB_URL']).TARGET_DB_URL, dryRun ? facts : undefined)
  t.finish({ dry_run: dryRun })
} catch (e) {
  fail(e.message)
}
