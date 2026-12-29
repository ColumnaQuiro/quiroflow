# Nightly database backup

A `pg_dump` of the production database, every night, into the backups bucket.
RDS keeps its own automated snapshots for 7 days. Those can only be restored
to another RDS instance in the same account. This dump is portable: any
PostgreSQL 17 can read it, and the copy in the backups account outlives the
production account.

| | |
|---|---|
| What | `pg_dump --format=custom` of the `postgres` database: every schema, including `auth` (password hashes, MFA secrets), `storage` metadata and the VeriFactu chain |
| Where | `s3://quiroflow-prod-backups-353744712717/db/YYYY/MM/DD/quiroflow-YYYYMMDDTHHMMSSZ.dump`, plus `….dump.sha256` |
| Encryption | SSE-S3 (`--sse AES256`), TLS to RDS (`sslmode=require`) and to S3 |
| When | 03:30 UTC (+ up to 10 min), after RDS's snapshot window (02:00–02:30). A night missed while the host was down runs when it boots. |
| Kept | 35 days in prod (the bucket's `keep-35-days` rule); 90 days, Object-Locked, in `quiroflow-vault-backups-901869887818` (S3 replication) |
| Runs on | the app host, as a systemd timer |
| Alerts | `QuiroFlow/Backups` `DumpSucceeded` (1 or 0) and `DumpBytes` in CloudWatch; on failure, an email through the `quiroflow-prod-alarms` topic |

**A dump is complete only when its `.sha256` exists.** The dump streams
straight from `pg_dump` into S3, so one that dies halfway still leaves a
truncated object. The host cannot delete it, and the lifecycle rule removes it
after 35 days. The sidecar is written last, after the size check, the
byte-count check against S3, and a `pg_restore --list` of the uploaded object.
Never restore a dump that has no sidecar.

## Why a systemd timer on the host

A systemd timer, not a cron container, for four reasons:

- `Persistent=true` catches a night the host missed.
- Logs land in journald.
- Nothing stays resident on a 2 GB box.
- `pg_dump` comes from the pinned `postgres:17-alpine` image, so it always
  matches RDS's major version with no packages installed on AL2023.

## Files

| File | |
|---|---|
| `db-backup.sh` | The job. Reads `infra.env` (`AWS_REGION`, `BACKUPS_BUCKET`, `DB_HOST`, `DB_PORT`, `DB_MASTER_SECRET_ID`) and the master secret. |
| `quiroflow-db-backup.service` / `.timer` | The units. The service runs the script from `/opt/quiroflow/compose/backup/`, so a release updates the script without reinstalling the units. |
| `install.sh` | Installs or updates the units and enables the timer. Idempotent. |
| `restore-roles.sql` / `restore-role-settings.sql` | What a dump leaves out, for a full restore: run before and after `pg_restore`. |
| `rehearse-local.sh` | The round trip on a laptop (see below). |
| `testing/aws`, `testing/docker` | Stand-ins used by `tests/unit/db-backup-script.test.ts` and the rehearsal. |

## Operating it

On the host (Session Manager):

```bash
systemctl list-timers quiroflow-db-backup.timer
sudo systemctl start quiroflow-db-backup.service
journalctl -u quiroflow-db-backup.service -n 50
```

A good run ends with one JSON line:
`{"event":"db_backup_ok","uri":"s3://…","bytes":…,"sha256":"…","toc_entries":…,"seconds":…}`.

List the latest dumps:

```bash
aws s3 ls s3://quiroflow-prod-backups-353744712717/db/$(date -u +%Y/%m/%d)/
```

## Restoring

Use a machine with the PostgreSQL 17 client, or prefix each command with
`docker run --rm -i -v "$PWD:/w" -w /w postgres:17-alpine`.

```bash
KEY=db/2026/12/18/quiroflow-20261218T033012Z.dump   # the one to restore
aws s3 cp "s3://quiroflow-prod-backups-353744712717/$KEY" .
aws s3 cp "s3://quiroflow-prod-backups-353744712717/$KEY.sha256" .
sha256sum -c "$(basename "$KEY").sha256"            # must print OK
pg_restore --list "$(basename "$KEY")" | head          # header + table of contents
```

Past 35 days, or if prod's bucket is gone, take the same key from
`s3://quiroflow-vault-backups-901869887818/` with the `quiroflow-backups`
profile.

**Into a scratch database, to look something up.** Owners and grants are
dropped, so it needs none of the stack's roles:

```bash
createdb -h localhost -U postgres restore_check
pg_restore -h localhost -U postgres -d restore_check --no-owner --no-privileges \
  "$(basename "$KEY")"
```

Errors about `pg_cron`, `pg_net`, `supabase_vault` or `cron`/`net`/`vault`
objects are expected on a plain PostgreSQL. The tables are all there.

**Full disaster recovery, into a new, empty RDS instance.** Create it with
production's parameter group (it preloads `pg_cron`), subnet group and
security group, and reach it from the app host. A dump carries neither roles
nor their settings, so there is a file for each:

```bash
URL="postgresql://postgres@<rds-endpoint>:5432/postgres?sslmode=require"
# 1. The roles that own things, before the restore
psql "$URL" -v ON_ERROR_STOP=1 -f restore-roles.sql
# 2. Everything, owners and grants kept, in one transaction
pg_restore --exit-on-error --single-transaction -d "$URL" "$(basename "$KEY")"
# 3. Per-role settings, which no dump contains
psql "$URL" -v ON_ERROR_STOP=1 -f restore-role-settings.sql
```

4. Give `authenticator`, `supabase_auth_admin`, `supabase_storage_admin` and
   `realtime_admin` their passwords from `quiroflow/prod/app-env`. No dump
   contains those either, and none of the services can log in without them.

For a copy that is only for looking at, run
`update cron.job set active = false;` first: the restored pg_cron jobs start
on their own.

Then point the stack at it (`DB_HOST` in the SSM parameter), run
`deploy.sh`, and check `verify_all_factura_chains()`. Rows written after the
dump's timestamp are not in it. RDS point-in-time recovery covers the last
7 days to the second, so for a recent loss prefer that and keep the dump for
what PITR cannot reach.

## Rehearsal on a laptop

```bash
infra/docker/backup/rehearse-local.sh
```

The rehearsal does five things against the local Supabase stack (it only
reads it):

1. Runs `db-backup.sh` with the real `pg_dump` and `pg_restore --list`, with
   S3 replaced by a directory.
2. Checks the `.sha256`.
3. Starts a throwaway `postgres:17-alpine` and creates the source's roles in
   it.
4. Restores the dump.
5. Compares the exact `count(*)` of every table in `public`, `auth`,
   `storage` and `supabase_migrations`.

Result on 18 Dec 2026: a 4.2 MB dump (3,904 TOC entries) of the 95 MB local
database in 27 s. 206 tables and 28,312 rows had identical counts. There were
35 restore errors, all from `pg_cron`, `pg_net` and `supabase_vault`, which a
plain PostgreSQL does not have.

## Restore drill on RDS

29 Dec 2026, that night's production dump (184 MB) into a new, empty
db.t4g.small, from the app host, with the steps above:

| | |
|---|---|
| Creating the instance | about 6 min |
| Download and checksum | 3 s |
| `pg_restore`, one transaction | 48 s, no errors |
| Rows | all 290 tables equal to the dump, row count by row count |
| Structure | policies, triggers and table grants identical to production; same number of tables, indexes and constraints |
| `verify_all_factura_chains()` | no problems |

It found the missing role settings (step 3). It did **not** start the app,
GoTrue, Storage or Realtime against the restored database, nor set the
passwords (step 4), and it did not restore the files in S3. The instance and
the downloaded dump were deleted afterwards. Repeat it twice a year and after
a PostgreSQL major upgrade.

## Database prerequisite

`pg_dump` runs as the RDS master (`postgres`), which is not a superuser and
has no BYPASSRLS. It can read a table with row-level security only through
ownership. So **the master must be an inheriting member of every role that
owns a table**, such as `supabase_auth_admin` (GoTrue creates its tables as
that role) and `supabase_storage_admin`. Otherwise the dump fails with
`permission denied for table …`. The migration's restore already grants them
(`grant <owner> to current_user`). A role added later needs the same grant.
This query lists any role that is missing it:

```sql
select distinct c.relowner::regrole
from pg_class c
where c.relkind in ('r', 'p') and not pg_has_role('postgres', c.relowner, 'USAGE');
```

The local rehearsal cannot prove this part. Local Supabase's `postgres` has
BYPASSRLS and Supabase's own grants, so the dump succeeds there even though
this query lists four owner roles. Run the query, and one
`sudo systemctl start quiroflow-db-backup.service`, on the real RDS before
cutover.

## What the CDK stack (PR #1721) still has to provide

The host role (`HostRole` in `infra/cdk/lib/prod-stack.ts`) already allows
these calls:

- `s3:PutObject` and `s3:Abort*` on the backups bucket (`grantPut`). This
  covers the streamed multipart upload.
- `s3:GetObject*` and `s3:List*` on the same bucket (`grantRead`). This
  covers the `head-object` size check and the `pg_restore --list` read-back.
- `secretsmanager:GetSecretValue` on the master secret.
- `cloudwatch:PutMetricData`, through `CloudWatchAgentServerPolicy`. The two
  metrics bring the account to 5 of the 10 free custom metrics.

`infra/cdk/` is not edited here. The stack is still missing four things:

1. **`sns:Publish` on `quiroflow-prod-alarms` for the host role.** Without
   it the failure email cannot be sent. The script says so in the journal,
   still exits non-zero, and still records `DumpSucceeded=0`. One line in
   CDK: `alarmTopic.grantPublish(hostRole)`. Publishing is free.
2. **An alarm for a dump that never happens.** The script's own alert cannot
   fire if the timer never runs (the units were never installed, the host
   is gone). One alarm covers both that case and failure: `QuiroFlow/Backups`
   `DumpSucceeded`, statistic Sum, period 6 h, 5 of 5 periods below 1,
   missing data breaching. It fires about 30 h after the last good dump. It
   would be the 11th alarm, so it costs $0.10 a month beyond the free tier.
3. **Getting the files onto the host.** `deploy.sh` syncs
   `s3://quiroflow-prod-deploy-353744712717/compose/` into
   `/opt/quiroflow/compose/`. The release has to upload this directory as
   `compose/backup/`; today the bundle is only `compose.yaml` and
   `Caddyfile`. Then `deploy.sh` should run
   `/opt/quiroflow/compose/backup/install.sh` after the sync. Until then,
   run it once by hand over Session Manager.
4. **README:** the "nightly `pg_dump` … has no owner yet" line in
   `infra/cdk/README.md` can point here.
