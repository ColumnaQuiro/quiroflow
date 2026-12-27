import { LegacyStackSynthesizer, Stack, type StackProps, aws_cloudtrail as cloudtrail, aws_s3 as s3 } from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { NAMES, ORG } from './config'

/**
 * The record of what is done in the organization's management account, which
 * runs nothing but can enter every other account. Written to the vault account
 * like prod's own trail, and free for the same reason: management events only,
 * first copy.
 *
 * Nothing else belongs in this account, so it has no CDK bootstrap: the
 * legacy synthesizer sends this small template straight to CloudFormation.
 * Deploy BackupVaultStack first: CloudTrail checks the bucket on creation.
 */
export class ManagementTrailStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, { ...props, synthesizer: new LegacyStackSynthesizer() })

    new cloudtrail.Trail(this, 'Trail', {
      trailName: NAMES.managementTrail,
      bucket: s3.Bucket.fromBucketAttributes(this, 'VaultTrail', { bucketName: NAMES.vaultTrailBucket, account: ORG.backupsAccount, region: ORG.region }),
      isMultiRegionTrail: true,
      includeGlobalServiceEvents: true,
      enableFileValidation: true,
    })
  }
}
