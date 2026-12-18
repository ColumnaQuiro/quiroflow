import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { App } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { BackupVaultStack } from '../lib/backup-vault-stack'
import { DATABASE, HOST, ORG } from '../lib/config'
import { CRON_JOBS } from '../lib/crons'
import { ProdStack } from '../lib/prod-stack'

const CERTIFICATE = `arn:aws:acm:us-east-1:${ORG.prodAccount}:certificate/00000000-0000-0000-0000-000000000000`

function synth({ cronsEnabled = false, appCertificateArn = CERTIFICATE as string | null } = {}) {
  const app = new App()
  const prod = new ProdStack(app, 'Prod', { env: { account: ORG.prodAccount, region: ORG.region }, cronsEnabled, appCertificateArn: appCertificateArn ?? undefined })
  const vault = new BackupVaultStack(app, 'Vault', { env: { account: ORG.backupsAccount, region: ORG.region } })
  return { prod, vault, t: { prod: Template.fromStack(prod), vault: Template.fromStack(vault) } }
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
      Aliases: ['app.quiroflow.com', 'api.quiroflow.com', '*.quiroflow.com'],
      ViewerCertificate: Match.objectLike({ AcmCertificateArn: CERTIFICATE, MinimumProtocolVersion: 'TLSv1.2_2021' }),
      Origins: [Match.objectLike({ DomainName: 'origin.quiroflow.com', CustomOriginConfig: Match.objectLike({ OriginProtocolPolicy: 'https-only' }) })],
      DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
    }),
  })
  // A certificate from anywhere but us-east-1 of this account is refused at synth.
  assert.throws(() => synth({ appCertificateArn: CERTIFICATE.replace('us-east-1', 'eu-west-1') }), /us-east-1/)
  // And without one the stack still deploys, just without CloudFront.
  synth({ appCertificateArn: null }).t.prod.resourceCountIs('AWS::CloudFront::Distribution', 0)
})

test('no NAT gateway, and no Lambda anywhere', () => {
  t.prod.resourceCountIs('AWS::EC2::NatGateway', 0)
  for (const template of Object.values(t)) template.resourceCountIs('AWS::Lambda::Function', 0)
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

test('one schedule per cron job, disabled until cutover', () => {
  t.prod.resourceCountIs('AWS::Scheduler::Schedule', CRON_JOBS.length)
  t.prod.allResourcesProperties('AWS::Scheduler::Schedule', { State: 'DISABLED', ScheduleExpressionTimezone: 'UTC' })
  const enabled = synth({ cronsEnabled: true }).t.prod
  enabled.allResourcesProperties('AWS::Scheduler::Schedule', { State: 'ENABLED' })
})
