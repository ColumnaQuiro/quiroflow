import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// infra/docker/backup/db-backup.sh, the nightly pg_dump to S3, run for real
// with stand-ins for docker and the AWS CLI (infra/docker/backup/testing):
// S3 is a directory and every call is logged. What matters is the failure
// side -- a dump that dies halfway must never look like a backup.

const backupDir = resolve(__dirname, '../../infra/docker/backup')
const script = join(backupDir, 'db-backup.sh')
const TS = '20261218T033000Z'
const KEY = `db/2026/12/18/quiroflow-${TS}.dump`
const PASSWORD = 'not-a-real-password-7f3a'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'db-backup-test-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function run(env: Record<string, string> = {}) {
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: {
      PATH: `${join(backupDir, 'testing')}:${process.env.PATH}`,
      HOME: dir,
      QUIROFLOW_INFRA_ENV: join(dir, 'no-infra.env'),
      AWS_REGION: 'eu-west-1',
      BACKUPS_BUCKET: 'backups',
      DB_HOST: 'db.internal',
      DB_MASTER_SECRET_ID: 'quiroflow/prod/rds-master',
      BACKUP_TIMESTAMP: TS,
      BACKUP_LOCK_FILE: join(dir, 'lock'),
      FAKE_S3_DIR: join(dir, 's3'),
      FAKE_AWS_LOG: join(dir, 'aws.log'),
      FAKE_DOCKER_LOG: join(dir, 'docker.log'),
      FAKE_DB_SECRET: JSON.stringify({ username: 'postgres', password: PASSWORD }),
      ...env,
    },
  })
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '')
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    aws: read('aws.log'),
    docker: read('docker.log'),
    object: (key: string) => {
      const f = join(dir, 's3', 'backups', key)
      return existsSync(f) ? readFileSync(f) : null
    },
  }
}

describe('db-backup.sh', () => {
  it('streams the dump to db/YYYY/MM/DD/ with SSE, then writes its checksum and records success', () => {
    const r = run()
    expect(r.status, r.stderr).toBe(0)

    const dump = r.object(KEY)!
    expect(dump.length).toBe(2 * 1024 * 1024)
    const sha = createHash('sha256').update(dump).digest('hex')
    expect(r.object(`${KEY}.sha256`)!.toString()).toBe(`${sha}  quiroflow-${TS}.dump\n`)

    expect(r.aws).toContain(`aws s3 cp - s3://backups/${KEY} --sse AES256`)
    expect(r.aws).toContain(`aws s3 cp - s3://backups/${KEY}.sha256 --sse AES256`)
    expect(r.aws).toContain('metric DumpSucceeded 1')
    expect(r.aws).toContain(`metric DumpBytes ${dump.length}`)
    expect(r.aws).not.toContain('sns publish')
    // The sidecar is the last thing written to S3.
    const puts = r.aws.split('\n').filter(l => l.startsWith('aws s3 cp - '))
    expect(puts.at(-1)).toContain('.sha256')

    expect(JSON.parse(r.stdout.trim())).toMatchObject({ event: 'db_backup_ok', bytes: dump.length, sha256: sha })
  })

  it('dumps in custom format over TLS, and never puts the password on a command line', () => {
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(r.docker).toMatch(/postgres:17-alpine pg_dump --format=custom/)
    expect(r.docker).toContain('PGUSER=postgres PGSSLMODE=require pw_set=yes')
    expect(r.docker + r.aws + r.stdout + r.stderr).not.toContain(PASSWORD)
  })

  it('a pg_dump that dies halfway fails, leaves no checksum, and raises the alarm', () => {
    const r = run({ FAKE_DUMP_FAIL: '1' })
    expect(r.status).not.toBe(0)
    // The truncated object was uploaded (the stream cannot be taken back)...
    expect(r.object(KEY)).not.toBeNull()
    // ...but without the sidecar that marks a dump complete.
    expect(r.object(`${KEY}.sha256`)).toBeNull()
    expect(r.stderr).toContain("FAILED at step 'dump'")
    expect(r.stderr).toContain('server closed the connection')
    expect(r.aws).toContain('metric DumpSucceeded 0')
    expect(r.aws).not.toContain('metric DumpSucceeded 1')
    expect(r.aws).toContain('sns arn:aws:sns:eu-west-1:111122223333:quiroflow-prod-alarms')
  })

  it('a failed upload fails', () => {
    const r = run({ FAKE_AWS_FAIL: `s3://backups/${KEY} --sse` })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('the upload exited')
    expect(r.object(`${KEY}.sha256`)).toBeNull()
    expect(r.aws).toContain('metric DumpSucceeded 0')
  })

  it('refuses a dump smaller than a real database could be', () => {
    const r = run({ FAKE_DUMP_BYTES: '4096' })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain("FAILED at step 'size'")
    expect(r.object(`${KEY}.sha256`)).toBeNull()
  })

  it('fails when pg_restore cannot read the uploaded archive back', () => {
    const r = run({ FAKE_RESTORE_FAIL: '1' })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain("FAILED at step 'verify'")
    expect(r.object(`${KEY}.sha256`)).toBeNull()
    expect(r.aws).toContain('metric DumpSucceeded 0')
  })

  it('still exits non-zero when the alert itself cannot be sent', () => {
    const r = run({ FAKE_DUMP_FAIL: '1', FAKE_AWS_FAIL: 'sns publish' })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('could not publish the alert')
  })

  it('fails before dumping anything when the database secret has no password', () => {
    const r = run({ FAKE_DB_SECRET: JSON.stringify({ username: 'postgres' }) })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain("FAILED at step 'credentials'")
    expect(r.docker).not.toContain('pg_dump')
  })

  it('sends to an explicit topic, or to none', () => {
    const explicit = run({ FAKE_DUMP_FAIL: '1', BACKUP_ALERT_TOPIC_ARN: 'arn:aws:sns:eu-west-1:1:other' })
    expect(explicit.aws).toContain('sns arn:aws:sns:eu-west-1:1:other')
    rmSync(join(dir, 'aws.log'), { force: true })
    const none = run({ FAKE_DUMP_FAIL: '1', BACKUP_ALERT_TOPIC_ARN: 'none' })
    expect(none.status).not.toBe(0)
    expect(none.aws).not.toContain('sns')
  })
})
