import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { BackupVaultStack } from '../lib/backup-vault-stack'
import { EmailStack } from '../lib/email-stack'
import { ManagementTrailStack } from '../lib/management-trail-stack'
import { ACCESS_LOGS, DATABASE, HOST, NAMES, ORG } from '../lib/config'
import { CRON_JOBS } from '../lib/crons'
import { ProdStack } from '../lib/prod-stack'
import { TrailReviewStack } from '../lib/trail-review-stack'

const CERTIFICATE = `arn:aws:acm:us-east-1:${ORG.prodAccount}:certificate/00000000-0000-0000-0000-000000000000`

function synth({ cronsEnabled = false, appCertificateArn = CERTIFICATE as string | null } = {}) {
  const app = new App()
  const prod = new ProdStack(app, 'Prod', { env: { account: ORG.prodAccount, region: ORG.region }, cronsEnabled, appCertificateArn: appCertificateArn ?? undefined })
  const vault = new BackupVaultStack(app, 'Vault', { env: { account: ORG.backupsAccount, region: ORG.region } })
  const management = new ManagementTrailStack(app, 'Management', { env: { account: ORG.managementAccount, region: ORG.region } })
  const review = new TrailReviewStack(app, 'Review', { env: { account: ORG.backupsAccount, region: ORG.region } })
  const email = new EmailStack(app, 'Email', { env: { account: ORG.prodAccount, region: ORG.region } })
  return { prod, vault, t: { email: Template.fromStack(email), prod: Template.fromStack(prod), vault: Template.fromStack(vault), management: Template.fromStack(management), review: Template.fromStack(review) } }
}

const { prod, vault, t } = synth()

test('both stacks are in eu-west-1, each in its own account', () => {
  assert.equal(prod.region, 'eu-west-1')
  assert.equal(prod.account, '353744712717')
  assert.equal(vault.region, 'eu-west-1')
  assert.equal(vault.account, '901869887818')
})

test('CloudFront serves the app and clinic subdomains over HTTPS to an HTTPS origin, with a us-east-1 certificate', () => {
  t.prod.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({
      Aliases: ['app.quiroflow.com', 'api.quiroflow.com', '*.quiroflow.com', '*.app.quiroflow.com'],
      ViewerCertificate: Match.objectLike({ AcmCertificateArn: CERTIFICATE, MinimumProtocolVersion: 'TLSv1.2_2021' }),
      Origins: [Match.objectLike({
        DomainName: 'origin.quiroflow.com',
        // A reference CloudFormation resolves, never the value.
        OriginCustomHeaders: [{ HeaderName: 'X-Origin-Verify', HeaderValue: '{{resolve:secretsmanager:quiroflow/prod/app-env:SecretString:ORIGIN_VERIFY::}}' }],
        CustomOriginConfig: Match.objectLike({ OriginProtocolPolicy: 'https-only' }),
      })],
      DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
    }),
  })
  // A certificate from anywhere but us-east-1 of this account is refused at synth.
  assert.throws(() => synth({ appCertificateArn: CERTIFICATE.replace('us-east-1', 'eu-west-1') }), /us-east-1/)
  // And without one the stack still deploys, just without CloudFront.
  synth({ appCertificateArn: null }).t.prod.resourceCountIs('AWS::CloudFront::Distribution', 0)
})

test('no NAT gateway, and no Lambda but the trail review', () => {
  t.prod.resourceCountIs('AWS::EC2::NatGateway', 0)
  for (const [name, template] of Object.entries(t)) template.resourceCountIs('AWS::Lambda::Function', name === 'review' ? 1 : 0)
})

test('database is a single-AZ, encrypted, private db.t4g.small that cannot be deleted by accident', () => {
  t.prod.hasResourceProperties('AWS::RDS::DBInstance', {
    DBInstanceClass: 'db.t4g.small',
    Engine: 'postgres',
    MultiAZ: false,
    StorageEncrypted: true,
    PubliclyAccessible: false,
    DeletionProtection: true,
    BackupRetentionPeriod: 7,
  })
  t.prod.hasResource('AWS::RDS::DBInstance', { DeletionPolicy: 'Snapshot', UpdateReplacePolicy: 'Snapshot' })
})

