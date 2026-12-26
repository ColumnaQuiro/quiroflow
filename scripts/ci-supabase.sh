#!/usr/bin/env bash
# The local Supabase a CI job runs the browser specs against.
#
#   scripts/ci-supabase.sh keys    the cache keys, for $GITHUB_OUTPUT
#   scripts/ci-supabase.sh save    fill ~/supabase-images and ~/supabase-database
#   scripts/ci-supabase.sh start   bring it up in the background, from those if present
#   scripts/ci-supabase.sh wait    until it is up; its address and keys to $GITHUB_ENV
#
# Two caches, because they change at different rates: the container images
# (~780 MB) only with the CLI version, the migrated database (~20 MB) with every
# migration. As one, each PR with a migration would store another 800 MB, and
# the repository has 10 GB for everything.
#
# Without the caches `start` still works: it pulls the images and applies the
# migrations, as it always did.
set -euo pipefail
cd "$(dirname "$0")/.."

CLI_VERSION=2.116.0
images=~/supabase-images
database=~/supabase-database
export PATH="$HOME/.supabase-cli:$PATH"

install_cli() {
  command -v supabase > /dev/null && return
  mkdir -p ~/.supabase-cli
  # --retry-all-errors: plain --retry ignores HTTP errors, and a release
  # download that answered 500 three times in a row has failed a run before.
  curl -fsSL --retry 6 --retry-all-errors --retry-delay 5 \
    "https://github.com/supabase/cli/releases/download/v${CLI_VERSION}/supabase_linux_amd64.tar.gz" \
    | tar -xz -C ~/.supabase-cli supabase
}

# Leaves out what no spec touches: there are no edge functions, nothing reads
# Mailpit's inbox, and the rest only serves Studio.
# Retried, because the registries limit how fast many jobs may pull at once.
up() {
  for attempt in 1 2 3; do
    echo "== supabase start, attempt $attempt of 3"
    supabase start -x studio,edge-runtime,logflare,vector,mailpit,postgres-meta && return 0
    [ "$attempt" = 3 ] && return 1
    supabase stop --no-backup || true
    sleep $((attempt * 20))
  done
}

load_images() {
  [ -f "$images/images.tar.zst" ] || return 0
  zstd -dc "$images/images.tar.zst" | docker load -q
}

case "${1:-}" in
  keys)
    echo "cli=supabase-cli-Linux-X64-$CLI_VERSION"
    echo "images=supabase-images-v1-$CLI_VERSION"
    echo "database=supabase-database-v1-$CLI_VERSION-$(git ls-files -s supabase | sha256sum | cut -c1-32)"
    ;;

  save)
    install_cli
    load_images
    log=$(mktemp)
    up > "$log" 2>&1 || { tail -60 "$log"; exit 1; }
    names="$(docker ps --format '{{.Image}}' | sort -u)"
    supabase stop
    mkdir -p "$images" "$database"
    if [ ! -f "$images/images.tar.zst" ]; then
      # shellcheck disable=SC2086
      docker save $names | zstd -T0 -3 -q -o "$images/images.tar.zst"
    fi
    for volume in $(docker volume ls -q --filter name=supabase_); do
      sudo tar -C "$(docker volume inspect -f '{{.Mountpoint}}' "$volume")" -cf - . \
        | zstd -T0 -3 -q -o "$database/$volume.volume.zst"
    done
    ls -lh "$images" "$database"
    ;;

  start)
    install_cli
    nohup "$0" start-now > /tmp/supabase-start.log 2>&1 &
    echo $! > /tmp/supabase-start.pid
    ;;

  start-now)
    load_images &
    loading=$!
    for file in "$database"/*.volume.zst; do
      [ -f "$file" ] || continue
      name="$(basename "$file" .volume.zst)"
      docker volume create --label com.supabase.cli.project=quiroflow "$name" > /dev/null
      zstd -dc "$file" | sudo tar -C "$(docker volume inspect -f '{{.Mountpoint}}' "$name")" -xpf -
    done
    wait "$loading" || echo "== the cached images did not load; pulling them"
    echo "== restored in ${SECONDS}s"
    up
    echo "== up in ${SECONDS}s"
    ;;

  wait)
    pid="$(cat /tmp/supabase-start.pid)"
    # Not `wait`, which only knows children of this shell. 480s leaves room for
    # the retries above on top of a normal start.
    for _ in $(seq 1 480); do
      kill -0 "$pid" 2> /dev/null || break
      sleep 1
    done
    cat /tmp/supabase-start.log
    if kill -0 "$pid" 2> /dev/null; then
      echo "::error::supabase start still running after 480s"
      exit 1
    fi
    if ! supabase status -o env > /tmp/supabase-status.env 2>&1; then
      echo "::error::supabase start did not bring up a healthy stack"
      cat /tmp/supabase-status.env
      exit 1
    fi
    sed -n 's/^API_URL="\(.*\)"/NUXT_PUBLIC_SUPABASE_URL=\1/p;s/^ANON_KEY="\(.*\)"/NUXT_PUBLIC_SUPABASE_KEY=\1/p;s/^SERVICE_ROLE_KEY="\(.*\)"/NUXT_SUPABASE_SECRET_KEY=\1/p' \
      /tmp/supabase-status.env >> "$GITHUB_ENV"
    # Thrown away with the machine, so nothing has to reach the disk.
    docker exec -i supabase_db_quiroflow psql -q -U supabase_admin -d postgres <<'SQL'
alter system set fsync = off;
alter system set synchronous_commit = off;
alter system set full_page_writes = off;
select pg_reload_conf();
SQL
    ;;

  *)
    echo "usage: ci-supabase.sh keys | save | start | wait" >&2
    exit 2
    ;;
esac
