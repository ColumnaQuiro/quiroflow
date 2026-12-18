#!/usr/bin/env bash
# Nightly logical backup of the production database to S3.
#
#   pg_dump -Fc (in the pinned postgres:17 image)
#     | tee -> sha256 + byte count
#     | aws s3 cp - s3://$BACKUPS_BUCKET/db/YYYY/MM/DD/quiroflow-<ts>.dump  (SSE-S3)
#   then: size check, archive check (pg_restore --list on the uploaded
#   object), the .sha256 sidecar, and a CloudWatch datapoint.
#
# Run by quiroflow-db-backup.timer on the app host (see README.md beside
# this file). By hand, on the host:
#
#   sudo systemctl start quiroflow-db-backup.service
#   journalctl -u quiroflow-db-backup.service -n 50
#
# A dump is COMPLETE only when its .sha256 sidecar exists. The dump streams
# straight into S3, so a pg_dump that dies halfway leaves a truncated object
# behind (the host cannot delete it; the 35-day lifecycle does). The sidecar
# is written last, only after every check passed. Never restore a dump that
# has none.
#
# On any failure it exits non-zero, records DumpSucceeded=0 in CloudWatch and
# publishes to the alarm topic. Nothing it prints contains a password or a
# row of data.
#
# Written for bash 3.2 as well as 5 (the tests run it on macOS too).

set -Eeuo pipefail
umask 077

# ---------------------------------------------------------------------------
# Configuration. On the host everything comes from infra.env (written by
# deploy.sh from SSM) and the RDS master secret; the variables below only
# exist to run it somewhere else (the local rehearsal, the tests).
# ---------------------------------------------------------------------------