test('every extension the migrations create is allowed, and pg_cron is preloaded', () => {
  const dir = join(__dirname, '..', '..', '..', 'supabase', 'migrations')
  const created = new Set<string>()
  for (const file of readdirSync(dir)) {
    for (const m of readFileSync(join(dir, file), 'utf8').matchAll(/create extension (?:if not exists )?"?([a-z0-9_-]+)"?/gi)) created.add(m[1]!.toLowerCase())
  }
  // pg_net is the one RDS does not have; the worker replaces it.
  created.delete('pg_net')
  const allowed = new Set<string>(DATABASE.allowedExtensions)
  assert.deepEqual([...created].filter((e) => !allowed.has(e)), [])
  t.prod.hasResourceProperties('AWS::RDS::DBParameterGroup', {
    Parameters: Match.objectLike({
      'shared_preload_libraries': Match.stringLikeRegexp('pg_cron'),
      'rds.logical_replication': '1',
      'rds.allowed_extensions': DATABASE.allowedExtensions.join(','),
    }),
  })
})

test('the host is a t4g.small with IMDSv2, reachable on 443 only from CloudFront and never on 22', () => {
  t.prod.hasResourceProperties('AWS::EC2::Instance', {
    InstanceType: 't4g.small',
    ImageId: HOST.amiId,
    // Hop limit 2 so the containers, behind Docker's bridge, get credentials.
    MetadataOptions: { HttpTokens: 'required', HttpPutResponseHopLimit: 2 },
  })
  // Rules end up inline on the group or as separate resources, depending on
  // how CDK resolved the peer; both count.
  const ingress = [
    ...Object.values(t.prod.findResources('AWS::EC2::SecurityGroup')).flatMap(
      (g) => (g.Properties.SecurityGroupIngress ?? []) as Array<Record<string, unknown>>,
    ),
    ...Object.values(t.prod.findResources('AWS::EC2::SecurityGroupIngress')).map((r) => r.Properties as Record<string, unknown>),
  ]
  assert.ok(!ingress.some((r) => r.FromPort === 22), 'port 22 must stay closed')
  const https = ingress.filter((r) => r.FromPort === 443)
  assert.deepEqual(https.map((r) => r.SourcePrefixListId), [HOST.cloudFrontPrefixList])
})

test('buckets block public access and refuse plain HTTP', () => {
  for (const template of [t.prod, t.vault]) {
    const buckets = template.findResources('AWS::S3::Bucket')
    for (const bucket of Object.values(buckets)) {
      assert.deepEqual(bucket.Properties.PublicAccessBlockConfiguration, {
        BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
      })
      assert.ok(bucket.Properties.BucketEncryption)
    }
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } })]) },
    })
  }
  t.vault.hasResourceProperties('AWS::S3::Bucket', {
    ObjectLockEnabled: true,
    ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'GOVERNANCE', Days: 35 } } },
  })
})

test('access logs are gone after 30 days, and only their delivery can write them', () => {
  const [[id, bucket]] = Object.entries(t.prod.findResources('AWS::S3::Bucket', { Properties: { BucketName: NAMES.accessLogsBucket } })) as [[string, any]]
  assert.equal(bucket.Properties.VersioningConfiguration, undefined, 'an old version would outlive the 30 days')
  assert.equal(bucket.Properties.ReplicationConfiguration, undefined)
  assert.equal(bucket.Properties.LifecycleConfiguration.Rules[0].ExpirationInDays, 30)
  t.prod.hasResourceProperties('AWS::S3::BucketPolicy', {
    Bucket: { Ref: id },
    PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
      Effect: 'Allow',
      Principal: { Service: 'delivery.logs.amazonaws.com' },
      Action: 's3:PutObject',
      Condition: Match.objectLike({ StringEquals: Match.objectLike({ 'aws:SourceAccount': ORG.prodAccount }) }),
    })]) },
  })
  // Not the host, not a release.
  assert.ok(!JSON.stringify(t.prod.findResources('AWS::IAM::Policy')).includes(id))
})

test('access logs leave out what can name a patient or open a session', () => {
  for (const field of ['cs-uri-query', 'cs-uri-stem', 'cs(Referer)', 'cs(Cookie)']) {
    assert.ok(!(ACCESS_LOGS.fields as readonly string[]).includes(field), field)
  }
})

test('one schedule per cron job, disabled until cutover', () => {
  t.prod.resourceCountIs('AWS::Scheduler::Schedule', CRON_JOBS.length)
  t.prod.allResourcesProperties('AWS::Scheduler::Schedule', { State: 'DISABLED', ScheduleExpressionTimezone: 'UTC' })
  const enabled = synth({ cronsEnabled: true }).t.prod
  enabled.allResourcesProperties('AWS::Scheduler::Schedule', { State: 'ENABLED' })
})

