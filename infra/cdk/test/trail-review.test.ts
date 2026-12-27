import assert from 'node:assert/strict'
import { test } from 'node:test'

// Plain JavaScript, shipped to Lambda as it is; loaded as a module from here.
const rules = () => import('../trail-review/rules.mjs' as string) as Promise<any>

const HOST = '192.0.2.10'
const PROD = '111111111111'
const MANAGEMENT = '222222222222'
const role = (name: string) => ({ type: 'AssumedRole', arn: `arn:aws:sts::${PROD}:assumed-role/${name}/s`, sessionContext: { sessionIssuer: { userName: name } } })
const event = (over: Record<string, unknown> = {}) => ({
  eventTime: '2026-12-27T10:00:00Z', eventSource: 'ssm.amazonaws.com', eventName: 'SendCommand', awsRegion: 'eu-west-1',
  sourceIPAddress: '198.51.100.7', recipientAccountId: PROD, readOnly: false, userIdentity: role('OrganizationAccountAccessRole'), ...over,
})
const reasons = async (...events: unknown[]) => (await rules()).reviewEvents(events, { hostAddress: HOST, managementAccount: MANAGEMENT }).map((f: any) => f.reason)

test('an ordinary day says nothing', async () => {
  assert.deepEqual(await reasons(
    event(),
    event({ userIdentity: role('QuiroflowProd-HostRoleABC'), sourceIPAddress: HOST, eventName: 'UpdateInstanceInformation' }),
    event({ userIdentity: role('QuiroflowProd-HostRoleABC'), sourceIPAddress: 'ecr.amazonaws.com', eventSource: 'ecr.amazonaws.com', eventName: 'BatchGetImage' }),
    event({ userIdentity: { type: 'AWSService', invokedBy: 'scheduler.amazonaws.com' }, eventSource: 'sts.amazonaws.com', eventName: 'AssumeRole' }),
    event({ userIdentity: { type: 'WebIdentityUser', userName: 'repo:ColumnaQuiro@1/quiroflow@2:ref:refs/tags/v1.0.0' }, eventSource: 'sts.amazonaws.com', eventName: 'AssumeRoleWithWebIdentity' }),
    event({ userIdentity: { type: 'AssumedRole', principalId: 'AROA:x' }, eventName: 'OpenDataChannel' }),
    event({ userIdentity: { type: 'AssumedRole', accountId: MANAGEMENT, principalId: 'AROA:us' }, eventSource: 'sts.amazonaws.com', eventName: 'AssumeRole' }),
  ), [])
  const { reviewEmail } = await rules()
  assert.equal(reviewEmail({ findings: [], silent: [], names: {} }), null)
})

test('each thing worth knowing gets its line', async () => {
  const cases: [string, Record<string, unknown>][] = [
    ['Se ha tocado el propio registro de actividad', { eventSource: 'cloudtrail.amazonaws.com', eventName: 'StopLogging' }],
    ['Han cambiado usuarios, claves o permisos', { eventSource: 'iam.amazonaws.com', eventName: 'CreateAccessKey', awsRegion: 'us-east-1' }],
    ['Ha cambiado quién puede llegar al servidor o a la base de datos', { eventSource: 'ec2.amazonaws.com', eventName: 'AuthorizeSecurityGroupIngress' }],
    ['Ha cambiado la base de datos o sus copias', { eventSource: 'rds.amazonaws.com', eventName: 'ModifyDBSnapshotAttribute' }],
    ['Ha cambiado la protección de los archivos o de las copias', { eventSource: 's3.amazonaws.com', eventName: 'PutBucketPolicy' }],
    ['Se ha cambiado algo en una región que no usamos', { awsRegion: 'ap-south-1' }],
    ['Alguien ha usado el usuario principal de AWS', { userIdentity: { type: 'Root' }, eventName: 'GetCallerIdentity', readOnly: true }],
    ['Alguien que no es de los habituales ha usado AWS', { userIdentity: { type: 'IAMUser', userName: 'someone' }, readOnly: true }],
    ['Alguien que no es de los habituales ha usado AWS', { userIdentity: { type: 'WebIdentityUser', userName: 'repo:other/quiroflow:ref:refs/heads/main' } }],
    ['Alguien que no es de los habituales ha usado AWS', { userIdentity: { type: 'AssumedRole', accountId: '333333333333', principalId: 'AROA:them' }, eventSource: 'sts.amazonaws.com', eventName: 'AssumeRole' }],
    ['Las claves del servidor se han usado desde otro sitio', { userIdentity: role('QuiroflowProd-HostRoleABC'), readOnly: true }],
    ['Las claves del servidor se han usado desde otro sitio', { userIdentity: role('quiroflow-prod-app-mail'), sourceIPAddress: '2001:db8::1' }],
  ]
  for (const [reason, over] of cases) assert.deepEqual(await reasons(event(over)), [reason], JSON.stringify(over))
})

test('a call that failed changed nothing, and twenty denied ones are a search', async () => {
  const denied = event({ eventSource: 'iam.amazonaws.com', eventName: 'CreateUser', errorCode: 'AccessDenied' })
  assert.deepEqual(await reasons(...Array(19).fill(denied)), [])
  assert.deepEqual(await reasons(...Array(20).fill(denied)), ['Muchos intentos sin permiso'])
  // The host asks for this one every few minutes, and is refused by design.
  const expected = event({ userIdentity: role('QuiroflowProd-HostRoleABC'), sourceIPAddress: 'secretsmanager.amazonaws.com', eventSource: 'secretsmanager.amazonaws.com', eventName: 'DescribeSecret', errorCode: 'AccessDenied', readOnly: true })
  assert.deepEqual(await reasons(...Array(300).fill(expected)), [])
})

test('a trail that goes quiet is said first, even on a day with nothing else', async () => {
  const { silentAccounts, reviewEmail } = await rules()
  const now = Date.parse('2026-12-28T06:30:00Z')
  const silent = silentAccounts([{ id: 'a', lastDigest: now - 3_600_000 }, { id: 'b', lastDigest: now - 5 * 3_600_000 }, { id: 'c', lastDigest: null }], now)
  assert.deepEqual(silent.map((a: any) => a.id), ['b', 'c'])
  const email = reviewEmail({ findings: [], silent, names: { b: 'producción' } })
  assert.equal(email.subject, 'AWS: el registro de actividad no llega')
  assert.match(email.message, /EL REGISTRO NO LLEGA de la cuenta producción/)
})

test('repeats are one line with a count, and SNS can carry the subject', async () => {
  const { reviewEvents, reviewEmail } = await rules()
  const change = { eventSource: 'iam.amazonaws.com', eventName: 'PutRolePolicy' }
  const findings = reviewEvents([event(change), event({ ...change, eventTime: '2026-12-27T11:00:00Z' })], { hostAddress: HOST })
  assert.equal(findings.length, 1)
  assert.equal(findings[0].times, 2)
  const email = reviewEmail({ findings, silent: [], names: { [PROD]: 'producción' } })
  assert.match(email.message, /PutRolePolicy, cuenta producción, por OrganizationAccountAccessRole.*2 veces, la última el 27 dic, 12:00/)
  // SNS email subjects: ASCII, under 100 characters.
  assert.match(email.subject, /^[\x20-\x7e]{1,99}$/)
})
