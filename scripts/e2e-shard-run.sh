#!/usr/bin/env bash
# What one CI shard runs once the app answers: its share of the browser specs,
# by Playwright, and on the shard that carries them the API tests first.
#
#   scripts/e2e-shard-run.sh <shard> <total>
#
# The API tests (tests/api, Vitest) need the same server and database, so they
# share a machine instead of paying for one. Everything always runs, and any
# failure fails the shard. $E2E_PLAN, if set, is what scripts/e2e-plan.mjs chose.
set -uo pipefail
cd "$(dirname "$0")/.."

shard=$1
total=$2
workers=${WORKERS:-4}
failed=0

specs="$(node scripts/e2e-shard.mjs "$shard" "$total" | tr ',' '\n')" || { echo "::error::could not work out this shard's specs"; exit 1; }
if [ "$shard" = "$(node scripts/e2e-shard.mjs --api-shard)" ]; then
  npx vitest run --config vitest.api.config.ts || failed=1
fi
if [ "$shard" = 1 ] && ! grep -q '"all":false' "${E2E_PLAN:-/dev/null}"; then
  # The command layer the specs run on, tested on a page of its own.
  npx playwright test --project=layer --reporter=line || failed=1
fi
if [ -z "$specs" ]; then
  # Only a pull request that needs the API tests and no spec comes here.
  [ -n "${E2E_PLAN:-}" ] || { echo "::error::no specs for shard $shard"; exit 1; }
  exit "$failed"
fi

# A scheduled job acts on every clinic in the database: the specs that call one
# run one at a time, after the rest.
alone="$(echo "$specs" | xargs grep -lE -- '-cron' || true)"
together="$(comm -23 <(echo "$specs" | sort) <(echo "$alone" | sort))"

pass() { # name, workers, specs
  [ -n "$3" ] || return 0
  local began=$SECONDS
  # shellcheck disable=SC2086
  PLAYWRIGHT_JSON_OUTPUT_FILE="playwright-results/$1.json" \
    npx playwright test --project=one-port --project=specs --workers "$2" $3 || failed=1
  echo "shard $shard: $(echo "$3" | wc -l | tr -d ' ') files $1, $2 at once, $((SECONDS - began))s"
}
mkdir -p playwright-results
pass together "$workers" "$together"
pass alone 1 "$alone"
exit "$failed"
