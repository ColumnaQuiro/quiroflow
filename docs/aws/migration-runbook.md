# Moving production from Supabase + Netlify to AWS: the night's runbook

On one night, with the clinics closed, production moves from Supabase project
`oyaprkfurtuujdfafptw` (eu-west-1) and Netlify to AWS eu-west-1, project
`quiroflow-prod`. The new stack is RDS PostgreSQL (db.t4g.small) plus one EC2
host that runs the app, GoTrue, PostgREST, Storage (on S3) and Realtime.
Supabase stays **read-only** for the whole move, so rollback means pointing DNS
back.

The tools are in `scripts/aws-migration/`:

| script | does | on the night |
|---|---|---|
| `dump-db.mjs` | `pg_dump` of `public`, `auth`, `storage`, `supabase_migrations`; restore into RDS with the stack's roles created first and Supabase-only roles folded into the admin; Realtime publication; the plain-SQL pg_cron jobs | `--phase all` |
| `copy-storage.mjs` | every `storage.objects` row's bytes to S3 at the key the self-hosted Storage API reads; resumable, parallel, SHA-256 checked | days before, then the delta |
| `verify.mjs` | row counts, content checksums, sequences, auth + MFA, every VeriFactu huella recomputed, roles/privileges/policies/functions, extensions, publication, cron, every object in S3 by size and SHA-256 | the gate before DNS |

Every script takes `--dry-run`, and each logs its timings to
`<workdir>/timings.jsonl`. The work directory (`MIGRATION_WORKDIR`, default
`~/quiroflow-aws-migration`) is `0700`. It holds the dump, which contains
password hashes and TOTP secrets, and the cron commands, which contain the
cron secret. **Run everything from the EC2 host, not a laptop:** the dump
stays inside AWS and the copy inside eu-west-1. The scripts never print a
connection string, an object name or a row.

## What has to survive, and what proves it

| | how it is carried | how `verify` proves it |
|---|---|---|
| all of `public` | pg_dump/pg_restore, one transaction | exact `count(*)` of every table; `--deep` checksums every row |
| `auth.users` with password hashes, `auth.identities`, `auth.mfa_factors` | same dump; GoTrue reads them as they are | md5 over every row, equal; users / with password / MFA by type and status |
| storage objects, buckets, paths, metadata | `storage.*` rows in the dump; bytes by `copy-storage` | `storage.objects` checksum; every key in S3 with the right size and SHA-256; optional download through the new Storage API |
| VeriFactu chains (`facturas`, `factura_records`) | the dump, with triggers created after the data (pg_dump puts them post-data), so nothing is recomputed or renumbered | md5 of both tables equal; every huella recomputed with `factura_record_huella` on both sides; links per (account, environment); `verify_all_factura_chains()` |
| `supabase_migrations.schema_migrations` | the dump | checksum equal |
| sequences | the dump | `last_value`/`is_called` equal (auth/storage may be ahead: GoTrue writes on start) |
| pg_cron | the plain-SQL jobs are rescheduled on RDS; the `net.http_*` jobs become EventBridge schedules (infra/cdk) | job names compared, as a warning |
| Realtime | publication `supabase_realtime` recreated with the same tables | same table list |
| roles and grants | `anon`, `authenticated`, `service_role` (BYPASSRLS), `authenticator`, `supabase_auth_admin`, `supabase_storage_admin` created first; memberships between them copied | privileges of those roles on every table, sequence, function and schema; RLS flags; every policy, function body, trigger, index and constraint, item by item |

## Local rehearsal: what was measured

The rehearsal ran on the development Mac on 17 Dec 2026:

- **Source:** an isolated Supabase stack, started with `supabase start` on its
  own ports and project_id.
- **Target:** a Postgres 17 container set up like RDS. The restoring user
  `postgres` is NOSUPERUSER CREATEROLE CREATEDB and a member of
  `rds_superuser`, with pg_cron and pg_stat_statements preloaded.
- **Storage:** a local MinIO bucket, and a storage-api v1.69.11 container on
  the target database writing to that bucket.

Other sessions shared the machine, with a load average between 27 and 220,
so **these timings are pessimistic**.

The source held:

