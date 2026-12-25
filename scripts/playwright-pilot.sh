#!/usr/bin/env bash
# Times the ten pilot specs in Cypress and in Playwright against the server
# that is already up, and writes the comparison to the job summary.
# Run by .github/workflows/playwright-pilot.yml.
#
# Two rounds, so that neither is only measured against a cold server, then
# every Playwright test five more times at four workers with no retries: a
# test that only passes alone, or only sometimes, has to show here.
set -uo pipefail
cd "$(dirname "$0")/.."

out=playwright-pilot-results
mkdir -p "$out"
summary="${GITHUB_STEP_SUMMARY:-$out/summary.md}"
specs="$(find tests/playwright -name '*.spec.ts' | sort | sed 's#^tests/playwright/#cypress/e2e/#; s#\.spec\.ts$#.cy.ts#' | paste -sd, -)"
failed=0

{
  echo "## Playwright pilot: $(tr ',' '\n' <<<"$specs" | wc -l | tr -d ' ') specs, $(nproc) CPUs"
  echo
  echo "| Run | Wall time | Result |"
  echo "|---|---|---|"
} >>"$summary"

run() { # <label> <command...>
  local label=$1 started rc=0 log
  shift
  log="$out/$(tr -c 'a-z0-9\n' '-' <<<"${label,,}").log"
  started=$(date +%s.%N)
  "$@" 2>&1 | tee "$log" || rc=$?
  local secs counts
  secs=$(awk -v a="$started" -v b="$(date +%s.%N)" 'BEGIN { printf "%.0f", b - a }')
  counts=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E '^ +[0-9]+ (passed|failed|flaky)|All specs passed|[0-9]+ of [0-9]+ failed' | tr -s ' │' ' ' | paste -sd';' -)
  echo "| $label | ${secs}s | exit $rc: $counts |" >>"$summary"
  echo "PILOT | $label | ${secs}s | exit $rc: $counts"
  [ "$rc" = 0 ] || failed=1
}

for round in 1 2; do
  run "Cypress, round $round" npx cypress run --spec "$specs"
  for workers in 1 2 4; do
    run "Playwright $workers workers, round $round" npx playwright test --reporter=list --workers="$workers" --output="$out/round-$round-workers-$workers"
  done
done
run "Playwright 4 workers, 5 times each, no retries" npx playwright test --reporter=list --workers=4 --repeat-each=5 --retries=0 --trace=retain-on-failure --output="$out/repeated"
exit "$failed"