test('a release can deploy and tunnel to the database, and nothing more', () => {
  // The tunnel document forwards to the database and nowhere else...
  t.prod.hasResourceProperties('AWS::SSM::Document', {
    Name: 'quiroflow-db-tunnel',
    DocumentType: 'Session',
    Content: Match.objectLike({
      sessionType: 'Port',
      properties: Match.objectLike({
        type: 'LocalPortForwarding',
        host: { 'Fn::GetAtt': [Match.stringLikeRegexp('^Database'), 'Endpoint.Address'] },
      }),
    }),
  })
  // ...and the deploy role may start that session only, never a shell.
  const statements = Object.values(t.prod.findResources('AWS::IAM::Policy'))
    .filter((p) => JSON.stringify(p).includes('GitHubDeployRole'))
    .flatMap((p) => p.Properties.PolicyDocument.Statement)
  const sessions = statements.filter((s) => [s.Action].flat().includes('ssm:StartSession'))
  assert.equal(sessions.length, 1)
  assert.deepEqual(sessions[0].Condition, { BoolIfExists: { 'ssm:SessionDocumentAccessCheck': 'true' } })
  assert.match(JSON.stringify(sessions[0].Resource), /document\/",\{"Ref":"DbTunnelDocument/)
  // Schedules: read, never written.
  const scheduler = statements.flatMap((s) => [s.Action].flat()).filter((a) => a.startsWith('scheduler:'))
  assert.deepEqual(scheduler.sort(), ['scheduler:GetSchedule', 'scheduler:ListSchedules'])
  // The workflow finds the host through the parameter the host reads.
  const parameter = Object.values(t.prod.findResources('AWS::SSM::Parameter'))[0]
  assert.match(JSON.stringify(parameter.Properties.Value), /HOST_INSTANCE_ID/)
})

