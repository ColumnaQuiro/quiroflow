#!/usr/bin/env bash
# One shard of the browser specs, by Playwright: playwright-full.sh <shard> <total>
# The files are dealt out by the same plan as the Cypress shards.
set -uo pipefail
cd "$(dirname "$0")/.."

shard=$1
total=$2
workers=${WORKERS:-4}
mkdir -p playwright-results

specs="$(node scripts/e2e-shard.mjs "$shard" "$total" | tr ',' '\n')"
if [ -n "${ONLY:-}" ]; then
  specs="$(echo "$specs" | grep -F "$(echo "$ONLY" | tr ' ' '\n')" || true)"
fi
[ -n "$specs" ] || { echo "nothing in this shard"; exit 0; }

# A scheduled job acts on every clinic in the database, and the stand-ins for
# Meta and GoCardless listen on one port each: those specs run one at a time,
# after the rest.
alone="$(echo "$specs" | xargs grep -lE -- '-cron|MetaGraphStub|gocardless:' || true)"
together="$(comm -23 <(echo "$specs" | sort) <(echo "$alone" | sort))"

failed=0
pass() { # name, workers, specs
  [ -n "$3" ] || return 0
  local began=$SECONDS
  # shellcheck disable=SC2086
  PLAYWRIGHT_JSON_OUTPUT_FILE="playwright-results/$1.json" npx playwright test -c playwright.compat.config.ts --project=specs --workers "$2" $3 || failed=1
  echo "FULL | shard $shard | $1 | $(echo "$3" | wc -l | tr -d ' ') files | $2 at once | $((SECONDS - began)) s"
}
pass together "$workers" "$together"
pass alone 1 "$alone"
exit $failed
