import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  aws_iam as iam,
  aws_s3 as s3,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { NAMES, ORG } from './config'

/**
 * The copy prod cannot destroy, in the quiroflow-backups account (same
 * Region: same-region replication, no data leaves eu-west-1).
 *
 * S3 replication copies every new object from prod's backups and storage
 * buckets here, owned by this account. Deletions in prod are not replicated,
 * and Object Lock (governance, 35 days) stops anyone short of this account's
 * administrators removing a copy early -- including someone holding prod's
 * credentials, which is the case this exists for.
 *
 * Deploy this before ProdStack: S3 refuses a replication rule whose
 * destination bucket does not exist yet.
 */
export class BackupVaultStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props)

    const replicationRoleArn = `arn:aws:iam::${ORG.prodAccount}:role/${NAMES.replicationRole}`

    // S3 refuses a bucket policy that names a role which does not exist yet
    // ("Invalid principal in policy"), and this stack is deployed BEFORE prod
    // creates that role. So the principal is prod's account, narrowed to the
    // one role by aws:PrincipalArn, which S3 accepts whether or not the role
    // exists. The role still needs its own IAM permissions in prod.
    const onlyTheReplicationRole = { ArnEquals: { 'aws:PrincipalArn': replicationRoleArn } }

    const vault = (id: string, bucketName: string, lifecycleRules: s3.LifecycleRule[]) => {
      const bucket = new s3.Bucket(this, id, {
        bucketName,
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        encryption: s3.BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        minimumTLSVersion: 1.2,
        objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
        versioned: true,
        objectLockDefaultRetention: s3.ObjectLockRetention.governance(Duration.days(35)),
        lifecycleRules,
        removalPolicy: RemovalPolicy.RETAIN,
      })
      bucket.addToResourcePolicy(
        new iam.PolicyStatement({
          sid: 'ReplicationFromProd',
          principals: [new iam.AccountPrincipal(ORG.prodAccount)],
          conditions: onlyTheReplicationRole,
          actions: ['s3:ReplicateObject', 's3:ReplicateDelete', 's3:ReplicateTags', 's3:ObjectOwnerOverrideToBucketOwner'],
          resources: [bucket.arnForObjects('*')],
        }),
      )
      bucket.addToResourcePolicy(
        new iam.PolicyStatement({
          sid: 'ReplicationFromProdBucket',
          principals: [new iam.AccountPrincipal(ORG.prodAccount)],
          conditions: onlyTheReplicationRole,
          actions: ['s3:GetBucketVersioning', 's3:PutBucketVersioning', 's3:List*'],
          resources: [bucket.bucketArn],
        }),
      )
      return bucket
    }

    const backups = vault('VaultBackups', NAMES.vaultBackupsBucket, [
      // Database dumps: 90 days here against 35 in prod and 7 in RDS.
      { id: 'keep-90-days', expiration: Duration.days(90), noncurrentVersionExpiration: Duration.days(1) },
    ])
    const storage = vault('VaultStorage', NAMES.vaultStorageBucket, [
      // Files are kept as long as prod has them; a replaced or deleted file's
      // older copy stays here 90 days.
      { id: 'old-versions', noncurrentVersionExpiration: Duration.days(90) },
    ])

    // CloudTrail from prod (ProdStack) and from the management account
    // (ManagementTrailStack): who did what there, where whoever did it cannot
    // erase it. Only those two trails may write, each under its own account.
    const trails = [
      { sid: '', account: ORG.prodAccount, name: NAMES.trail },
      { sid: 'Management', account: ORG.managementAccount, name: NAMES.managementTrail },
    ].map((t) => ({ ...t, arn: `arn:aws:cloudtrail:${ORG.region}:${t.account}:trail/${t.name}` }))
    const trail = new s3.Bucket(this, 'VaultTrail', {
      bucketName: NAMES.vaultTrailBucket,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: true,
      objectLockDefaultRetention: s3.ObjectLockRetention.governance(Duration.days(90)),
      lifecycleRules: [{ id: 'keep-400-days', expiration: Duration.days(400), noncurrentVersionExpiration: Duration.days(1) }],
      removalPolicy: RemovalPolicy.RETAIN,
    })
    const cloudTrail = new iam.ServicePrincipal('cloudtrail.amazonaws.com')
    trail.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudTrailAclCheck',
        principals: [cloudTrail],
        actions: ['s3:GetBucketAcl'],
        resources: [trail.bucketArn],
        conditions: { StringEquals: { 'aws:SourceArn': trails.map((t) => t.arn) } },
      }),
    )
    for (const { sid, account, arn } of trails) {
      trail.addToResourcePolicy(
        new iam.PolicyStatement({
          sid: `CloudTrailWrite${sid}`,
          principals: [cloudTrail],
          actions: ['s3:PutObject'],
          resources: [trail.arnForObjects(`AWSLogs/${account}/*`)],
          conditions: { StringEquals: { 'aws:SourceArn': arn, 's3:x-amz-acl': 'bucket-owner-full-control' } },
        }),
      )
    }

    new CfnOutput(this, 'VaultBackupsBucket', { value: backups.bucketName })
    new CfnOutput(this, 'VaultStorageBucket', { value: storage.bucketName })
  }
}