- 249 tables with 258,475 rows. The migrated schemas are 179 MB; the whole
  database is 200 MB.
- 12 users, 3 of them with TOTP factors.
- 8,080 VeriFactu records in 4 accounts, 80 of them anulaciones.
- 400 objects, 159 MB in total, in five buckets.

| step | local | notes |
|---|---|---|
| `dump-db --dry-run` | 1.9 s | |
| `pg_dump` (-Fc, compress 6) | 5.5 – 20.7 s | 22.3 MB file |
| `pg_restore`, one transaction | 15.1 – 34.5 s | |
| roles, grants, publication, cron, ANALYZE | 7 – 20 s | |
| `dump-db --phase all` in total | 62 – 80 s | restore-only: 40 – 64 s |
| `copy-storage --dry-run` | 1.8 s | |
| `copy-storage` 400 objects | 3.4 s for 200 small (4.6 MB); 12.6 s for 153 MB | 12.2 MB/s at concurrency 16; a re-run copies nothing (2.7 s) |
| `verify` (database + storage + 20 API downloads) | 27 – 31 s | VeriFactu recompute of 8,080 records ≈ 6 s |

The tools were checked against these results:

- **End to end.** Seed, then dump, restore, copy and verify: the result was
  `VERIFIED`. Four files fetched through both the old and the new Storage API
  came back identical in bytes, content-type and cache-control.
- **Negative test.** The test damaged the target five ways:
  - corrupted one huella;
  - deleted one appointment;
  - changed one password hash;
  - revoked `select` on `patients` from `authenticated`;
  - deleted one object from the bucket.

  `verify` exited 1 and named every one of them in 7 failures, because the
  corrupted huella fails three checks. `--phase restore --clean` followed by
  a re-run of `copy-storage` brought the target back to `VERIFIED`.
- **Re-runs.** `--clean` restores over a target that was already used. One
  restore ran against a target that already had a role with a Supabase name
  (the Realtime user `supabase_admin`): that role kept what it owned.

### Extrapolated to production (1.1 GB database, ~21 GB / ~48k objects)

The production database is about 6× the rehearsal's. Supabase and the EC2
host are both in eu-west-1, so the network is not the limit. RDS
t4g.small's 2 vCPUs are.

| step | estimate | budget |
|---|---|---|
| `pg_dump` from Supabase | 1 – 2 min (~140 MB file) | 5 min |
| `pg_restore` into RDS (index builds dominate) | 2 – 4 min | 10 min |
| rest of `dump-db` (grants, publication, cron, ANALYZE) | ~1 min | 3 min |
| `copy-storage`, **all** 21 GB | 10 – 30 min (EC2 to S3 in-region; ~48k requests) | done **days before**, not on the night |
| `copy-storage`, the night's delta | < 1 min (objects uploaded since the last run) | 5 min |
| `verify` (counts, checksums, chains, 48k HEADs) | 3 – 6 min | 10 min |

**The database work on the night takes about 15 minutes; budget 35.** With
the switches and checks below, plan a 2-hour window.

## Dress rehearsal on AWS, 18 Dec 2026: what was measured

The first run against the real Supabase project, from the EC2 host into the
real RDS and bucket, without the read-only switch and without DNS.

| step | measured | estimate above |
|---|---|---|
| `pg_dump` from Supabase (1.2 GB database) | 25 – 26 s, 161 MB file | 1 – 2 min |
| `pg_restore` into RDS t4g.small, one transaction | 59 – 73 s | 2 – 4 min |
| `dump-db --phase all` in total | 1 min 32 s | |
| `copy-storage`, all 48,431 objects / 20.8 GB | 8 min 39 s (41 MB/s at concurrency 32) | 10 – 30 min |
| `verify` with all 48,431 SHA-256 checksums | 79 s | 3 – 6 min |
| nightly `pg_dump` of RDS to S3 | ~10 s, 169 MB | |

`verify` passed everything that has to be identical: 261 tables, 9013
privileges/policies/functions/triggers/indexes/constraints, 1063 VeriFactu
records in 14 accounts recomputed, 144 users with 2 TOTP factors, every object
by size and SHA-256, and 20 files downloaded through the new Storage API via
CloudFront byte for byte. Its only failures were the rows Supabase took after
the dump (messages, leads, refresh tokens, sign-in times), which the read-only
switch removes on the night.

