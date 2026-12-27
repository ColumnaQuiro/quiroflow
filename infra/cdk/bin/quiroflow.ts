#!/usr/bin/env node
import { App, Tags } from 'aws-cdk-lib'
import { ORG, TAGS } from '../lib/config'
import { BackupVaultStack } from '../lib/backup-vault-stack'
import { ManagementTrailStack } from '../lib/management-trail-stack'
import { ProdStack } from '../lib/prod-stack'

const app = new App()

// Three stacks, three deploys, the vault first (README.md):
//   QuiroflowBackupVault  quiroflow-backups / eu-west-1  replication target
//   QuiroflowProd         quiroflow-prod    / eu-west-1  everything that runs, CloudFront included
//   QuiroflowManagementTrail  management account / eu-west-1  its audit trail, nothing else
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

const cronsEnabled = String(app.node.tryGetContext('cronsEnabled') ?? 'false') === 'true'
const appCertificateArn = app.node.tryGetContext('appCertificateArn') as string | undefined

new ProdStack(app, 'QuiroflowProd', {
  env: { account: ORG.prodAccount, region: ORG.region },
  description: 'QuiroFlow production: VPC, RDS PostgreSQL, app host, S3, SQS, Scheduler, CloudFront, alarms',
  terminationProtection: true,
  cronsEnabled,
  appCertificateArn: appCertificateArn || undefined,
})

for (const [key, value] of Object.entries(TAGS)) Tags.of(app).add(key, value)
