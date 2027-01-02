// Everything about where and what QuiroFlow runs on AWS that is a decision
// rather than code. Changing a value here changes production on the next
// deploy, so each one says what changing it does.

export const ORG = {
  /** quiroflow-prod: everything that serves the app. */
  prodAccount: '353744712717',
  /** quiroflow-backups: the copy of backups and files that prod cannot delete. */
  backupsAccount: '901869887818',
  /** The organization's management account: runs nothing, can enter the other two. */
  managementAccount: '881777829440',
  /**
   * The only Region for regional resources. The org's SCP allows eu-west-1 and
   * eu-north-1; Supabase and Netlify's functions are in eu-west-1 today, so the
   * database moves without changing country.
   */
  region: 'eu-west-1',
  /**
   * Where CloudFront reads its certificate from, and where the delivery of its
   * access logs is set up. Those are the only two things in us-east-1, both
   * made by hand (README.md): no stack, no CDK bootstrap, no Lambda.
   */
  edgeRegion: 'us-east-1',
} as const

export const DOMAINS = {
  /** What people open. CNAME to the distribution, in Netlify DNS. */
  app: 'app.quiroflow.com',
  /** The Supabase API: the URL the mobile app ships with. */
  api: 'api.quiroflow.com',
  /**
   * Everything CloudFront answers for: the app; api.quiroflow.com, the
   * Supabase URL the mobile app ships with (Caddy does Kong's job there);
   * and each clinic's own
   * subdomain (register-clinic-subdomain was Netlify's per-domain aliases; on
   * AWS a wildcard record and certificate cover them all). A name with its
   * own record in Netlify DNS (www, the marketing site) is not affected.
   *
   * Clinic subdomains are `<slug>.app.quiroflow.com`, two labels below the
   * zone, and a `*.quiroflow.com` wildcard matches exactly one label -- so it
   * does not cover them, in DNS or in the certificate. That was found at the
   * 19 Dec 2026 cutover, when every booking page would have failed TLS; the
   * certificate was reissued with `*.app.quiroflow.com` and the distribution
   * updated by hand, which this line now matches. `*.quiroflow.com` still
   * covers `developers.quiroflow.com`, which the app serves too.
   */
  cloudFront: ['app.quiroflow.com', 'api.quiroflow.com', '*.quiroflow.com', '*.app.quiroflow.com'] as const,
  /**
   * The EC2 host's own name: an A record in Netlify DNS pointing at the Elastic
   * IP. CloudFront connects to it over HTTPS, and Caddy on the host gets its
   * Let's Encrypt certificate for this name over port 80 (HTTP-01). CloudFront
   * cannot use an IP address as an origin, and the origin must be HTTPS, not
   * HTTP, because the traffic is health data.
   */
  origin: 'origin.quiroflow.com',
} as const

/** Alarm emails. SNS sends a confirmation link first; nothing arrives until it is clicked. */
export const ALARM_EMAIL = 'hola@quiroflow.com'

/** The host's Elastic IP (ProdStack's HostEip): its role used from anywhere else means its credentials were copied. */
export const HOST_ADDRESS = '52.209.205.86'

/** GitHub repository whose release workflow may deploy to the host. */
export const GITHUB_REPO = 'ColumnaQuiro/quiroflow'

/**
 * The `sub` prefixes GitHub's OIDC token may carry for that repository. This
 * repository uses GitHub's immutable subject format (owner and repository
 * with their numeric ids: `gh api repos/{owner}/{repo}/actions/oidc/customization/sub`
 * shows `use_immutable_subject`), so its tokens say
 * `repo:ColumnaQuiro@124619784/quiroflow@1338573834:ref:refs/heads/main`, and a
 * trust that names only `repo:ColumnaQuiro/quiroflow:…` refuses every run with
 * "Not authorized to perform sts:AssumeRoleWithWebIdentity". The plain form is
 * kept so turning that setting off does not lock the deploys out either.
 */
export const GITHUB_OIDC_SUBJECTS = [`repo:${GITHUB_REPO}`, 'repo:ColumnaQuiro@124619784/quiroflow@1338573834'] as const

export const HOST = {
  instanceType: 't4g.small',
  /**
   * Amazon Linux 2023 arm64, pinned rather than "latest": the EC2 instance is
   * REPLACED whenever its AMI changes, and a replacement at an unplanned deploy
   * is a production outage. Read from
   * /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 in
   * eu-west-1 on 17 Dec 2026. `dnf upgrade` patches the running host; move
   * this only when a new host is the plan.
   */
  amiId: 'ami-05e27d02559438e49',
  rootVolumeGiB: 30,
  swapGiB: 2,
  /** docker compose v2 plugin, checksummed (AL2023 does not package it). */
  composeVersion: 'v5.8.1',
  composeSha256: 'e169103deb35aa6633a78eca0a2a0658275d573dd689a33c839c71badfa00cce',
  /**
   * com.amazonaws.global.cloudfront.origin-facing in eu-west-1: the only
   * source allowed on 443. It counts as ~55 entries against the security
   * group's rule quota (60), so it gets a group of its own.
   */
  cloudFrontPrefixList: 'pl-4fa04526',
} as const

