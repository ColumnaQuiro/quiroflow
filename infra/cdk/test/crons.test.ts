import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { CRON_JOBS, toEventBridgeCron } from '../lib/crons'

const SERVER_API = join(__dirname, '..', '..', '..', 'server', 'api')

/** Every `*-cron.post.ts` under server/api, as the path a schedule POSTs. */
function cronEndpoints(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return cronEndpoints(full)
    if (!entry.endsWith('-cron.post.ts')) return []
    return [`/api/${relative(SERVER_API, full).replace(/\.post\.ts$/, '')}`]
  })
}

test('every cron endpoint in server/api has a schedule, and every schedule an endpoint', () => {
  // The lead-sequence-cron failure in CLAUDE.md, the other way round: an
  // endpoint that nothing calls looks exactly like one with nothing to do.
  const endpoints = new Set(cronEndpoints(SERVER_API))
  const scheduled = new Set<string>(CRON_JOBS.map((j) => j.path))
  assert.deepEqual([...endpoints].filter((e) => !scheduled.has(e)), [], 'endpoints with no schedule')
  assert.deepEqual([...scheduled].filter((s) => !endpoints.has(s)), [], 'schedules for endpoints that do not exist')
})

test('schedule names are unique and fit EventBridge Scheduler (64 chars)', () => {
  const names = CRON_JOBS.map((j) => j.name)
  assert.equal(new Set(names).size, names.length)
  for (const n of names) assert.match(n, /^[0-9a-zA-Z-_.]{1,64}$/)
})

test('Unix cron becomes EventBridge cron', () => {
  assert.equal(toEventBridgeCron('* * * * *'), 'cron(* * * * ? *)')
  assert.equal(toEventBridgeCron('*/15 * * * *'), 'cron(0/15 * * * ? *)')
  assert.equal(toEventBridgeCron('2,17,32,47 * * * *'), 'cron(2,17,32,47 * * * ? *)')
  assert.equal(toEventBridgeCron('30 4 * * *'), 'cron(30 4 * * ? *)')
  assert.equal(toEventBridgeCron('15 * 1 * *'), 'cron(15 * 1 * ? *)')
  // Day of week: Unix 0 (Sunday) is EventBridge 1, Unix 1-5 are 2-6.
  assert.equal(toEventBridgeCron('0 9 * * 0'), 'cron(0 9 ? * 1 *)')
  assert.equal(toEventBridgeCron('0 9 * * 1-5'), 'cron(0 9 ? * 2-6 *)')
})

test('cron it cannot express exactly is refused, not approximated', () => {
  assert.throws(() => toEventBridgeCron('0 9 1 * 1'), /both day-of-month and day-of-week/)
  assert.throws(() => toEventBridgeCron('@daily'), /five cron fields/)
  assert.throws(() => toEventBridgeCron('0 9 * JAN *'), /Unsupported/)
})