What it found, all fixed in the repository since:

- **The deploy role refused every GitHub run.** This repository signs OIDC
  tokens with GitHub's immutable subject (`repo:Owner@id/repo@id:…`); the role
  now trusts both forms.
- **The first deploy ran `:latest`, which does not exist.** deploy.sh exported
  infra.env, and Compose prefers the shell's environment to every
  `--env-file`; it now exports release.env's pin as well. deploy.sh is written
  by user data, so a host that predates a change to it needs the same edit by
  hand (or a replacement).
- **GoTrue would not start**: per-role settings (`search_path=auth` and the API
  roles' timeouts) are not in a dump. dump-db now carries them.
- **PostgREST would not load its schema cache**: it exposed `graphql_public`,
  which does not exist without pg_graphql. It exposes `public` only.
- **Realtime could not open TLS**: an empty CA path, then a CA file its non-root
  user could not read. It now verifies RDS with AWS's public bundle.
- **Every API call from a browser failed** ("Failed to fetch") while curl saw
  200: Caddy set `Access-Control-Allow-Origin` before proxying and the
  service added its own, and a browser refuses `*, *`. Caddy now sets it
  deferred (`header >…`), replacing the service's.
- **Realtime delivered no database changes.** It creates its `realtime`
  schema on first start, and on RDS, with no superuser, each step was refused
  in turn; it still started and answered broadcast channels, so a ping and a
  channel test passed while the Inbox would have stopped updating.
  `infra/docker/rds-realtime.sql` gives it what it needs; a change made in
  the database then reached a subscriber through CloudFront.
- **The mobile app, after the two-factor code, showed "not linked to a team
  record"** until it was reopened. That is the app (useIdentity does not reload
  after the code), not AWS: the database answers correctly at aal2.
- **Nothing reached the vault account.** CDK grants nothing to a replication
  role it is handed, so every object went to `FAILED`. The role has its
  permissions now; objects that failed before need an S3 Batch Replication job
  (filter: replication status `FAILED`).

Two things to do at every rehearsal, not only this one:

- **Stop the worker and the cron consumer** right after the stack starts:
  `docker stop quiroflow-worker-1 quiroflow-cron-1`, and
  `update cron.job set active = false` on RDS. The copy has the real outbox and
  the real API keys, so anything they send is sent for real, twice. A reboot
  or a deploy starts them again.
- **Sessions signed with Supabase's new JWT signing keys do not carry over.**
  The project moved to asymmetric signing keys, so a browser or phone signed
  in before the switch holds an access token the new stack (legacy HS256
  secret) does not accept, until it refreshes (an hour at most; refresh
  tokens are rows in `auth.refresh_tokens`, which are copied). Go/no-go 10
  must check exactly that: a device signed in on Supabase, then pointed at
  AWS, keeps working after its refresh.

## Before the night

### Dress rehearsal (a week before)

Do the whole night below once, against the real Supabase project, **without
the read-only switch and without DNS**. Use the real RDS and the real
bucket, and time every step. This run is also the storage pre-copy. Then go
down the go/no-go list until every line passes. A failure here costs nothing,
because production keeps running on Supabase.

Environment on the EC2 host. The values come from Secrets Manager and the
Supabase dashboard; never paste them into a ticket or a PR:

```bash
export MIGRATION_WORKDIR=/opt/quiroflow/migration          # 0700, on the host
export SOURCE_DB_URL='postgresql://postgres.<ref>:<password>@<pooler-host>:5432/postgres?sslmode=require'
export TARGET_DB_URL='postgresql://postgres:<rds-master>@<rds-endpoint>:5432/postgres?sslmode=require'
export SUPABASE_S3_ENDPOINT=https://<ref>.storage.supabase.co/storage/v1/s3
export SUPABASE_S3_REGION=eu-west-1
export SUPABASE_S3_ACCESS_KEY_ID=...  SUPABASE_S3_SECRET_ACCESS_KEY=...   # Storage → S3 access keys
export TARGET_S3_BUCKET=<STORAGE_BUCKET from /quiroflow/prod/infra>  TARGET_S3_REGION=eu-west-1
# no TARGET_* keys: the instance role is used
```

