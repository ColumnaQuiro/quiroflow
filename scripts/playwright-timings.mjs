#!/usr/bin/env node
// Rebuilds tests/playwright/timings.json from the JSON reports of a full pass:
//
//   gh run download <run-id> -p 'playwright-results-*' -D <dir>
//   node scripts/playwright-timings.mjs <dir> [workers]
//
// The seconds are what a file adds to its machine: its tests' time shared
// between the workers, or all of it for the files that run alone.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, workers = '4'] = process.argv.slice(2)
if (!dir) {
  console.error('usage: playwright-timings.mjs <dir> [workers]')
  process.exit(2)
}

const seconds = {}
function add(suite, share) {
  for (const inner of suite.suites ?? []) add(inner, share)
  for (const spec of suite.specs ?? []) {
    // The last try only: a failure that waited for its timeout is not what the file takes.
    for (const test of spec.tests) seconds[spec.file] = (seconds[spec.file] ?? 0) + (test.results.at(-1)?.duration ?? 0) / 1000 / share
  }
}
for (const file of readdirSync(dir, { recursive: true })) {
  if (!/(together|alone)\.json$/.test(file)) continue
  add(JSON.parse(readFileSync(join(dir, file), 'utf8')), file.endsWith('alone.json') ? 1 : Number(workers))
}
const sorted = Object.fromEntries(Object.entries(seconds).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Math.round(v * 10) / 10]))
writeFileSync(new URL('../tests/playwright/timings.json', import.meta.url), `${JSON.stringify(sorted, null, 2)}\n`)
console.log(`${Object.keys(sorted).length} files, ${Math.round(Object.values(sorted).reduce((a, b) => a + b, 0))} s of machine time`)
