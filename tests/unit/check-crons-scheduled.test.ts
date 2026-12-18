// check-crons-scheduled.mjs in its EventBridge mode (CRON_SCHEDULER=eventbridge),
// run for real against a stand-in `aws` on PATH that answers from a fixture.
// The pg_cron mode needs a database and is exercised by every deploy.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

function cronRoutes(dir = 'server/api'): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) found.push(...cronRoutes(full))
    else if (entry.endsWith('-cron.post.ts')) found.push(`/${full.replace(/^server\//, '').replace(/\.post\.ts$/, '')}`)
  }
  return found
}

const bin = mkdtempSync(join(tmpdir(), 'fake-aws-'))
afterAll(() => rmSync(bin, { recursive: true, force: true }))

// Answers `scheduler list-schedules` and `scheduler get-schedule --name N`
// from FAKE_SCHEDULES ([{ name, state, input }]); FAKE_AWS_FAIL makes it fail
// the way an expired token does.
writeFileSync(
  join(bin, 'aws'),
  `#!/usr/bin/env node
const args = process.argv.slice(2)
if (process.env.FAKE_AWS_FAIL) { process.stderr.write('An error occurred (ExpiredTokenException)\\n'); process.exit(254) }
const schedules = JSON.parse(process.env.FAKE_SCHEDULES || '[]')
if (args[0] !== 'scheduler' || args[args.indexOf('--group-name') + 1] !== 'quiroflow-prod') process.exit(2)
if (args[1] === 'list-schedules') {
  console.log(JSON.stringify({ Schedules: schedules.map((s) => ({ Name: s.name, State: s.state })) }))
} else if (args[1] === 'get-schedule') {
  const s = schedules.find((x) => x.name === args[args.indexOf('--name') + 1])
  console.log(JSON.stringify({ Name: s.name, State: s.state, Target: { Input: s.input } }))
} else process.exit(2)
`,
)
chmodSync(join(bin, 'aws'), 0o755)

function run(schedules: { name: string; state: string; input: string }[], extra: Record<string, string> = {}) {
  try {
    const stdout = execFileSync('node', ['scripts/check-crons-scheduled.mjs'], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        CRON_SCHEDULER: 'eventbridge',
        FAKE_SCHEDULES: JSON.stringify(schedules),
        DB_URL: '',
        SUPABASE_DB_URL: '',
        ...extra,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, out: stdout }
  } catch (err) {
    const e = err as { status: number; stdout: string; stderr: string }
    return { code: e.status, out: `${e.stdout}${e.stderr}` }
  }
}

const routes = cronRoutes()
const all = routes.map((path, i) => ({
  name: `job-${i}`,
  state: 'ENABLED',
  input: JSON.stringify({ kind: 'cron', job: `job-${i}`, path }),
}))

describe('check:crons-scheduled with CRON_SCHEDULER=eventbridge', () => {
  it('passes when every endpoint has an enabled schedule, with no database URL at all', () => {
    expect(routes.length).toBeGreaterThan(10)
    const r = run(all)
    expect(r.code).toBe(0)
    expect(r.out).toContain(`${routes.length} cron endpoints, all scheduled in EventBridge group quiroflow-prod.`)
  })

  it('names a schedule that exists but is disabled, as before cutover', () => {
    const r = run(all.map((s, i) => (i === 0 ? { ...s, state: 'DISABLED' } : s)))
    expect(r.code).toBe(1)
    expect(r.out).toContain('schedule job-0 exists but is DISABLED')
  })

  it('fails on an endpoint nothing schedules, ignoring schedules that are not cron ticks', () => {
    const r = run([...all.slice(1), { name: 'other', state: 'ENABLED', input: 'not json' }])
    expect(r.code).toBe(1)
    expect(r.out).toContain(`nothing calls ${routes[0]}`)
  })

  it('never reads an AWS error as "nothing scheduled"', () => {
    const r = run(all, { FAKE_AWS_FAIL: '1' })
    expect(r.code).toBe(1)
    expect(r.out).toContain('Could not read the EventBridge schedules in group quiroflow-prod.')
    expect(r.out).toContain('ExpiredTokenException')
  })

  it('refuses a scheduler it does not know', () => {
    const r = run(all, { CRON_SCHEDULER: 'eventbrige' })
    expect(r.code).toBe(1)
    expect(r.out).toContain('CRON_SCHEDULER must be pg_cron or eventbridge')
  })
})
