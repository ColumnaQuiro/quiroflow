#!/usr/bin/env bash
# `npm run preflight`: everything CI's typecheck job checks before it builds.
#
# It used to be eleven `npm run` steps in a row, each starting its own npm,
# nvm and Node, with lint (~37s) and typecheck (~75s) both starting cold every
# time and waiting for each other. Measured on 15 Nov 2026 that was ~2 minutes
# a run -- and a push ran it twice, once by hand and once from the pre-push
# hook, on the same tree. Now:
#
# - the small checks run in one shell under one `nvm use`;
# - lint, unit tests and the two typechecks (web, app) run side by side, each into its own log,
#   printed in order afterwards so a failure reads the same as before;
# - outside CI, ESLint and vue-tsc keep a cache in node_modules/.cache, so a
#   second run only re-checks what changed (typecheck ~75s -> ~11s);
# - a run that passes records the exact tree it checked, and the pre-push
#   hook skips the rerun when the commit being pushed IS that tree.
#
# CI sets CI=true and gets no caches: it always checks from scratch, so it
# stays the gate that does not depend on anything left over on a machine.
set -uo pipefail
cd "$(dirname "$0")/.."

# One nvm for everything below (see with-node.sh for why it matters).
if [ -z "${QF_PREFLIGHT_NODE:-}" ]; then
  export QF_PREFLIGHT_NODE=1
  exec ./scripts/with-node.sh "$0" "$@"
fi
export PATH="$PWD/node_modules/.bin:$PATH"

started=$(date +%s)
tree_before=$(scripts/preflight-stamp.sh tree)

# --- Small static checks: ~1s each, mostly Node starting. Fail fast. --------
# The same scripts as the `check:*` entries in package.json; a new check goes
# in both places.
for script in check-migration-versions check-migration-compatibility \
              check-e2e-shards check-theme-tokens check-ui-primitives check-rls-initplan \
              check-rls-two-factor i18n-extract check-table-grants \
              check-function-restatements check-utc-today; do
  echo "> $script"
  node "scripts/$script.mjs" || { echo "preflight: $script failed" >&2; exit 1; }
done
# Its own line, not the loop's list, only so that PRs adding checks in
# parallel do not all edit the same line.
node scripts/check-local-formatters.mjs || { echo "preflight: check-local-formatters failed" >&2; exit 1; }
node scripts/check-team-directory.mjs || { echo "preflight: check-team-directory failed" >&2; exit 1; }
node scripts/check-appointment-type-directory.mjs || { echo "preflight: check-appointment-type-directory failed" >&2; exit 1; }
node scripts/check-local-dates.mjs || { echo "preflight: check-local-dates failed" >&2; exit 1; }
node scripts/check-vue-size.mjs || { echo "preflight: check-vue-size failed" >&2; exit 1; }
node scripts/check-screen-queries.mjs || { echo "preflight: check-screen-queries failed" >&2; exit 1; }
node scripts/check-browser-locale.mjs || { echo "preflight: check-browser-locale failed" >&2; exit 1; }
node scripts/check-quiet-style.mjs || { echo "preflight: check-quiet-style failed" >&2; exit 1; }

# --- The slow ones, in parallel. ---------------------------------------------
cache_dir=node_modules/.cache/quiroflow-preflight
mkdir -p "$cache_dir"
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT

lint_args=()
tsc_args=()
if [ -z "${CI:-}" ]; then
  # content, not mtime: switching branches touches every file's mtime, and
  # the cache should survive that when the contents are the same.
  lint_args=(--cache --cache-strategy content --cache-location "$cache_dir/eslint/")
  tsc_args=(--incremental --tsBuildInfoFile "$cache_dir/vue-tsc.tsbuildinfo")
fi

run() { # name, command...
  local name=$1; shift
  local t0=$(date +%s)
  "$@" >"$logs/$name.log" 2>&1
  local rc=$?
  echo "$rc $(( $(date +%s) - t0 ))" >"$logs/$name.rc"
}

# What `nuxi typecheck` does, split in two so vue-tsc can be told where to
# keep its incremental state: generate .nuxt's types (as a production build
# sees them, which is why NODE_ENV is set), then check without emitting.
#
# vue-tsc waits its turn in scripts/heavy-queue.sh, like `nuxi typecheck` and
# `nuxt build` do through with-node.sh. It did not until 7 Dec 2026, so
# parallel sessions' preflights all checked at once: five worktrees' vue-tsc
# (~4.5 GB each) on a 16 GB machine took the load to 530 and none of them had
# finished after an hour. `nuxi prepare` is light and stays outside the queue.
# The queue's "[queue] waiting" lines land in the typecheck log, and the time
# printed for the typecheck includes the wait.
#
# 10 GB of heap since 31 Dec 2026: the check needs about 8, and at a limit of
# 8 it died out of memory without having found any type error.
typecheck() {
  NODE_ENV=production nuxi prepare --logLevel silent &&
    NODE_OPTIONS=--max-old-space-size=10240 scripts/heavy-queue.sh vue-tsc --noEmit "${tsc_args[@]}"
}

run lint eslint . "${lint_args[@]}" &
run unit vitest run &
run typecheck typecheck &
# The app's own typecheck. It takes its turn in the same queue as the web's.
run mobile node scripts/typecheck-mobile.mjs &
wait

failed=0
for name in lint unit typecheck mobile; do
  read -r rc secs <"$logs/$name.rc"
  if [ "$rc" = 0 ]; then
    # Lint's warnings are still worth seeing on a pass, and so is the app's
    # typecheck saying it was skipped; the others are noise.
    if [ "$name" = lint ] && [ -s "$logs/lint.log" ]; then cat "$logs/lint.log"; fi
    if [ "$name" = mobile ]; then grep SKIPPED "$logs/mobile.log"; fi
    echo "> $name passed (${secs}s)"
  else
    failed=1
    echo
    echo "> $name FAILED (${secs}s):"
    cat "$logs/$name.log"
  fi
done

[ "$failed" = 0 ] || { echo; echo "preflight failed" >&2; exit 1; }

# Only record the tree if nothing changed while we were checking it --
# another session sharing this checkout can edit files mid-run.
if [ "$(scripts/preflight-stamp.sh tree)" = "$tree_before" ]; then
  scripts/preflight-stamp.sh write "$tree_before"
fi
echo "preflight passed in $(( $(date +%s) - started ))s"
