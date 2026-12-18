#!/usr/bin/env bash
# Round trip of the nightly backup, on a laptop, against the local Supabase
# stack: db-backup.sh dumps it (real pg_dump, real pg_restore --list; S3 is a
# directory, via testing/aws), then the dump is checked against its .sha256,
# restored into a throwaway postgres:17 container, and every table's exact
# row count is compared with the source's.
#
#   infra/docker/backup/rehearse-local.sh
#
# Reads only: the local database is dumped, never reset or written. Needs
# Docker and the local stack (`supabase start`). The scratch container and
# the dump are removed at the end; nothing touches AWS.
#
#   SOURCE_PORT   local Supabase's database port (54322)
#   PG_IMAGE      client and scratch server image (postgres:17-alpine)
#   KEEP=1        leave the scratch container and the dump for a look
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
SOURCE_PORT=${SOURCE_PORT:-54322}
PG_IMAGE=${PG_IMAGE:-postgres:17-alpine}
SCRATCH=quiroflow-restore-check-$$
WORK=$(mktemp -d)
# Schemas holding data we own. Extension-owned schemas (cron, net, vault,
# graphql...) depend on extensions a plain postgres:17 does not have; on RDS
# they are recreated by infra, not restored from the dump.
SCHEMAS=${SCHEMAS:-public auth storage supabase_migrations}

cleanup() {
  if [ "${KEEP:-}" = 1 ]; then
    echo "kept: container ${SCRATCH}, files ${WORK}"
  else
    docker rm -f "$SCRATCH" >/dev/null 2>&1 || true
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT

src_psql() {
  docker run --rm -i -e PGPASSWORD=postgres "$PG_IMAGE" \
    psql -h host.docker.internal -p "$SOURCE_PORT" -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"
}
scratch_psql() {
  docker exec -i "$SCRATCH" psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"
}

schema_list=$(printf "'%s'," $SCHEMAS); schema_list=${schema_list%,}
COUNTS_SQL="
  select n.nspname || '.' || c.relname || ' ' ||
         (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in (${schema_list}) and c.relkind in ('r', 'p') and not c.relispartition
  order by 1"

echo "1/5 backup of localhost:${SOURCE_PORT} with db-backup.sh"
mkdir -p "$WORK/s3"
# testing/ has a fake docker too; the rehearsal wants the real one first and
# only the fake aws, so give it a directory with just that.
mkdir -p "$WORK/bin"
ln -s "$here/testing/aws" "$WORK/bin/aws"
PATH="$WORK/bin:$PATH" \
  QUIROFLOW_INFRA_ENV=/nonexistent \
  FAKE_S3_DIR="$WORK/s3" FAKE_AWS_LOG="$WORK/aws.log" \
  AWS_REGION=eu-west-1 BACKUPS_BUCKET=local-backups \
  DB_HOST=host.docker.internal DB_PORT="$SOURCE_PORT" DB_NAME=postgres \
  PGUSER=postgres PGPASSWORD=postgres PGSSLMODE=disable \
  BACKUP_PG_IMAGE="$PG_IMAGE" BACKUP_PG_NETWORK=bridge \
  BACKUP_ALERT_TOPIC_ARN=none BACKUP_LOCK_FILE="$WORK/lock" \
  bash "$here/db-backup.sh" | tee "$WORK/result.json"

dump=$(find "$WORK/s3" -name '*.dump')
echo "2/5 checksum"
(cd "$(dirname "$dump")" && sha256sum -c "$(basename "$dump").sha256")

echo "3/5 scratch postgres (${PG_IMAGE})"
docker run -d --name "$SCRATCH" -e POSTGRES_PASSWORD=postgres "$PG_IMAGE" >/dev/null
until docker exec "$SCRATCH" pg_isready -U postgres -q 2>/dev/null; do sleep 1; done
sleep 2
# The roles the dump names as owners and grantees, created bare -- on RDS
# the migration's role prelude (scripts/aws-migration) does this properly.
src_psql -At -c "select format('create role %I nologin;', rolname) from pg_roles
                where rolname !~ '^pg_' and rolname <> 'postgres'" | scratch_psql >/dev/null

echo "4/5 pg_restore"
docker cp "$dump" "$SCRATCH:/tmp/backup.dump" >/dev/null
# Without --exit-on-error: objects that need a Supabase-only extension fail
# and are listed; step 5 says whether any table we own went missing.
docker exec "$SCRATCH" pg_restore -U postgres -d postgres --no-comments /tmp/backup.dump 2>"$WORK/restore.log" || true
errors=$(grep -c '^pg_restore: error' "$WORK/restore.log" || true)
echo "   ${errors} restore errors (Supabase-only extensions and their objects); first ones:"
grep '^pg_restore: error' "$WORK/restore.log" | sed 's/^/     /' | head -5 || true

echo "5/5 row counts, ${SCHEMAS}"
src_psql -At -c "$COUNTS_SQL" >"$WORK/source.txt"
scratch_psql -At -c "$COUNTS_SQL" >"$WORK/restored.txt"
tables=$(wc -l <"$WORK/source.txt" | tr -d ' ')
rows=$(awk '{ s += $2 } END { print s + 0 }' "$WORK/source.txt")
if diff -u "$WORK/source.txt" "$WORK/restored.txt" >"$WORK/diff.txt"; then
  echo "   OK: ${tables} tables, ${rows} rows, identical counts"
else
  echo "   MISMATCH (- source, + restored):"
  grep -E '^[-+][^-+]' "$WORK/diff.txt" | sed 's/^/     /'
  exit 1
fi