INFRA_ENV=${QUIROFLOW_INFRA_ENV:-/opt/quiroflow/compose/infra.env}
if [ -f "$INFRA_ENV" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$INFRA_ENV"
  set +a
fi

: "${AWS_REGION:?AWS_REGION is not set (infra.env)}"
: "${BACKUPS_BUCKET:?BACKUPS_BUCKET is not set (infra.env)}"
: "${DB_HOST:?DB_HOST is not set (infra.env)}"
DB_PORT=${DB_PORT:-5432}
DB_NAME=${DB_NAME:-postgres}
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"

PG_IMAGE=${BACKUP_PG_IMAGE:-postgres:17-alpine}
PG_NETWORK=${BACKUP_PG_NETWORK:-host}
PREFIX=${BACKUP_PREFIX:-db}
MIN_BYTES=${BACKUP_MIN_BYTES:-1048576}
METRIC_NAMESPACE=${BACKUP_METRIC_NAMESPACE:-QuiroFlow/Backups}
ALERT_TOPIC_NAME=${BACKUP_ALERT_TOPIC_NAME:-quiroflow-prod-alarms}
LOCK_FILE=${BACKUP_LOCK_FILE:-/run/lock/quiroflow-db-backup.lock}
# RDS refuses plain connections (rds.force_ssl=1). `require` encrypts without
# checking the certificate; verify-full needs the RDS CA bundle in the image.
export PGSSLMODE=${PGSSLMODE:-require}
# Wait at most this long for a lock before giving up, rather than queueing
# behind a migration holding ACCESS EXCLUSIVE and blocking everyone after us.
LOCK_WAIT=${BACKUP_LOCK_WAIT:-5min}

# BACKUP_TIMESTAMP (YYYYMMDDTHHMMSSZ) pins the name, for tests.
TS=${BACKUP_TIMESTAMP:-$(date -u +%Y%m%dT%H%M%SZ)}
if ! [[ "$TS" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; then
  echo "db-backup: BACKUP_TIMESTAMP must look like 20261218T033000Z" >&2
  exit 2
fi
KEY="${PREFIX}/${TS:0:4}/${TS:4:2}/${TS:6:2}/quiroflow-${TS}.dump"
URI="s3://${BACKUPS_BUCKET}/${KEY}"

STEP=start
STARTED=$(date +%s)
WORK=
REPORTED=0

log() { echo "db-backup: $*" >&2; }

# ---------------------------------------------------------------------------
# Reporting
# ---------------------------------------------------------------------------

put_metric() { # name value unit
  aws cloudwatch put-metric-data --namespace "$METRIC_NAMESPACE" \
    --metric-name "$1" --value "$2" --unit "$3" >/dev/null
}

alert_topic_arn() {
  if [ -n "${BACKUP_ALERT_TOPIC_ARN:-}" ]; then
    echo "$BACKUP_ALERT_TOPIC_ARN"
    return
  fi
  local account
  account=$(aws sts get-caller-identity --query Account --output text)
  echo "arn:aws:sns:${AWS_REGION}:${account}:${ALERT_TOPIC_NAME}"
}

report_failure() { # exit status
  [ "$REPORTED" = 1 ] && return 0
  REPORTED=1
  local status=$1 host topic message
  host=$(hostname 2>/dev/null || echo unknown)
  log "FAILED at step '${STEP}' (exit ${status}) after $(( $(date +%s) - STARTED )) s; ${URI} is incomplete."
  put_metric DumpSucceeded 0 Count || log "could not record the failure metric"
  [ "${BACKUP_ALERT_TOPIC_ARN:-}" = none ] && return 0
  message="The nightly database backup failed on ${host}.

Step: ${STEP}
Exit status: ${status}
Object: ${URI} (incomplete: it has no .sha256 sidecar; do not restore it)

On the host: journalctl -u quiroflow-db-backup.service -n 100
Run again:   sudo systemctl start quiroflow-db-backup.service"
  if topic=$(alert_topic_arn) && aws sns publish --topic-arn "$topic" \
      --subject "QuiroFlow: nightly database backup FAILED" --message "$message" >/dev/null; then
    log "alert sent to ${topic}"
  else
    log "could not publish the alert (does the host role have sns:Publish on the alarm topic?)"
  fi
}

on_exit() {
  local status=$?
  if [ "$status" -ne 0 ]; then report_failure "$status"; fi
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  exit "$status"
}
trap on_exit EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------

# One backup at a time, even if someone starts one by hand during the timer's.
if command -v flock >/dev/null 2>&1; then
  STEP=lock
  mkdir -p "$(dirname "$LOCK_FILE")"
  exec 9>"$LOCK_FILE"
  flock -n 9 || { log "another backup is running"; exit 75; }
fi

STEP=credentials
if [ -z "${PGPASSWORD:-}" ]; then
  : "${DB_MASTER_SECRET_ID:?DB_MASTER_SECRET_ID is not set (infra.env)}"
  secret=$(aws secretsmanager get-secret-value --secret-id "$DB_MASTER_SECRET_ID" \
    --query SecretString --output text)
  PGUSER=$(jq -r '.username' <<<"$secret")
  PGPASSWORD=$(jq -r '.password' <<<"$secret")
  unset secret
  if [ -z "$PGUSER" ] || [ "$PGUSER" = null ] || [ -z "$PGPASSWORD" ] || [ "$PGPASSWORD" = null ]; then
    log "the secret ${DB_MASTER_SECRET_ID} has no username/password"
    exit 1
  fi
fi
export PGUSER=${PGUSER:-postgres} PGPASSWORD

# The password reaches the container through the environment (-e NAME with
# no value copies it from ours), never on a command line.
pg() { # tool args...
  docker run --rm -i --network "$PG_NETWORK" \
    -e PGHOST="$DB_HOST" -e PGPORT="$DB_PORT" -e PGDATABASE="$DB_NAME" \
    -e PGUSER -e PGPASSWORD -e PGSSLMODE -e PGAPPNAME=quiroflow-db-backup \
    -e PGOPTIONS="-c lock_timeout=${LOCK_WAIT} -c statement_timeout=0" \
    "$PG_IMAGE" "$@"
}

STEP=image
docker image inspect "$PG_IMAGE" >/dev/null 2>&1 || docker pull --quiet "$PG_IMAGE" >/dev/null

WORK=$(mktemp -d)
mkfifo "$WORK/sum.fifo" "$WORK/count.fifo"
sha256sum <"$WORK/sum.fifo" >"$WORK/sum" &
sum_pid=$!
wc -c <"$WORK/count.fifo" >"$WORK/bytes" &
count_pid=$!

STEP=dump
log "dumping ${DB_NAME} to ${URI}"
set +e
pg pg_dump --format=custom --no-password 2>"$WORK/pg_dump.log" \
  | tee "$WORK/sum.fifo" "$WORK/count.fifo" \
  | aws s3 cp - "$URI" --sse AES256 --checksum-algorithm SHA256 --only-show-errors
statuses="${PIPESTATUS[*]}"
set -e
wait "$sum_pid" || true
wait "$count_pid" || true
cat "$WORK/pg_dump.log" >&2
read -r dump_status tee_status upload_status <<<"$statuses"
if [ "$dump_status" != 0 ]; then log "pg_dump exited ${dump_status}"; exit 1; fi
if [ "$tee_status" != 0 ]; then log "tee exited ${tee_status}"; exit 1; fi
if [ "$upload_status" != 0 ]; then log "the upload exited ${upload_status}"; exit 1; fi

STEP=size
bytes=$(tr -d ' \n' <"$WORK/bytes")
sha=$(cut -d' ' -f1 <"$WORK/sum")
if ! [[ "$bytes" =~ ^[0-9]+$ ]] || ! [[ "$sha" =~ ^[0-9a-f]{64}$ ]]; then
  log "could not read the dump's size or checksum"
  exit 1
fi
if [ "$bytes" -lt "$MIN_BYTES" ]; then
  log "the dump is ${bytes} bytes, under the ${MIN_BYTES} expected: refusing to call it a backup"
  exit 1
fi
stored=$(aws s3api head-object --bucket "$BACKUPS_BUCKET" --key "$KEY" --query ContentLength --output text)
if [ "$stored" != "$bytes" ]; then
  log "S3 holds ${stored} bytes, pg_dump wrote ${bytes}"
  exit 1
fi

# pg_restore reads the archive's header and table of contents, which is
# enough to prove the object is a custom-format dump it can open. It may stop
# reading early, so the download's own status (a broken pipe) is ignored.
STEP=verify
set +e
aws s3 cp "$URI" - --only-show-errors 2>/dev/null | pg pg_restore --list >"$WORK/toc"
statuses="${PIPESTATUS[*]}"
set -e
read -r _ restore_status <<<"$statuses"
entries=$(grep -c -v -E '^(;|[[:space:]]*$)' "$WORK/toc" || true)
if [ "$restore_status" != 0 ] || [ "${entries:-0}" -lt 1 ]; then
  log "pg_restore cannot read the uploaded archive (exit ${restore_status}, ${entries:-0} entries)"
  exit 1
fi

# Last: the sidecar is what marks the dump complete.
STEP=checksum
printf '%s  %s\n' "$sha" "$(basename "$KEY")" \
  | aws s3 cp - "${URI}.sha256" --sse AES256 --content-type text/plain --only-show-errors

STEP=metric
elapsed=$(( $(date +%s) - STARTED ))
put_metric DumpSucceeded 1 Count
put_metric DumpBytes "$bytes" Bytes
STEP=done
printf '{"event":"db_backup_ok","uri":"%s","bytes":%s,"sha256":"%s","toc_entries":%s,"seconds":%s}\n' \
  "$URI" "$bytes" "$sha" "$entries" "$elapsed"