test('the nightly dump can report its failure, and a missing one raises an alarm', () => {
  t.prod.hasResourceProperties('AWS::CloudWatch::Alarm', {
    Namespace: 'QuiroFlow/Backups',
    MetricName: 'DumpSucceeded',
    Statistic: 'Sum',
    Period: 21600,
    EvaluationPeriods: 5,
    Threshold: 1,
    ComparisonOperator: 'LessThanThreshold',
    TreatMissingData: 'breaching',
  })
  const hostPolicy = Object.values(t.prod.findResources('AWS::IAM::Policy')).find((p) => JSON.stringify(p).includes('HostRole'))
  assert.match(JSON.stringify(hostPolicy), /"Action":"sns:Publish","Effect":"Allow","Resource":\{"Ref":"AlarmTopic/)
})

test('deploy.sh pins the release image, installs the backup timer and waits for a healthy app', async () => {
  const { hostUserData } = await import('../lib/host-bootstrap')
  const script = hostUserData()
  assert.match(script, /if \[ -f release\.env \]; then env_files\+=\(--env-file release\.env\); fi/)
  assert.match(script, /bash backup\/install\.sh/)
  assert.match(script, /State\.Health\.Status/)
})

test('the vault names prod as an account narrowed to the replication role, so it deploys before the role exists', () => {
  const app = new App()
  const vault = new BackupVaultStack(app, 'VaultPrincipalTest', {
    env: { account: ORG.backupsAccount, region: ORG.region },
  })
  const policies = Template.fromStack(vault).findResources('AWS::S3::BucketPolicy')
  const statements = Object.values(policies)
    .flatMap((p: any) => p.Properties.PolicyDocument.Statement as any[])
    .filter((s) => String(s.Sid ?? '').startsWith('ReplicationFromProd'))
  assert.equal(statements.length, 4)
  for (const s of statements) {
    assert.ok(!JSON.stringify(s.Principal).includes(':role/'), 'a role principal is refused until the role exists')
    assert.deepEqual(s.Condition, {
      ArnEquals: { 'aws:PrincipalArn': `arn:aws:iam::${ORG.prodAccount}:role/quiroflow-prod-s3-replication` },
    })
  }
})

test('the deploy role trusts the immutable GitHub subject this repository signs with, for main and tags only', () => {
  const role = Object.values(t.prod.findResources('AWS::IAM::Role'))
    .find((r) => r.Properties.RoleName === 'quiroflow-prod-github-deploy')
  assert.ok(role, 'the deploy role exists')
  const subjects = role.Properties.AssumeRolePolicyDocument.Statement[0].Condition.StringLike['token.actions.githubusercontent.com:sub']
  assert.deepEqual([...subjects].sort(), [
    'repo:ColumnaQuiro/quiroflow:ref:refs/heads/main',
    'repo:ColumnaQuiro/quiroflow:ref:refs/tags/*',
    'repo:ColumnaQuiro@124619784/quiroflow@1338573834:ref:refs/heads/main',
    'repo:ColumnaQuiro@124619784/quiroflow@1338573834:ref:refs/tags/*',
  ])
})

test('deploy.sh exports the release pin after infra.env, so compose runs the release image and not :latest', async () => {
  const { hostUserData } = await import('../lib/host-bootstrap')
  const script = hostUserData()
  const infra = script.indexOf('source ./infra.env')
  const pin = script.indexOf('source ./release.env')
  const up = script.indexOf('compose up -d')
  assert.ok(infra > 0 && pin > infra && up > pin, 'release.env is exported after infra.env and before compose up')
  // A plain sync skips a file of the same size, and one release's pin is as
  // long as the next one's: v1.164.0 and v1.165.0 never reached the host.
  assert.match(script, /aws s3 sync "s3:\/\/\$DEPLOY_BUCKET\/compose\/" \. .*--exact-timestamps/)
  // Realtime is not root, so the CA bundle it verifies RDS with stays readable.
  const ca = script.indexOf('chmod 644 rds-ca-global.pem')
  assert.ok(ca > script.indexOf('aws s3 sync') && ca < up, 'the CA bundle is made readable after the sync and before compose up')
})

test('the replication role may read prod versions and write them into both vault buckets', () => {
  const actions = Object.values(t.prod.findResources('AWS::IAM::Policy'))
    .filter((p) => JSON.stringify(p.Properties.Roles).includes('ReplicationRole'))
    .flatMap((p) => p.Properties.PolicyDocument.Statement)
  const allowed = (action: string, resource: string) => actions.some((s) =>
    [s.Action].flat().includes(action) && JSON.stringify(s.Resource).includes(resource))
  for (const a of ['s3:GetReplicationConfiguration', 's3:ListBucket']) assert.ok(allowed(a, 'StorageBucket') && allowed(a, 'BackupsBucket'), a)
  for (const a of ['s3:GetObjectVersionForReplication', 's3:GetObjectVersionAcl', 's3:GetObjectVersionTagging', 's3:GetObjectRetention']) {
    assert.ok(allowed(a, 'StorageBucket') && allowed(a, 'BackupsBucket'), a)
  }
  for (const a of ['s3:ReplicateObject', 's3:ObjectOwnerOverrideToBucketOwner']) {
    assert.ok(allowed(a, `quiroflow-vault-storage-${ORG.backupsAccount}/*`) && allowed(a, `quiroflow-vault-backups-${ORG.backupsAccount}/*`), a)
  }
})

test('prod cannot erase its own audit trail: it is written to a locked bucket in the backups account', () => {
  t.prod.hasResourceProperties('AWS::CloudTrail::Trail', {
    TrailName: 'quiroflow-prod',
    S3BucketName: 'quiroflow-vault-trail-901869887818',
    IsMultiRegionTrail: true,
    IncludeGlobalServiceEvents: true,
    EnableLogFileValidation: true,
    IsLogging: true,
    // No data events: those are billed.
    EventSelectors: [],
  })
  t.vault.hasResourceProperties('AWS::S3::Bucket', { BucketName: 'quiroflow-vault-trail-901869887818', ObjectLockEnabled: true })
  const writers = Object.values(t.vault.findResources('AWS::S3::BucketPolicy'))
    .flatMap((p: any) => p.Properties.PolicyDocument.Statement as any[])
    .filter((s) => s.Principal?.Service === 'cloudtrail.amazonaws.com')
  const prodTrail = 'arn:aws:cloudtrail:eu-west-1:353744712717:trail/quiroflow-prod'
  const managementTrail = 'arn:aws:cloudtrail:eu-west-1:881777829440:trail/quiroflow-management'
  const sources = Object.fromEntries(writers.map((s) => [s.Sid, s.Condition.StringEquals['aws:SourceArn']]))
  assert.deepEqual(sources, { CloudTrailAclCheck: [prodTrail, managementTrail], CloudTrailWrite: prodTrail, CloudTrailWriteManagement: managementTrail })
  // Each trail writes under its own account's prefix only.
  for (const [sid, account] of [['CloudTrailWrite', '353744712717'], ['CloudTrailWriteManagement', '881777829440']]) {
    assert.match(JSON.stringify(writers.find((s) => s.Sid === sid).Resource), new RegExp(`/AWSLogs/${account}/\\*`))
  }
})

test('the management account holds its audit trail and nothing else', () => {
  t.management.hasResourceProperties('AWS::CloudTrail::Trail', {
    TrailName: 'quiroflow-management',
    S3BucketName: 'quiroflow-vault-trail-901869887818',
    IsMultiRegionTrail: true,
    EnableLogFileValidation: true,
    IsLogging: true,
    EventSelectors: [],
  })
  assert.equal(Object.keys(t.management.toJSON().Resources).length, 1)
  // Not bootstrapped, so the template must not ask for a bootstrap version.
  assert.equal(t.management.toJSON().Parameters?.BootstrapVersion, undefined)
})

test('the audit trails are reviewed every day, by something that can only read them and say so', () => {
  t.review.hasResourceProperties('AWS::Scheduler::Schedule', { ScheduleExpression: 'cron(30 6 * * ? *)', State: 'ENABLED' })
  t.review.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'hola@quiroflow.com' })
  // It failed, and it did not run: a review that stopped looks like a quiet day.
  t.review.resourceCountIs('AWS::CloudWatch::Alarm', 2)
  t.review.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'Invocations', TreatMissingData: 'breaching' })
  const actions = Object.values(t.review.findResources('AWS::IAM::Policy'))
    .flatMap((p: any) => p.Properties.PolicyDocument.Statement as any[])
    .flatMap((s) => s.Action)
  assert.deepEqual([...new Set(actions)].sort(), ['lambda:InvokeFunction', 's3:GetObject', 's3:ListBucket', 'sns:Publish'])
})