- Connect to the session pooler on **port 5432** (session mode), or to the
  direct host. pg_dump needs a session; the transaction pooler (6543) breaks
  it.
- The target database is **`postgres`**, because pg_cron on RDS runs with
  `cron.database_name=postgres`.
- RDS has `rds.force_ssl=1`, hence `sslmode=require`.
- `pg_dump`/`psql` must be version 17 or later. Without them on the host,
  `PG_DOCKER_IMAGE=public.ecr.aws/supabase/postgres:17.6.1.159` runs them from
  that image.

Storage pre-copy (it resumes where it stopped, so it can be interrupted and
run again):

```bash
node scripts/aws-migration/copy-storage.mjs --dry-run      # count, bytes, per bucket; checks the target bucket
node scripts/aws-migration/copy-storage.mjs --concurrency 32
```

Run it again the day before. Each run copies only what earlier runs did not:
an upsert creates a new version, and so a new key.

### Go / no-go (every line must be yes)

1. **`service_role` can have BYPASSRLS on RDS.** As the master, run
   `create role bypass_test nologin bypassrls; drop role bypass_test;`. If RDS
   refuses it, the restore stops at "roles and extensions" and points to
   [service_role and BYPASSRLS](#service_role-and-bypassrls).
2. **Nothing needs pg_net any more.** The http outbox that replaces it is
   merged, migrated on Supabase, and working there. No pg_cron job on
   Supabase calls `net.http_*` except those that become EventBridge
   schedules.
3. **Extensions:** `dump-db --phase all --dry-run` lists only extensions RDS
   allows (`rds.allowed_extensions` in infra/cdk) and fails on anything else.
   `pg_net` and `supabase_vault` stay behind (the vault holds 0 secrets).
4. **Parameter group:** `rds.logical_replication=1` (for Realtime), pg_cron
   in `shared_preload_libraries`, `cron.database_name=postgres`. The dry run
   shows pg_cron as available and preloaded.
5. **The stack roles have passwords.** `authenticator`,
   `supabase_auth_admin`, `supabase_storage_admin` and the Realtime user must
   be LOGIN roles with the passwords from `quiroflow/prod/app-env`. The
   restore creates the first three as NOLOGIN when they are missing and never
   touches a password, so infra sets the passwords, before or after the
   restore.

   Then `infra/docker/rds-realtime.sql`, as the master user, after the
   restore and before Realtime starts (see the rehearsal notes above).

   Prefer a Realtime user **not** named `supabase_admin` (e.g.
   `realtime_admin`). The 31 objects `supabase_admin` owns on Supabase then
   fold into `postgres`, instead of belonging to a role whose password sits on
   the host. If the Realtime user is `supabase_admin`, the restore still
   works, and says so.
6. **GoTrue uses the project's JWT secret** (Supabase dashboard → API → JWT
   secret). If the project signs with asymmetric keys, GoTrue also needs the
   same `GOTRUE_JWT_KEYS`. Without them every session, in every browser and
   on every phone, is invalid after the switch. The mobile app's publishable
   key (`SUPABASE_PUBLISHABLE_KEY`) must still be accepted.
7. **MFA secrets:** `dump-db` prints the shape of `auth.mfa_factors.secret`.
   If it says `encrypted_json`, the new GoTrue needs the same
   `GOTRUE_SECURITY_DB_ENCRYPTION_*` keys, or the person who uses two-factor
   cannot pass it.
8. **Storage API:** `STORAGE_BACKEND=s3` and `TENANT_ID=stub`, which must
   match copy-storage's `--tenant`. Its version must not be older than the
   hosted one: it starts from the restored `storage.migrations`.
9. **The dress rehearsal's `verify` was `VERIFIED`**, including
   `--storage-api-url https://api.quiroflow.com/storage/v1`, reached through
   CloudFront by its origin name or a hosts entry.
10. **Sign-in works on the new stack before DNS:**
    - an owner signs in with a password;
    - the account with two-factor signs in with its TOTP code;
    - a patient, a factura PDF and a document open;
    - a WhatsApp sent from the Inbox arrives through Realtime;
    - the mobile app signs in, through a hosts entry or a TestFlight build
      pointed at the new origin.
