#!/usr/bin/env bash
# What one CI shard runs once the app answers: its Cypress specs and, on the
# shard that carries them, the API tests first.
#
#   scripts/e2e-shard-run.sh <shard> <comma list of specs>
#
# The API tests (tests/api, Vitest) need the same server and database a shard
# already has up, so they share one instead of paying ~100s of setup for a
# job of their own. Both always run, and either failing fails the shard.
set -uo pipefail
cd "$(dirname "$0")/.."

shard=$1
specs=$2
failed=0

if [ "$shard" = "$(node scripts/e2e-shard.mjs --api-shard)" ]; then
  npx vitest run --config vitest.api.config.ts || failed=1
fi
npx cypress run --spec "$specs" || failed=1
exit "$failed"
