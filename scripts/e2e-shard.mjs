#!/usr/bin/env node
// Splits the e2e specs across CI's shards by measured time.
//
//   node scripts/e2e-shard.mjs <shard> <total>   the specs for one shard, as
//                                                 a comma list
//   node scripts/e2e-shard.mjs --plan <total>     every shard, with its specs
//                                                 and estimated seconds
//   node scripts/e2e-shard.mjs --api-shard        the shard that also runs the
//                                                 API tests (tests/api)
//
// The shards used to be folder globs written into e2e.yml by hand, rebalanced
// from a timing table whenever one shard grew into the critical path. That
// happened at least five times, and the table was stale every time someone
// needed it: on 2026-10-13 settings ran for 383s while three shards were done
// in under 110s, and the run waited on settings.
//
// Here every spec on disk is assigned, longest first, to whichever shard has
// the least estimated time so far (LPT scheduling). Estimates come from
// tests/playwright/timings.json, which `npm run e2e:timings -- <run-id>`
// rebuilds from a CI run's reports. A spec with no timing yet -- a new one -- is costed at
// the median, so it lands somewhere and still runs. Stale timings only make
// the shards less even; they can never leave a spec out.
//
// The result depends only on the files in the checkout, so every shard of a
// run computes the same plan and between them they cover each spec exactly
// once. check-e2e-shards.mjs proves that in preflight.

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const e2eDir = join(root, 'cypress/e2e')
// cypress.yml, by hand: Cypress takes longer over each file, and leaves the API
// tests to CI. Its times are the last ones measured before Playwright took over.
const byCypress = process.env.E2E_RUNNER === 'cypress'
export const timingsFile = join(root, byCypress ? 'cypress/e2e-timings.json' : 'tests/playwright/timings.json')

/** Machines for a full pass. e2e-plan.mjs asks for fewer when a pull request needs fewer. */
export const MAX_SHARDS = 4

/**
 * The API tests (tests/api, Vitest) run inside one shard, before its specs:
 * scripts/e2e-shard-run.sh. The seconds are what they took in CI, and they
 * are counted here so that shard is given fewer specs.
 */
export const API_TESTS = { shard: 1, seconds: byCypress ? 0 : 130 }

/** Every spec file, as a repo-relative path with forward slashes, sorted. */
export function specsOnDisk(dir = e2eDir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...specsOnDisk(full))
    else if (entry.name.endsWith('.cy.ts')) out.push(relative(root, full).split('\\').join('/'))
  }
  return out.sort()
}

/** Seconds per spec path, as last measured in CI. */
export function readTimings() {
  return JSON.parse(readFileSync(timingsFile, 'utf8'))
}

function median(values) {
  if (values.length === 0) return 10
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** What these specs add up to; one with no timing yet counts as the median. */
export function secondsOf(specs, timings) {
  const usual = median(Object.values(timings))
  return specs.reduce((sum, spec) => sum + (timings[spec] ?? usual), 0)
}

/** `total` shards of `{ specs, seconds }`, covering every spec exactly once. */
export function planShards(specs, timings, total, api = true) {
  const fallback = median(specs.map((spec) => timings[spec]).filter((s) => typeof s === 'number'))
  const costed = specs
    .map((spec) => ({ spec, seconds: timings[spec] ?? fallback }))
    // Ties broken by name, so the plan never depends on readdir order.
    .sort((a, b) => b.seconds - a.seconds || a.spec.localeCompare(b.spec))
  const shards = Array.from({ length: total }, (_, i) => ({ specs: [], seconds: api && i + 1 === API_TESTS.shard ? API_TESTS.seconds : 0 }))
  for (const { spec, seconds } of costed) {
    const lightest = shards.reduce((best, shard) => (shard.seconds < best.seconds ? shard : best))
    lightest.specs.push(spec)
    lightest.seconds += seconds
  }
  for (const shard of shards) shard.specs.sort()
  return shards
}

// What e2e-plan.mjs decided this run does. Without it, everything.
function thisRun() {
  const file = process.env.E2E_PLAN
  return file ? JSON.parse(readFileSync(file, 'utf8')) : { all: true, api: true, specs: specsOnDisk() }
}

function main(args) {
  if (args[0] === '--api-shard') {
    console.log(thisRun().api ? API_TESTS.shard : 'none')
    return
  }
  if (args[0] === '--plan') {
    const total = Number(args[1])
    if (!Number.isInteger(total) || total < 1) usage()
    const shards = planShards(specsOnDisk(), readTimings(), total)
    shards.forEach((shard, i) => {
      console.log(`shard ${i + 1}: ~${Math.round(shard.seconds)}s, ${shard.specs.length} specs`)
      for (const spec of shard.specs) console.log(`  ${spec}`)
    })
    return
  }
  const shard = Number(args[0])
  const total = Number(args[1])
  if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total) usage()
  const { specs, api } = thisRun()
  const plan = planShards(specs, readTimings(), total, api)[shard - 1]
  console.error(`shard ${shard} of ${total}: ${plan.specs.length} specs, ~${Math.round(plan.seconds)}s estimated`)
  console.log(plan.specs.join(','))
}

function usage() {
  console.error('usage: e2e-shard.mjs <shard> <total>   |   e2e-shard.mjs --plan <total>   |   e2e-shard.mjs --api-shard')
  process.exit(2)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