11. **EventBridge schedules exist and are DISABLED** (infra/cdk), and the
    worker container is running.
12. **DNS TTLs are down to 60 s** on `app`, `api` and `*`, at least a day
    before (Netlify DNS → quiroflow.com zone). Write down what each record
    points to today: that is the rollback.
13. **The mobile minimum version is ready.** The first store build from
    commit `842b61f1` (MARKETING_VERSION 1.43 when it merged; confirm the
    number in App Store Connect and Play Console) is on sale, and has been
    long enough that most phones run it. Older copies talk to
    `oyaprkfurtuujdfafptw.supabase.co` directly, so the DNS change does not
    move them.
14. **Auth emails go out from the new stack.** A password reset requested
    through `api.quiroflow.com` arrives from notifications@quiroflow.com and
    looks like the dashboard's template (compose.yaml, `auth-templates/`,
    `AUTH_SMTP_PASS` in app-env; set up 18 Dec 2026). Supabase sent them
    before; without this, sign-up confirmations, invites and password resets
    are silently never delivered after the switch.
15. **Netlify credits** cover one more production deploy, in case the
    rollback needs one. An empty allowance shows up as `JSONHTTPError:
    Forbidden`.
16. **No secret in `quiroflow/prod/app-env` is masked.** Netlify's CLI and
    API return every variable marked secret as sixteen asterisks and its last
    four characters, never the value, so anything built from
    `netlify env:list` has them wrong. On the host,
    `grep -c '\*\*\*\*' /opt/quiroflow/compose/app.env` must print 0, and so
    must `env | grep -c '\*\*\*\*'` inside the app, worker and cron
    containers. The real values come
    from each provider, or from Netlify's own runtime: a one-off function
    returning `process.env` encrypted to a key only you hold, from a draft
    deploy for variables set on every context and a production deploy
    (restored straight after) for those set on production only. On 19 Dec
    2026 eighteen went live masked -- Stripe, Anthropic, the Meta app secret,
    FCM, VeriFactu's key -- and Meta's webhooks answered 401 until they were
    replaced.

## The night

Times are from the start (T). Two people: one runs the steps, the other
checks.

### T+0: announce and freeze (5 min)

1. Clinics got an email the day before; post nothing in the app.
2. On Supabase, save which pg_cron jobs are active (that list is the
   rollback), then **turn them all off**:

   ```sql
   create table if not exists public._migration_cron_was_active as
     select jobid, jobname from cron.job where active;
   select cron.alter_job(jobid, active := false) from public._migration_cron_was_active;
   ```

   Not `update cron.job`: on Supabase `postgres` may not write that table
   ("permission denied"), and the MCP connector cannot either.
   `cron.alter_job` is the API pg_cron gives it.

   That table is dumped and lands on RDS too; drop it there afterwards.
3. Check that nothing is mid-flight: the http outbox has nothing pending,
   and no import is running:

   ```sql
   select count(*) from import_jobs where status in ('queued', 'running');
   ```

### T+5: read-only on Supabase (5 min)

```sql
alter database postgres set default_transaction_read_only = on;
-- end every open session of the API roles so they reconnect read-only
select pg_terminate_backend(pid) from pg_stat_activity
 where datname = 'postgres' and pid <> pg_backend_pid()
   and usename in ('authenticator','supabase_auth_admin','supabase_storage_admin',
                   'anon','authenticated','service_role');
```

- **Check:** saving through the app fails (try a note), and reading still
  works. Check `show default_transaction_read_only` on a **fresh, direct**
  connection: the pooler hands out backends opened before the `ALTER`, which
  still say `off`.
  `select count(*) from pg_stat_activity where backend_xid is not null and pid <> pg_backend_pid();`
  returns 0.
- Signing in on Supabase fails from here on, because GoTrue writes a refresh
  token. That is expected while clinics are closed.
- At the dress rehearsal, confirm that the `postgres` role may run this
  `ALTER DATABASE`. If it may not, set `default_transaction_read_only` on
  each role instead: `alter role authenticator set …`, and the same for the
  auth and storage roles.

### T+10: database (budget 20 min)

