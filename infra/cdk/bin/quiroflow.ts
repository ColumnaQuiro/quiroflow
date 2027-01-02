#!/usr/bin/env node
import { App, Tags } from 'aws-cdk-lib'
import { ORG, TAGS } from '../lib/config'
import { BackupVaultStack } from '../lib/backup-vault-stack'
import { EmailStack } from '../lib/email-stack'
import { ManagementTrailStack } from '../lib/management-trail-stack'
import { TrailReviewStack } from '../lib/trail-review-stack'
import { ProdStack } from '../lib/prod-stack'

const app = new App()

// Five stacks, five deploys, the vault first (README.md):
//   QuiroflowBackupVault  quiroflow-backups / eu-west-1  replication target
//   QuiroflowProd         quiroflow-prod    / eu-west-1  everything that runs, CloudFront included
//   QuiroflowEmail        quiroflow-prod    / eu-west-1  SES's delivery events, on their way to the app
//   QuiroflowManagementTrail  management account / eu-west-1  its audit trail, nothing else
//   QuiroflowTrailReview  quiroflow-backups / eu-west-1  the daily look at both trails
new BackupVaultStack(app, 'QuiroflowBackupVault', {
  env: { account: ORG.backupsAccount, region: ORG.region },
  description: 'QuiroFlow backup vault: Object-Locked copies of prod backups and files',
  terminationProtection: true,
})

new ManagementTrailStack(app, 'QuiroflowManagementTrail', {
  env: { account: ORG.managementAccount, region: ORG.region },
  description: 'QuiroFlow management account: audit trail, kept in the backups account',
  terminationProtection: true,
})

new TrailReviewStack(app, 'QuiroflowTrailReview', {
  env: { account: ORG.backupsAccount, region: ORG.region },
  description: 'QuiroFlow: daily review of the audit trails, emails only what stands out',
})

const cronsEnabled = String(app.node.tryGetContext('cronsEnabled') ?? 'false') === 'true'
const appCertificateArn = app.node.tryGetContext('appCertificateArn') as string | undefined

new ProdStack(app, 'QuiroflowProd', {
  env: { account: ORG.prodAccount, region: ORG.region },
  description: 'QuiroFlow production: VPC, RDS PostgreSQL, app host, S3, SQS, Scheduler, CloudFront, alarms',
  terminationProtection: true,
  cronsEnabled,
  appCertificateArn: appCertificateArn || undefined,
})

new EmailStack(app, 'QuiroflowEmail', {
  env: { account: ORG.prodAccount, region: ORG.region },
  description: 'QuiroFlow: SES configuration set, and its delivery events posted to the app',
})

for (const [key, value] of Object.entries(TAGS)) Tags.of(app).add(key, value)