test("the app's own role can send email and nothing else, and only the host may assume it", () => {
  const [id, role] = Object.entries(t.prod.findResources('AWS::IAM::Role')).find(([, r]) => r.Properties.RoleName === 'quiroflow-prod-app-mail')!
  assert.match(JSON.stringify(role.Properties.AssumeRolePolicyDocument), /HostRole/)
  const policies = Object.values(t.prod.findResources('AWS::IAM::Policy')).filter((p) => p.Properties.Roles.some((r: { Ref: string }) => r.Ref === id))
  assert.deepEqual(policies.flatMap((p) => p.Properties.PolicyDocument.Statement).flatMap((s) => s.Action), ['ses:SendEmail', 'ses:SendRawEmail'])
})

test('SES reports to the app over HTTPS, and stops mailing addresses that bounced or complained', () => {
  t.email.hasResourceProperties('AWS::SES::ConfigurationSet', {
    Name: NAMES.sesConfigurationSet,
    SuppressionOptions: { SuppressedReasons: ['BOUNCE', 'COMPLAINT'] },
  })
  t.email.hasResourceProperties('AWS::SES::ConfigurationSetEventDestination', {
    EventDestination: Match.objectLike({
      Enabled: true,
      MatchingEventTypes: ['delivery', 'open', 'click', 'bounce', 'complaint', 'reject'],
    }),
  })
  // The webhook takes only signature version 2, and needs SNS's own envelope.
  t.email.hasResourceProperties('AWS::SNS::Topic', { TopicName: NAMES.sesEventsTopic, SignatureVersion: '2' })
  const [subscription] = Object.values(t.email.findResources('AWS::SNS::Subscription'))
  assert.equal(subscription!.Properties.Endpoint, 'https://app.quiroflow.com/api/webhooks/ses')
  assert.equal(subscription!.Properties.Protocol, 'https')
  assert.ok(!subscription!.Properties.RawMessageDelivery)
  // Only SES, for this configuration set, may publish.
  t.email.hasResourceProperties('AWS::SNS::TopicPolicy', {
    PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
      Effect: 'Allow',
      Action: 'sns:Publish',
      Principal: { Service: 'ses.amazonaws.com' },
      Condition: { StringEquals: Match.objectLike({ 'AWS:SourceAccount': ORG.prodAccount }) },
    })]) },
  })
})