```bash
node scripts/aws-migration/dump-db.mjs --phase all --dry-run
node scripts/aws-migration/dump-db.mjs --phase all --clean     # --clean: RDS holds the rehearsal's copy
```

`--clean` drops the target's `public`, `auth`, `storage`,
`supabase_migrations` and the publication before it restores, and touches
nothing else. Without `--clean`, the script refuses a target that is not
empty.

`dump-db` copies the source's database and role settings, except
`default_transaction_read_only`: T+5 has just set it on Supabase, and a copy
that took it along (19 Dec 2026, before the fix) left RDS read-only, so the
Realtime publication step failed with psql exit 3. If a run ever reports
that, check `show default_transaction_read_only` on RDS and
`alter database postgres reset default_transaction_read_only`, then rerun
the publication and `infra/docker/rds-realtime.sql`.

### T+30: storage delta (budget 5 min)

```bash
node scripts/aws-migration/copy-storage.mjs
```

It reads `storage.objects` from the read-only Supabase and copies whatever
earlier runs did not.

### T+35: verify (budget 10 min)

```bash
node scripts/aws-migration/verify.mjs \
  --storage-api-url https://api.quiroflow.com/storage/v1    # TARGET_SERVICE_KEY = the new service_role key
```

Go on only with `VERIFIED` and exit 0; anything else, stop. Each failure line
names its table, check or bucket, and the full report is in
`<workdir>/verify-report.json`.

These warnings are allowed:

- objects in S3 with no row: the old version of an upserted file, or a file
  deleted after the pre-copy;
- cron jobs not scheduled yet;
- tables that exist only on the target.

### T+45: start the new stack on the restored database (10 min)

1. Restart GoTrue, Storage, Realtime and PostgREST so they read the restored
   schemas: `docker restart quiroflow-auth-1 quiroflow-rest-1
   quiroflow-storage-1 quiroflow-realtime-1`. `deploy.sh` does **not** do
   this: it recreates only the containers whose configuration changed, so
   after a restore they keep the schema cache of the old database. GoTrue and
   Storage run their own migrations at this point, which is why
   `auth.schema_migrations` and `storage.migrations` may end up ahead.
2. Set the new app's environment in `quiroflow/prod/app-env`, then deploy:
   - `NUXT_MOBILE_MIN_VERSION=<the version from go/no-go 13>`;
   - every other `NUXT_*` the Netlify site has (compare the two lists);
   - `NUXT_PUBLIC_SUPABASE_URL=https://api.quiroflow.com`.
3. Smoke test through the origin, with a hosts entry, using the sign-in
   checks from go/no-go 10.

### T+55: DNS (5 min, then up to the TTL)

In Netlify DNS, zone quiroflow.com:

Netlify DNS has no edit: each change is delete, then add. Deleting a
`NETLIFY` record asks you to type its hostname. Set TTL 300 on what you add.

- `app.quiroflow.com`: replace the `NETLIFY` record with an **ALIAS** to the
  CloudFront distribution. Not a CNAME, because a TXT record lives at the
  same name.
- `api.quiroflow.com`: CNAME to the same distribution.
- `*.app.quiroflow.com`: CNAME to the same distribution. Clinic booking
  pages are `<slug>.app.quiroflow.com`; a `*.quiroflow.com` record would not
  match them (a wildcard covers one label), and the CloudFront certificate
  must name `*.app.quiroflow.com` too (infra/cdk README, step 5).
- **Delete every clinic's own `NETLIFY` record** (`<slug>.app.quiroflow.com`,
  one per clinic, added when it was given a subdomain). An exact record
  beats the wildcard, so each one left keeps that clinic on Netlify.
- `developers.quiroflow.com`: the app serves it too. Delete its `NETLIFY`
  record and add a CNAME to the distribution.
- Leave every other record in the zone as it is: `admin`, `learn`, the root
  and `www` are other Netlify sites, and mail, DKIM and verification records
  stay.

Check from outside:

- `dig +short app.quiroflow.com`, `api`, `developers` and a clinic's
  `<slug>.app.quiroflow.com` return CloudFront, against the zone's own
  name server and a public resolver;
- `curl -sI https://app.quiroflow.com/login` returns 200 from CloudFront,
  and a clinic subdomain redirects to its `/book/<slug>`.

