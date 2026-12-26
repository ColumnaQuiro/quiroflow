#!/usr/bin/env node
// Decides what this CI run's e2e shards do, and writes it to e2e-plan.json:
//
//   { all, api, specs, shards }
//
//   node scripts/e2e-plan.mjs <event> <base> <dir with the last pass's touches>
//
// Only a pull request runs less than everything (scripts/e2e-affected.mjs).
// The merge queue runs all of it, on exactly what is about to become main, so
// a spec this leaves out of a pull request still stands between it and main.
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { affectedBy } from './e2e-affected.mjs'
import { API_TESTS, MAX_SHARDS, readTimings, root, secondsOf, specsOnDisk } from './e2e-shard.mjs'

// A machine takes ~110s to get ready, so it is worth one more only for minutes of specs.
const SECONDS_PER_SHARD = 400

const [event, base, touches] = process.argv.slice(2)
if (!event) {
  console.error('usage: e2e-plan.mjs <event> [base] [touches]')
  process.exit(2)
}
const answer = event === 'pull_request'
  ? affectedBy(base, touches)
  : { all: true, specs: specsOnDisk(), api: true, reasons: { '*': `${event} runs everything` } }

const seconds = secondsOf(answer.specs, readTimings()) + (answer.api ? API_TESTS.seconds : 0)
const nothing = !answer.specs.length && !answer.api
const total = answer.all ? MAX_SHARDS : nothing ? 0 : Math.min(MAX_SHARDS, Math.max(1, Math.ceil(seconds / SECONDS_PER_SHARD)))
const shards = Array.from({ length: total }, (_, i) => i + 1)
const { reasons, left = 0, ...plan } = answer
writeFileSync(join(root, 'e2e-plan.json'), JSON.stringify({ ...plan, shards }))

const why = {}
for (const [spec, reason] of Object.entries(reasons)) (why[reason] ??= []).push(spec)
const lines = [
  `### ${answer.all ? 'Every browser spec' : `${answer.specs.length} of ${specsOnDisk().length} browser specs`}${answer.api ? ' and the API tests' : ''}`,
  answer.all ? `Because of: \`${reasons['*']}\`` : `On ${total} machine(s). The merge queue runs all of them.`,
  ...(answer.all ? [] : Object.entries(why).sort(([, a], [, b]) => b.length - a.length).map(([reason, specs]) => `- ${specs.length} because of \`${reason}\``)),
  ...(left ? [`- ${left} more only meet a shared piece of the interface: left to the queue`] : []),
]
console.log(lines.join('\n'))
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `shards=${JSON.stringify(shards)}\n`)