export const DATABASE = {
  instanceType: 'db.t4g.small',
  allocatedGiB: 20,
  /** Storage autoscaling ceiling; it only ever grows. */
  maxAllocatedGiB: 100,
  backupRetentionDays: 7,
  /**
   * Extensions the migrations create (`create extension` in
   * supabase/migrations) plus what Supabase had installed in production on
   * 17 Dec 2026. Not here: pg_net (being replaced by the worker, and not
   * offered by RDS) and supabase_vault (unused by the migrations, and not
   * offered by RDS). CREATE EXTENSION of anything else is refused.
   */
  allowedExtensions: ['pg_cron', 'pg_stat_statements', 'pg_trgm', 'pgcrypto', 'plpgsql', 'unaccent', 'uuid-ossp'],
} as const

/**
 * The header CloudFront sends the host with every request. Its value is
 * ORIGIN_VERIFY in the app-env secret, which has to hold it BEFORE a deploy
 * of this stack (README.md, "The origin's shared header").
 */
export const ORIGIN_VERIFY = { header: 'X-Origin-Verify', secretField: 'ORIGIN_VERIFY' } as const

/**
 * What CloudFront writes down about each request (README.md, "Access logs"),
 * and for how long. An allow-list: cs-uri-query, cs-uri-stem, cs(Referer) and
 * cs(Cookie) are left out on purpose, because they can carry patients' names,
 * private links and sessions. The path comes from viewer-request-log-data,
 * which lib/cloudfront-functions.ts writes with those parts hidden.
 */
export const ACCESS_LOGS = {
  retentionDays: 30,
  fields: [
    'date', 'time', 'c-ip', 'cs-method', 'x-host-header', 'viewer-request-log-data',
    'cache-behavior-path-pattern', 'sc-status', 'x-edge-result-type',
  ],
} as const

/** Tags on every resource, for Cost Explorer and for knowing what is what. */
export const TAGS = {
  project: 'quiroflow',
  environment: 'prod',
  'managed-by': 'cdk',
  repository: 'github.com/ColumnaQuiro/quiroflow/infra/cdk',
  // Health data lives in these accounts under the AWS BAA (since 17 Dec 2026).
  'data-classification': 'phi',
} as const

/** Resource names other code depends on, so they are fixed rather than generated. */
export const NAMES = {
  storageBucket: `quiroflow-prod-storage-${ORG.prodAccount}`,
  backupsBucket: `quiroflow-prod-backups-${ORG.prodAccount}`,
  deployBucket: `quiroflow-prod-deploy-${ORG.prodAccount}`,
  accessLogsBucket: `quiroflow-prod-access-logs-${ORG.prodAccount}`,
  /** CloudWatch Logs delivery source and destination (us-east-1, bin/access-logs.ts). */
  accessLogs: 'quiroflow-prod-access-logs',
  vaultBackupsBucket: `quiroflow-vault-backups-${ORG.backupsAccount}`,
  vaultStorageBucket: `quiroflow-vault-storage-${ORG.backupsAccount}`,
  vaultTrailBucket: `quiroflow-vault-trail-${ORG.backupsAccount}`,
  trail: 'quiroflow-prod',
  managementTrail: 'quiroflow-management',
  replicationRole: 'quiroflow-prod-s3-replication',
  appMailRole: 'quiroflow-prod-app-mail',
  alarmTopic: 'quiroflow-prod-alarms',
  /** NUXT_SES_CONFIGURATION_SET in the app-env secret. */
  sesConfigurationSet: 'quiroflow-prod',
  /** Its ARN is NUXT_SES_EVENTS_TOPIC_ARN in the app-env secret. */
  sesEventsTopic: 'quiroflow-prod-ses-events',
  cronQueue: 'quiroflow-prod-cron',
  cronDlq: 'quiroflow-prod-cron-dlq',
  scheduleGroup: 'quiroflow-prod',
  appEnvSecret: 'quiroflow/prod/app-env',
  dbMasterSecret: 'quiroflow/prod/rds-master',
  configParameter: '/quiroflow/prod/infra',
  deployDocument: 'quiroflow-deploy',
  dbTunnelDocument: 'quiroflow-db-tunnel',
  ecrRepository: 'quiroflow/app',
} as const