### T+60: turn on the crons and watch (30 min)

1. Enable the EventBridge schedules. On RDS, `select jobname, active from
   cron.job` must list the plain-SQL jobs as active.
   Leave `supabase-usage-15min` out of it: it scraped a metrics endpoint
   only Supabase has, and is gone from infra/cdk since.
2. Sign in on the web, and on a phone with the store build. The phone stays
   signed in: its storage key is pinned to
   `sb-oyaprkfurtuujdfafptw-auth-token`, and the JWT secret has not changed.
   A phone on a build older than the first one that talks to
   `api.quiroflow.com` (1.44 in both stores) still talks to the read-only
   Supabase: it shows the data as of the freeze, cannot save, and on
   19 Dec 2026 an iPhone on 1.43 hung for two minutes. Those copies have no
   update gate, so the only fix is asking that clinic to update.
3. Watch Sentry and the worker's DLQ alarm. `verifactu-1min` should drain
   anything queued. The AEAT's four-minute window counts from when a record
   was generated, so check that no record is late.
4. Leave Supabase **read-only, not deleted**. It is the rollback for as long
   as anyone may want one.

## Rollback

Rollback works until clinics write on AWS, i.e. until the morning. After
that, whatever they wrote exists only on AWS.

1. Point DNS back to what go/no-go 12 wrote down: `app` back to the
   `NETLIFY` record, `api` and `*.app` as they were. The per-clinic and
   `developers` records come back with the site's domain aliases (Netlify
   site → Domain management): add each one again there, or add `NETLIFY`
   records pointing at the site in the zone.
2. On Supabase:

   ```sql
   alter database postgres reset default_transaction_read_only;
   update cron.job set active = true where jobid in (select jobid from public._migration_cron_was_active);
   ```

3. On AWS, disable the EventBridge schedules and stop the worker, so nothing
   is sent twice.
4. Netlify keeps serving the last release, so no deploy is needed unless one
   was made during the night.
5. If AWS already took writes, copy them back by hand before reopening.
   Running `verify` with source and target swapped lists the tables that
   differ.

## service_role and BYPASSRLS

From PostgreSQL 16, only a role that has BYPASSRLS can create another role
with BYPASSRLS. The RDS master is not a superuser. Whether it has the
attribute, or can grant it through `rds_superuser`, is the first go/no-go
test. `service_role` needs it: server routes and crons read past row-level
security with the service key.

If RDS refuses:

- **Preferred: get the attribute set once.** Have
  `alter role service_role bypassrls` run through RDS support, or through
  whatever path AWS documents for this engine version, then re-run the
  restore. It uses the existing role.
- **Otherwise: policies instead of the attribute.** Add a permissive
  `using (true) with check (true)` policy for `service_role` on every table
  with RLS. That is a migration in the repo (`supabase migration new
  service_role_policies`), applied on Supabase first so that source and
  target stay identical; `verify` compares policies and would flag one that
  exists only on the target. It is a large change to review, so decide at
  the dress rehearsal, not on the night.

## Reference: the scripts

All three read `MIGRATION_WORKDIR`, take `--dry-run`, and print only counts
and sizes. Each file's header documents its options in full.

```
dump-db.mjs      SOURCE_DB_URL TARGET_DB_URL  [--phase dump|restore|all] [--dry-run] [--clean]
copy-storage.mjs SOURCE_DB_URL SUPABASE_S3_* TARGET_S3_BUCKET TARGET_S3_REGION
                 [TARGET_S3_ENDPOINT TARGET_ACCESS_KEY_ID TARGET_SECRET_ACCESS_KEY]
                 [--concurrency 16] [--sample N] [--tenant stub] [--key-template '{tenant}/{bucket}/{name}/{version}']
verify.mjs       SOURCE_DB_URL TARGET_DB_URL [TARGET_S3_*]  [--deep] [--storage-partial] [--skip-storage-checksums]
                 [--storage-api-url URL --storage-api-probes 20 (TARGET_SERVICE_KEY)]
```

`rehearsal/seed-source.mjs` adds factura chains (with anulaciones), TOTP
factors and storage objects to a **local** source for a rehearsal. It refuses
any URL that is not local.
