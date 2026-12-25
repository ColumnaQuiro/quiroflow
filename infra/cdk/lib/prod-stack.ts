import {
  Arn,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
  aws_cloudtrail as cloudtrail,
  aws_cloudwatch as cw,
  aws_cloudwatch_actions as cwActions,
  aws_ec2 as ec2,
  aws_ecr as ecr,
  aws_events as events,
  aws_events_targets as targets,
  aws_guardduty as guardduty,
  aws_iam as iam,
  aws_rds as rds,
  aws_s3 as s3,
  aws_scheduler as scheduler,
  aws_secretsmanager as secretsmanager,
  aws_sns as sns,
  aws_sns_subscriptions as subs,
  aws_sqs as sqs,
  aws_ssm as ssm,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { ALARM_EMAIL, DATABASE, DOMAINS, GITHUB_OIDC_SUBJECTS, GITHUB_REPO, HOST, NAMES, ORG } from './config'
import { CRON_JOBS, cronMessage, toEventBridgeCron } from './crons'
import { Edge } from './edge'
import { hostUserData } from './host-bootstrap'

export interface ProdStackProps extends StackProps {
  /**
   * Whether the cron schedules fire. Off by default: while Supabase's pg_cron
   * still calls the same endpoints, both firing would send every reminder,
   * birthday and drip twice. Turned on at cutover, in the same hour pg_cron's
   * HTTP jobs are unscheduled: `cdk deploy -c cronsEnabled=true`.
   */
  readonly cronsEnabled: boolean
  /**
   * ARN of the us-east-1 ACM certificate for app.quiroflow.com
   * (`-c appCertificateArn=...`). Until it exists and is validated, the stack
   * deploys without CloudFront; app.quiroflow.com keeps pointing at Netlify
   * either way until its CNAME is changed by hand.
   */
  readonly appCertificateArn?: string
}

/**
 * Everything that serves app.quiroflow.com, in eu-west-1 of quiroflow-prod:
 * all of it except CloudFront's certificate (us-east-1, requested by hand)
 * and the backup vault (BackupVaultStack, in quiroflow-backups).
 */
export class ProdStack extends Stack {
  constructor(scope: Construct, id: string, props: ProdStackProps) {
    super(scope, id, props)

    // ---------------------------------------------------------------- network
    // Two AZs because an RDS subnet group needs two, even single-AZ. No NAT
    // gateway (~$35/month alone): the host sits in a public subnet behind its
    // security groups, the database in isolated subnets with no route out.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      ipAddresses: ec2.IpAddresses.cidr('10.40.0.0/16'),
      availabilityZones: [`${ORG.region}a`, `${ORG.region}b`],
      natGateways: 0,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'database', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
      // Free, and keeps S3 traffic (files, backups) off the internet path.
      gatewayEndpoints: { S3: { service: ec2.GatewayVpcEndpointAwsService.S3 } },
    })

    // ----------------------------------------------------------------- alarms
    const alarmTopic = new sns.Topic(this, 'AlarmTopic', {
      topicName: 'quiroflow-prod-alarms',
      displayName: 'QuiroFlow prod alarms',
      enforceSSL: true,
    })
    alarmTopic.addSubscription(new subs.EmailSubscription(ALARM_EMAIL))
    const notify = new cwActions.SnsAction(alarmTopic)
    const alarm = (id: string, props: cw.AlarmProps) => {
      const a = new cw.Alarm(this, id, { treatMissingData: cw.TreatMissingData.NOT_BREACHING, ...props })
      a.addAlarmAction(notify)
      a.addOkAction(notify)
      return a
    }

    // ---------------------------------------------------------------- storage
    const s3Common = {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: true,
      removalPolicy: RemovalPolicy.RETAIN,
    } satisfies s3.BucketProps

    const replicationRole = new iam.Role(this, 'ReplicationRole', {
      roleName: NAMES.replicationRole,
      assumedBy: new iam.ServicePrincipal('s3.amazonaws.com'),
      description: 'Copies backups and stored files to the quiroflow-backups account',
    })
    const vaultBucket = (id: string, bucketName: string) =>
      s3.Bucket.fromBucketAttributes(this, id, { bucketName, account: ORG.backupsAccount, region: ORG.region })
    const toVault = (destination: s3.IBucket): s3.ReplicationRule => ({
      destination,
      priority: 1,
      // The vault account owns the copies, so prod (or whoever holds prod's
      // keys) cannot delete or read them back out of there.
      accessControlTransition: true,
      // A deletion in prod is not a deletion in the vault.
      deleteMarkerReplication: false,
    })

    // Patient files (Supabase Storage's S3 backend).
    const storageBucket = new s3.Bucket(this, 'StorageBucket', {
      ...s3Common,
      bucketName: NAMES.storageBucket,
      lifecycleRules: [
        { id: 'old-versions', noncurrentVersionExpiration: Duration.days(30) },
        { id: 'abandoned-uploads', abortIncompleteMultipartUploadAfter: Duration.days(7) },
      ],
      replicationRole,
      replicationRules: [toVault(vaultBucket('VaultStorage', NAMES.vaultStorageBucket))],
    })

    // Nightly pg_dump (written by the worker) and anything else restorable.
    // The host may write and read here, never delete.
    const backupsBucket = new s3.Bucket(this, 'BackupsBucket', {
      ...s3Common,
      bucketName: NAMES.backupsBucket,
      lifecycleRules: [
        { id: 'keep-35-days', expiration: Duration.days(35), noncurrentVersionExpiration: Duration.days(7) },
        { id: 'abandoned-uploads', abortIncompleteMultipartUploadAfter: Duration.days(1) },
      ],
      replicationRole,
      replicationRules: [toVault(vaultBucket('VaultBackups', NAMES.vaultBackupsBucket))],
    })

    // What a release ships to the host: the compose bundle under compose/.
    // Versioned so a bad bundle can be put back.
    const deployBucket = new s3.Bucket(this, 'DeployBucket', {
      ...s3Common,
      bucketName: NAMES.deployBucket,
      lifecycleRules: [{ id: 'old-versions', noncurrentVersionExpiration: Duration.days(30) }],
    })

    // Everything replication needs, granted here because CDK grants nothing
    // to a replication role it is handed (it only does so for one it creates
    // itself). With only the Object Lock pair below, every object went to
    // ReplicationStatus FAILED, silently: the source bucket still works.
    const sources = [storageBucket, backupsBucket]
    const vaults = [NAMES.vaultStorageBucket, NAMES.vaultBackupsBucket]
    replicationRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetReplicationConfiguration', 's3:ListBucket'],
        resources: sources.map((b) => b.bucketArn),
      }),
    )
    replicationRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          's3:GetObjectVersionForReplication', 's3:GetObjectVersionAcl', 's3:GetObjectVersionTagging',
          // The vault buckets have Object Lock.
          's3:GetObjectRetention', 's3:GetObjectLegalHold',
        ],
        resources: sources.map((b) => b.arnForObjects('*')),
      }),
    )
    replicationRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:ReplicateObject', 's3:ReplicateDelete', 's3:ReplicateTags', 's3:ObjectOwnerOverrideToBucketOwner'],
        resources: vaults.map((name) => `arn:aws:s3:::${name}/*`),
      }),
    )

    // The app image. Third-party images (GoTrue, PostgREST, Storage, Realtime,
    // Caddy) are pulled from their public registries by the compose file.
    const appRepository = new ecr.Repository(this, 'AppRepository', {
      repositoryName: NAMES.ecrRepository,
      imageScanOnPush: true,
      encryption: ecr.RepositoryEncryption.AES_256,
      lifecycleRules: [{ description: 'Keep the last 20 images', maxImageCount: 20 }],
      removalPolicy: RemovalPolicy.RETAIN,
    })

    // ----------------------------------------------------------------- crons
    const cronDlq = new sqs.Queue(this, 'CronDeadLetterQueue', {
      queueName: NAMES.cronDlq,
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
    })
    const cronQueue = new sqs.Queue(this, 'CronQueue', {
      queueName: NAMES.cronQueue,
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      // A tick an hour late is worth nothing: the next one is already queued.
      retentionPeriod: Duration.hours(1),
      // Longer than any cron endpoint takes; the worker deletes the message
      // when the call returns.
      visibilityTimeout: Duration.minutes(5),
      receiveMessageWaitTime: Duration.seconds(20),
      deadLetterQueue: { queue: cronDlq, maxReceiveCount: 3 },
    })

    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
      description: 'Lets EventBridge Scheduler put cron ticks on the cron queue, and nothing else',
    })
    cronQueue.grantSendMessages(schedulerRole)
    cronDlq.grantSendMessages(schedulerRole)

    const scheduleGroup = new scheduler.CfnScheduleGroup(this, 'ScheduleGroup', { name: NAMES.scheduleGroup })
    for (const job of CRON_JOBS) {
      const schedule = new scheduler.CfnSchedule(this, `Cron-${job.name}`, {
        name: job.name,
        groupName: NAMES.scheduleGroup,
        description: `POST ${job.path} (was pg_cron job ${job.name})`,
        scheduleExpression: toEventBridgeCron(job.cron),
        scheduleExpressionTimezone: 'UTC',
        flexibleTimeWindow: { mode: 'OFF' },
        state: props.cronsEnabled ? 'ENABLED' : 'DISABLED',
        target: {
          arn: cronQueue.queueArn,
          roleArn: schedulerRole.roleArn,
          input: JSON.stringify(cronMessage(job)),
          retryPolicy: { maximumEventAgeInSeconds: 120, maximumRetryAttempts: 3 },
          deadLetterConfig: { arn: cronDlq.queueArn },
        },
      })
      schedule.node.addDependency(scheduleGroup)
    }

    // --------------------------------------------------------------- secrets
    // The app's environment, one JSON object of KEY: value. Created with a
    // random placeholder; the owner puts the real values in before the first
    // start (README.md). Never in this repository: it is public.
    const appEnvSecret = new secretsmanager.Secret(this, 'AppEnvSecret', {
      secretName: NAMES.appEnvSecret,
      description: 'Environment of the compose stack on the host, as one JSON object',
      removalPolicy: RemovalPolicy.RETAIN,
    })

    // -------------------------------------------------------------- database
    const dbSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc,
      description: 'PostgreSQL, reachable only from the app host',
      allowAllOutbound: false,
    })
    const parameterGroup = new rds.ParameterGroup(this, 'DatabaseParameters', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17_9 }),
      description: 'QuiroFlow: pg_cron, logical replication for Realtime, extension allow-list',
      parameters: {
        'shared_preload_libraries': 'pg_stat_statements,pg_cron',
        'cron.database_name': 'postgres',
        'cron.timezone': 'UTC',
        // Supabase Realtime streams changes over logical replication.
        'rds.logical_replication': '1',
        'rds.allowed_extensions': DATABASE.allowedExtensions.join(','),
        'rds.force_ssl': '1',
        'log_min_duration_statement': '1000',
      },
    })
    const database = new rds.DatabaseInstance(this, 'Database', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17_9 }),
      instanceType: new ec2.InstanceType(DATABASE.instanceType.replace(/^db\./, '')),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSecurityGroup],
      publiclyAccessible: false,
      multiAz: false,
      // `postgres` because the migrations grant to and own objects as postgres,
      // exactly as on Supabase.
      credentials: rds.Credentials.fromGeneratedSecret('postgres', { secretName: NAMES.dbMasterSecret }),
      parameterGroup,
      storageType: rds.StorageType.GP3,
      allocatedStorage: DATABASE.allocatedGiB,
      maxAllocatedStorage: DATABASE.maxAllocatedGiB,
      storageEncrypted: true,
      backupRetention: Duration.days(DATABASE.backupRetentionDays),
      preferredBackupWindow: '02:00-02:30',
      preferredMaintenanceWindow: 'sun:03:00-sun:03:30',
      autoMinorVersionUpgrade: true,
      copyTagsToSnapshot: true,
      enablePerformanceInsights: true,
      performanceInsightRetention: rds.PerformanceInsightRetention.DEFAULT,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
    })

    // ------------------------------------------------------------------ host
    // 443 only from CloudFront's origin-facing addresses. 80 from anywhere,
    // because Let's Encrypt validates origin.quiroflow.com over it; Caddy
    // answers the challenge and redirects everything else. No 22: shell
    // access is SSM Session Manager.
    const originSecurityGroup = new ec2.SecurityGroup(this, 'OriginSecurityGroup', {
      vpc,
      description: 'HTTPS from CloudFront only',
      allowAllOutbound: true,
    })
    originSecurityGroup.addIngressRule(ec2.Peer.prefixList(HOST.cloudFrontPrefixList), ec2.Port.tcp(443), 'CloudFront origin-facing')
    const acmeSecurityGroup = new ec2.SecurityGroup(this, 'AcmeSecurityGroup', {
      vpc,
      description: 'HTTP for ACME HTTP-01 challenges and redirects to HTTPS',
      allowAllOutbound: false,
    })
    acmeSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'ACME HTTP-01')

    const hostRole = new iam.Role(this, 'HostRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      description: 'The app host: its own buckets, queue, secrets and image; metrics',
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('CloudWatchAgentServerPolicy')],
    })

    const userData = ec2.UserData.forLinux()
    userData.addCommands(hostUserData())
    const host = new ec2.Instance(this, 'Host', {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType: new ec2.InstanceType(HOST.instanceType),
      machineImage: ec2.MachineImage.genericLinux({ [ORG.region]: HOST.amiId }),
      securityGroup: originSecurityGroup,
      role: hostRole,
      userData,
      userDataCausesReplacement: false,
      ssmSessionPermissions: true,
      disableApiTermination: true,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(HOST.rootVolumeGiB, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
            deleteOnTermination: true,
          }),
        },
      ],
    })
    host.addSecurityGroup(acmeSecurityGroup)
    // IMDSv2 only, and a hop limit of 2: the containers reach the instance
    // role's credentials one network hop further than the host (Docker's
    // bridge), and with the default of 1 the token never reaches them --
    // Storage, the worker and the backups would fail with "no credentials".
    ;(host.node.defaultChild as ec2.CfnInstance).addPropertyOverride('MetadataOptions', {
      HttpEndpoint: 'enabled',
      HttpTokens: 'required',
      HttpPutResponseHopLimit: 2,
    })
    Validations.of(host).acknowledge({
      id: 'CloudFormation-Validate::W9010',
      reason: 'Pinned on purpose: a new AMI replaces the host (see HOST.amiId)',
    })
    database.connections.allowDefaultPortFrom(host, 'App host')

    // A fixed address for origin.quiroflow.com's A record.
    const eip = new ec2.CfnEIP(this, 'HostEip', { domain: 'vpc', instanceId: host.instanceId })

    storageBucket.grantReadWrite(hostRole)
    backupsBucket.grantPut(hostRole)
    backupsBucket.grantRead(hostRole)
    deployBucket.grantRead(hostRole, 'compose/*')
    appEnvSecret.grantRead(hostRole)
    database.secret?.grantRead(hostRole)
    cronQueue.grantConsumeMessages(hostRole)
    appRepository.grantPull(hostRole)
    // The nightly pg_dump (infra/docker/backup) emails its own failure through
    // the alarm topic, beside its DumpSucceeded metric.
    alarmTopic.grantPublish(hostRole)

    // What the app container may use: sending email as quiroflow.com, and
    // nothing else the host can do. The host assumes this role and hands the
    // app its credentials (infra/docker/host); the app cannot reach the
    // host's own.
    const appMailRole = new iam.Role(this, 'AppMailRole', {
      roleName: NAMES.appMailRole,
      assumedBy: new iam.ArnPrincipal(hostRole.roleArn),
      description: 'The app container: send email through SES as quiroflow.com',
      maxSessionDuration: Duration.hours(1),
    })
    appMailRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail', 'ses:SendRawEmail'],
        resources: [
          Arn.format({ service: 'ses', resource: 'identity', resourceName: 'quiroflow.com' }, this),
          Arn.format({ service: 'ses', resource: 'configuration-set', resourceName: '*' }, this),
        ],
      }),
    )
    hostRole.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [appMailRole.roleArn] }))

    // Names the host and the compose files read; deploy.sh turns it into
    // infra.env on every deploy.
    const infraConfig = new ssm.StringParameter(this, 'InfraConfig', {
      parameterName: NAMES.configParameter,
      description: 'Resource names for the compose stack (JSON). Written by CDK; not secret.',
      stringValue: this.toJsonString({
        AWS_REGION: this.region,
        APP_URL: `https://${DOMAINS.app}`,
        ORIGIN_HOST: DOMAINS.origin,
        STORAGE_BUCKET: storageBucket.bucketName,
        BACKUPS_BUCKET: backupsBucket.bucketName,
        DEPLOY_BUCKET: deployBucket.bucketName,
        CRON_QUEUE_URL: cronQueue.queueUrl,
        DB_HOST: database.dbInstanceEndpointAddress,
        DB_PORT: database.dbInstanceEndpointPort,
        DB_MASTER_SECRET_ID: NAMES.dbMasterSecret,
        APP_ENV_SECRET_ID: NAMES.appEnvSecret,
        ECR_REGISTRY: `${this.account}.dkr.ecr.${this.region}.amazonaws.com`,
        APP_IMAGE: appRepository.repositoryUri,
        // Further names infra/docker/compose.yaml reads (it also requires
        // ORIGIN_HOST, STORAGE_BUCKET and DB_HOST above). Anything with a
        // password in it (the *_DATABASE_URLs, JWT keys) is in the app-env
        // secret instead, which is read after this file and so also
        // overrides any of these.
        API_HOST: DOMAINS.api,
        APP_MAIL_ROLE_ARN: appMailRole.roleArn,
        REALTIME_DB_HOST: database.dbInstanceEndpointAddress,
        REALTIME_DB_PORT: database.dbInstanceEndpointPort,
        // For the release workflow (.github/workflows/deploy-aws.yml), which
        // reads this parameter too: the host to send the deploy command and
        // open the database tunnel to. A replaced host needs no repo change.
        HOST_INSTANCE_ID: host.instanceId,
      }),
    })
    // By the parameter's fixed name, not infraConfig.grantRead(hostRole): the
    // parameter holds the host's own instance id, the instance waits for its
    // role's policy, and a policy that referenced the parameter would close
    // that loop (CloudFormation refuses the cycle).
    hostRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParameterHistory'],
        resources: [Arn.format({ service: 'ssm', resource: 'parameter', resourceName: NAMES.configParameter.replace(/^\//, '') }, this)],
      }),
    )

    // ---------------------------------------------------------------- deploys
    // A release (GitHub Actions, OIDC, no stored keys) may push the app image,
    // upload the compose bundle and run deploy.sh on the host -- only through
    // this document, never an arbitrary command.
    const deployDocument = new ssm.CfnDocument(this, 'DeployDocument', {
      name: NAMES.deployDocument,
      documentType: 'Command',
      updateMethod: 'NewVersion',
      content: {
        schemaVersion: '2.2',
        description: 'Fetch the compose bundle and environment, and restart the QuiroFlow stack',
        mainSteps: [
          {
            action: 'aws:runShellScript',
            name: 'deploy',
            inputs: { runCommand: ['/opt/quiroflow/bin/deploy.sh'], timeoutSeconds: '900' },
          },
        ],
      },
    })

    const github = new iam.OidcProviderNative(this, 'GitHubOidc', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    })
    const deployRole = new iam.Role(this, 'GitHubDeployRole', {
      roleName: 'quiroflow-prod-github-deploy',
      description: `Release deploys from ${GITHUB_REPO} (tags and main only)`,
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(github.oidcProviderArn, {
        StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
        StringLike: {
          'token.actions.githubusercontent.com:sub': GITHUB_OIDC_SUBJECTS.flatMap((s) => [`${s}:ref:refs/tags/*`, `${s}:ref:refs/heads/main`]),
        },
      }),
    })
    appRepository.grantPullPush(deployRole)
    deployBucket.grantReadWrite(deployRole, 'compose/*')
    deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:SendCommand'],
        resources: [
          Arn.format({ service: 'ec2', resource: 'instance', resourceName: host.instanceId }, this),
          Arn.format({ service: 'ssm', resource: 'document', resourceName: deployDocument.ref }, this),
        ],
      }),
    )
    deployRole.addToPolicy(
      new iam.PolicyStatement({ actions: ['ssm:GetCommandInvocation', 'ssm:ListCommandInvocations'], resources: ['*'] }),
    )
    // Where to deploy: the image repository, the bucket and the host's id.
    infraConfig.grantRead(deployRole)
    // check:crons-scheduled (CRON_SCHEDULER=eventbridge) before a release:
    // read the schedules in the group, never change them.
    deployRole.addToPolicy(new iam.PolicyStatement({ actions: ['scheduler:ListSchedules'], resources: ['*'] }))
    deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['scheduler:GetSchedule'],
        resources: [Arn.format({ service: 'scheduler', resource: 'schedule', resourceName: `${NAMES.scheduleGroup}/*` }, this)],
      }),
    )

    // The release's migration check (and migrate.yml, once it targets RDS) reach RDS
    // through the host: the database has no route in from anywhere else.
    // This Session document forwards a port on the runner to the database's
    // endpoint and port, both fixed here, so the deploy role can open this
    // tunnel and nothing more -- no shell (SessionDocumentAccessCheck makes
    // StartSession without a named, allowed document fail), and no forwarding
    // to anything else the host can reach, the instance metadata service
    // included. The password still has to come from the AWS_DB_URL secret.
    const dbTunnelDocument = new ssm.CfnDocument(this, 'DbTunnelDocument', {
      name: NAMES.dbTunnelDocument,
      documentType: 'Session',
      updateMethod: 'NewVersion',
      content: {
        schemaVersion: '1.0',
        description: 'Forward a local port to the QuiroFlow database (RDS), and only to it',
        sessionType: 'Port',
        parameters: {
          localPortNumber: {
            type: 'String',
            description: 'Port on the client the tunnel listens on',
            allowedPattern: '^([1-9][0-9]{0,4})$',
            default: '15432',
          },
        },
        properties: {
          type: 'LocalPortForwarding',
          host: database.dbInstanceEndpointAddress,
          portNumber: database.dbInstanceEndpointPort,
          localPortNumber: '{{ localPortNumber }}',
        },
      },
    })
    deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:StartSession'],
        resources: [
          Arn.format({ service: 'ec2', resource: 'instance', resourceName: host.instanceId }, this),
          Arn.format({ service: 'ssm', resource: 'document', resourceName: dbTunnelDocument.ref }, this),
        ],
        conditions: { BoolIfExists: { 'ssm:SessionDocumentAccessCheck': 'true' } },
      }),
    )

    // ---------------------------------------------------------------- alarms
    const hostDims = { InstanceId: host.instanceId }
    alarm('HostCpu', {
      alarmDescription: 'App host CPU above 80% for 15 minutes',
      metric: new cw.Metric({ namespace: 'AWS/EC2', metricName: 'CPUUtilization', dimensionsMap: hostDims, period: Duration.minutes(5) }),
      threshold: 80,
      evaluationPeriods: 3,
    })
    const recover = alarm('HostSystemCheck', {
      alarmDescription: 'App host failed its system status check; EC2 recovers it onto new hardware',
      metric: new cw.Metric({ namespace: 'AWS/EC2', metricName: 'StatusCheckFailed_System', dimensionsMap: hostDims, statistic: 'Maximum', period: Duration.minutes(1) }),
      threshold: 1,
      evaluationPeriods: 2,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    })
    recover.addAlarmAction(new cwActions.Ec2Action(cwActions.Ec2InstanceAction.RECOVER))
    alarm('HostInstanceCheck', {
      alarmDescription: 'App host failed its instance status check (hung, out of memory, bad boot)',
      metric: new cw.Metric({ namespace: 'AWS/EC2', metricName: 'StatusCheckFailed_Instance', dimensionsMap: hostDims, statistic: 'Maximum', period: Duration.minutes(1) }),
      threshold: 1,
      evaluationPeriods: 5,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    })
    alarm('HostMemory', {
      alarmDescription: 'App host memory above 90% for 15 minutes (swap is next, then the OOM killer)',
      metric: new cw.Metric({ namespace: 'CWAgent', metricName: 'mem_used_percent', dimensionsMap: hostDims, period: Duration.minutes(5) }),
      threshold: 90,
      evaluationPeriods: 3,
    })
    alarm('HostDisk', {
      alarmDescription: 'App host root disk above 80%',
      metric: new cw.Metric({ namespace: 'CWAgent', metricName: 'disk_used_percent', dimensionsMap: hostDims, statistic: 'Maximum', period: Duration.minutes(5) }),
      threshold: 80,
      evaluationPeriods: 1,
    })
    alarm('DatabaseCpu', {
      alarmDescription: 'Database CPU above 80% for 15 minutes',
      metric: database.metricCPUUtilization({ period: Duration.minutes(5) }),
      threshold: 80,
      evaluationPeriods: 3,
    })
    alarm('DatabaseStorage', {
      alarmDescription: 'Database free storage below 4 GiB (autoscaling should have grown it)',
      metric: database.metricFreeStorageSpace({ period: Duration.minutes(5), statistic: 'Minimum' }),
      threshold: 4 * 1024 ** 3,
      evaluationPeriods: 1,
      comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD,
    })
    alarm('DatabaseMemory', {
      alarmDescription: 'Database freeable memory below 128 MiB for 15 minutes',
      metric: database.metricFreeableMemory({ period: Duration.minutes(5), statistic: 'Minimum' }),
      threshold: 128 * 1024 ** 2,
      evaluationPeriods: 3,
      comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD,
    })
    alarm('CronBacklog', {
      alarmDescription: 'A cron tick has waited over 10 minutes: the worker is not taking them',
      metric: cronQueue.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 600,
      evaluationPeriods: 1,
    })
    // The nightly pg_dump (infra/docker/backup) reports its own failures, but
    // not a night it never ran: a stopped timer or a dead host sends nothing.
    // So the alarm is on silence. DumpSucceeded summed over 30 hours (five
    // 6-hour periods) below 1, with no data counted as breaching, fires a day
    // and a bit after the last good dump. It also fires ~30 hours after this
    // stack is first deployed if no release has installed the timer yet.
    alarm('BackupMissing', {
      alarmDescription: 'No successful nightly database dump in the last 30 hours',
      metric: new cw.Metric({ namespace: 'QuiroFlow/Backups', metricName: 'DumpSucceeded', statistic: 'Sum', period: Duration.hours(6) }),
      threshold: 1,
      evaluationPeriods: 5,
      comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD,
      treatMissingData: cw.TreatMissingData.BREACHING,
    })
    alarm('CronDeadLetters', {
      alarmDescription: 'A cron tick failed three times, or could not be delivered at all',
      metric: cronDlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    })

    // -------------------------------------------------- who did what, and threats
    // Every management call in every Region, kept in the backups account under
    // Object Lock, where prod's credentials cannot remove it. The first copy of
    // management events is free; data events are off because they are not.
    // Deploy the vault stack first: CloudTrail checks the bucket on creation.
    new cloudtrail.Trail(this, 'Trail', {
      trailName: NAMES.trail,
      bucket: s3.Bucket.fromBucketAttributes(this, 'VaultTrail', { bucketName: NAMES.vaultTrailBucket, account: ORG.backupsAccount, region: ORG.region }),
      isMultiRegionTrail: true,
      includeGlobalServiceEvents: true,
      enableFileValidation: true,
    })

    // GuardDuty's foundational detection only: CloudTrail, VPC flow and DNS
    // logs. The paid protection plans are named and off, because a new
    // detector turns several of them on by itself.
    new guardduty.CfnDetector(this, 'ThreatDetector', {
      enable: true,
      findingPublishingFrequency: 'FIFTEEN_MINUTES',
      features: ['S3_DATA_EVENTS', 'EKS_AUDIT_LOGS', 'EBS_MALWARE_PROTECTION', 'RDS_LOGIN_EVENTS', 'LAMBDA_NETWORK_LOGS', 'RUNTIME_MONITORING']
        .map((name) => ({ name, status: 'DISABLED' })),
    })
    // Medium and above reaches the alarm email; low ones wait in the console.
    new events.Rule(this, 'ThreatFound', {
      description: 'GuardDuty finding of medium severity or higher',
      eventPattern: { source: ['aws.guardduty'], detailType: ['GuardDuty Finding'], detail: { severity: [{ numeric: ['>=', 4] }] } },
      targets: [
        new targets.SnsTopic(alarmTopic, {
          message: events.RuleTargetInput.fromText(
            `GuardDuty: ${events.EventField.fromPath('$.detail.title')} (severity ${events.EventField.fromPath('$.detail.severity')}). ${events.EventField.fromPath('$.detail.type')}`,
          ),
        }),
      ],
    })

    // ------------------------------------------------------------ CloudFront
    if (props.appCertificateArn) new Edge(this, 'Edge', { certificateArn: props.appCertificateArn })

    // --------------------------------------------------------------- outputs
    new CfnOutput(this, 'HostElasticIp', { value: eip.attrPublicIp, description: `A record for ${DOMAINS.origin} in Netlify DNS` })
    new CfnOutput(this, 'HostInstanceId', { value: host.instanceId })
    new CfnOutput(this, 'DatabaseEndpoint', { value: database.dbInstanceEndpointAddress })
    new CfnOutput(this, 'CronQueueUrl', { value: cronQueue.queueUrl })
    new CfnOutput(this, 'AppRepositoryUri', { value: appRepository.repositoryUri })
    new CfnOutput(this, 'GitHubDeployRoleArn', { value: deployRole.roleArn })
    new CfnOutput(this, 'StorageBucketName', { value: storageBucket.bucketName })
    new CfnOutput(this, 'BackupsBucketName', { value: backupsBucket.bucketName })
    new CfnOutput(this, 'DeployBucketName', { value: deployBucket.bucketName })
  }
}
