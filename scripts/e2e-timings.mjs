#!/usr/bin/env node
// Rebuilds tests/playwright/timings.json, which e2e-shard.mjs balances the CI
// shards on, from the reports of real CI runs.
//
//   npm run e2e:timings                    the last 3 successful CI runs
//   npm run e2e:timings -- <run-id> ...    those runs
//
// The seconds are what a file adds to its machine: its tests' time shared
// between the workers, or all of it for the files that run alone. Files seen in
// several runs are averaged; files not seen keep the time they had; files no
// longer on disk are dropped.
//
// Needs the `gh` CLI, signed in to an account that can read this repo.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readTimings, root, specsOnDisk, timingsFile } from './e2e-shard.mjs'

const WORKERS = 4 // scripts/e2e-shard-run.sh
const gh = (...args) => execFileSync('gh', args, { cwd: root, encoding: 'utf8' })

let runIds = process.argv.slice(2)
if (runIds.length === 0) {
  runIds = JSON.parse(
    gh('run', 'list', '--workflow', 'e2e.yml', '--status', 'success', '--limit', '3', '--json', 'databaseId'),
  ).map((r) => String(r.databaseId))
}

function add(seconds, suite, share) {
  for (const inner of suite.suites ?? []) add(seconds, inner, share)
  for (const spec of suite.specs ?? []) {
    // The last try only: a failure that waited for its timeout is not what the file takes.
    for (const test of spec.tests) seconds[spec.file] = (seconds[spec.file] ?? 0) + (test.results.at(-1)?.duration ?? 0) / 1000 / share
  }
}

const samples = {}
for (const runId of runIds) {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-timings-'))
  gh('run', 'download', runId, '-p', 'playwright-results-*', '-D', dir)
  const seconds = {}
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!/(together|alone)\.json$/.test(file)) continue
    add(seconds, JSON.parse(readFileSync(join(dir, file), 'utf8')), file.endsWith('alone.json') ? 1 : WORKERS)
  }
  rmSync(dir, { recursive: true })
  console.error(`run ${runId}: ${Object.keys(seconds).length} files`)
  for (const [spec, s] of Object.entries(seconds)) (samples[spec] ??= []).push(s)
}

const before = readTimings()
const after = {}
for (const spec of specsOnDisk()) {
  const seen = samples[spec]
  const value = seen ? seen.reduce((a, b) => a + b, 0) / seen.length : before[spec]
  if (value !== undefined) after[spec] = Math.round(value * 10) / 10
}
writeFileSync(timingsFile, `${JSON.stringify(after, null, 2)}\n`)
console.log(`${Object.keys(after).length} files, ${Math.round(Object.values(after).reduce((a, b) => a + b, 0))}s of machine time`)
