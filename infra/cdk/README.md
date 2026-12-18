# QuiroFlow on AWS: the CDK app

The production stack for app.quiroflow.com on AWS, as code. Nothing here has
been deployed. Running `cdk deploy` is the owner's decision; the exact
commands are under [Deploying](#deploying).

This is its own npm package. It has its own `node_modules`, `tsconfig.json`
and tests, and the root app's typecheck, lint and build never see it
(`infra` is excluded in the root `tsconfig.json` and `eslint.config.mjs`).

```bash
cd infra/cdk
npm ci
npm test              # assertions on the synthesized templates (no AWS calls)
npx cdk synth --strict
```

## What it creates

Two stacks, both in **eu-west-1**:

| Stack | Account | Holds |
|---|---|---|
| `QuiroflowBackupVault` | quiroflow-backups `901869887818` | The copy of backups and files that prod cannot delete |
| `QuiroflowProd` | quiroflow-prod `353744712717` | Everything that runs, CloudFront included |

The only thing in **us-east-1** is CloudFront's ACM certificate. You request it
once by hand (step 5). It is not in a stack, because a CloudFormation stack in
us-east-1 needs a CDK bootstrap there. That bootstrap is an S3 bucket and an
ECR repository, which are regional resources the org's SCP keeps out of
us-east-1. CloudFront itself is global, so it is declared in the eu-west-1
stack. Nothing in either stack is a Lambda (a test checks this), and there is
no Lambda@Edge and no cross-Region anything.

### QuiroflowProd

| Construct | What it is | Why this way |
|---|---|---|
| `Vpc` | 10.40.0.0/16, 2 AZs, public and isolated subnets, **no NAT gateway**, free S3 gateway endpoint | A NAT gateway alone would cost ~$35/month. The host is public behind its security groups; the database has no route out at all. |
| `Database` | RDS PostgreSQL **17.9, db.t4g.small**, gp3 20 GiB (autoscaling to 100), encrypted, single-AZ, 7-day automated backups, Performance Insights (7 days, free), deletion protection, snapshot on removal | Never Micro (Micro ran out of memory during the 25 Nov import). Multi-AZ doubles the price; it is one line to switch on later. |
| `DatabaseParameters` | `shared_preload_libraries = pg_stat_statements,pg_cron`, `cron.timezone = UTC`, `rds.logical_replication = 1`, `rds.force_ssl = 1`, `rds.allowed_extensions` = pg_cron, pg_stat_statements, pg_trgm, pgcrypto, plpgsql, unaccent, uuid-ossp | That list is what `supabase/migrations` creates plus what production has installed. A test fails if a migration adds an extension that is not on it. pg_net and supabase_vault are not available on RDS; the migrations do not need vault, and pg_net is being replaced. Logical replication is for Supabase Realtime. |
| `Host` | One EC2 **t4g.small** (Graviton, 2 GB + 2 GB swap), Amazon Linux 2023 with the AMI pinned, 30 GiB gp3 encrypted, IMDSv2 only, termination protection, Docker and compose v2 (checksummed), CloudWatch agent (memory and disk), daily security updates | Runs the compose stack: app, worker, GoTrue, PostgREST, Storage, Realtime and Caddy. A new AMI replaces the instance, so the AMI is pinned rather than "latest". |
| `HostEip` | Elastic IP | A fixed address for `origin.quiroflow.com`. |
| `OriginSecurityGroup` | 443 **only from CloudFront's origin-facing prefix list** (`pl-4fa04526`) | The origin is unreachable except through CloudFront. |
| `AcmeSecurityGroup` | 80 from anywhere | Let's Encrypt HTTP-01 for `origin.quiroflow.com`. Caddy answers the challenge and redirects everything else. There is no port 22: shell access is SSM Session Manager. |
| `StorageBucket` | Patient files (Supabase Storage's S3 backend): versioned, SSE-S3, TLS only, public access blocked, old versions kept 30 days, replicated to the vault | |
| `BackupsBucket` | Nightly `pg_dump` (its job is not written yet): kept 35 days, replicated to the vault. The host can write and read here but **not delete**. | |
| `DeployBucket` | What a release ships, under `compose/`. Versioned, so a bad bundle can be put back. | |
| `ReplicationRole` | S3 replication to the vault, with no other permissions | |
| `AppRepository` | ECR `quiroflow/app`, scan on push, keeps the last 20 images | Third-party images are pulled from their own registries. |
| `CronQueue` and `CronDeadLetterQueue` | SQS, SSE, TLS only. Ticks live for 1 hour; after 3 failed tries a tick moves to the DLQ (kept 14 days) | |
| `ScheduleGroup` and 17 `Cron-*` schedules | EventBridge Scheduler, one per HTTP cron, from [`lib/crons.ts`](lib/crons.ts). UTC, created **DISABLED** | See [Crons](#crons). |
| `SchedulerRole` | `sqs:SendMessage` on those two queues, nothing else | |
| `AppEnvSecret` | Secrets Manager `quiroflow/prod/app-env`: the app's environment as one JSON object | Created with a random placeholder. You fill it in (step 4). |
| `rds-master` secret | `quiroflow/prod/rds-master`, generated, user `postgres` | The migrations own and grant objects as `postgres`, as on Supabase. |
| `InfraConfig` | SSM parameter `/quiroflow/prod/infra`: bucket names, queue URL, DB endpoint and secret ids, as JSON | Free, and not secret. The host turns it into `infra.env` on every deploy. |
| `HostRole` | Read/write on the storage bucket; put/read on backups; read on `deploy/compose/*`; read on its two secrets and the parameter; consume the cron queue; pull from its ECR repo; CloudWatch agent; SSM Session Manager | Least privilege. |
| `GitHubOidc` and `GitHubDeployRole` | GitHub Actions OIDC (no stored keys) for `ColumnaQuiro/quiroflow` on **tags and `main` only**. It can push the app image, write `compose/` in the deploy bucket, and run **only** the `quiroflow-deploy` SSM document on **only** this host. | A release cannot run arbitrary commands on the host. Pull requests from forks get no token. |
| `DeployDocument` | SSM command document that runs `/opt/quiroflow/bin/deploy.sh` | |
| `Edge` (only with `appCertificateArn`) | CloudFront for `app.quiroflow.com`, `api.quiroflow.com` (the mobile app's Supabase URL) and `*.quiroflow.com`: HTTP/2 and HTTP/3, TLS 1.2 (2021 policy) or newer, Price Class 100. The origin is `origin.quiroflow.com` over HTTPS with a 60 s timeout. Default behaviour: no caching, every viewer header except Host. `/_nuxt/*` is cached with the query string in the key. `/book/*` is cached only as the origin's `Cache-Control` allows, keyed by host, language (es/en/fr) and every query string. Two CloudFront Functions do the rest (see below). | |
| `AlarmTopic` and 10 alarms | SNS email to hola@quiroflow.com. Host: CPU, memory, disk, system check (with automatic **EC2 recover**), instance check. Database: CPU, free storage, freeable memory. Crons: oldest tick older than 10 min (the consumer has stopped), anything in the DLQ. | 10 alarms is the free tier. |

Everything is tagged `project=quiroflow`, `environment=prod`,
`managed-by=cdk` and `data-classification=phi`, plus the repository. Stateful
resources (database, buckets, secrets, ECR) are retained or snapshotted if
the stack is deleted, and both stacks have termination protection.

### QuiroflowBackupVault

Two buckets, `quiroflow-vault-backups-901869887818` and
`quiroflow-vault-storage-901869887818`. Both have versioning, SSE-S3 and
**Object Lock in governance mode for 35 days**. Copies are owned by the
backups account. Deletions in prod are not replicated. Database dumps are
kept 90 days; files are kept as long as prod has them, plus 90 days for an
older version. This is the copy that survives someone holding prod's
credentials. It is same-Region replication, so no data leaves eu-west-1.

### The two CloudFront Functions

They are in [`lib/cloudfront-functions.ts`](lib/cloudfront-functions.ts):
viewer-request functions, not Lambda@Edge.

- **Every request except `/_nuxt`:** the viewer's Host is copied to
  `x-viewer-host`. CloudFront must send the origin's own name as Host,
  because it validates the origin's certificate against it, so this is how
  the app still learns which name was typed.
- **`/book/*`:** the same, plus `Accept-Language` is reduced to `es`, `en`
  or `fr`. The cache then keeps three copies of a booking page instead of one
  per browser. The rule is `bookingLanguageFromAcceptLanguage` in
  `utils/bookingLanguage.ts`, and a test runs both on the same headers,
  because the page and the cache must agree on who shares a copy.

## Interface with the compose files (`infra/docker`)

The host knows one name: the SSM parameter `/quiroflow/prod/infra`.
`/opt/quiroflow/bin/deploy.sh` (in [`lib/host-bootstrap.ts`](lib/host-bootstrap.ts))
runs at every boot and on every release. It does this:

1. Writes the parameter's JSON to `/opt/quiroflow/compose/infra.env`. Keys:
   `AWS_REGION`, `APP_URL`, `ORIGIN_HOST`, `STORAGE_BUCKET`, `BACKUPS_BUCKET`,
   `DEPLOY_BUCKET`, `CRON_QUEUE_URL`, `DB_HOST`, `DB_PORT`,
   `DB_MASTER_SECRET_ID`, `APP_ENV_SECRET_ID`, `ECR_REGISTRY`, `APP_IMAGE`,
   `API_HOST`, `REALTIME_DB_HOST`, `REALTIME_DB_PORT`.
   `infra/docker/compose.yaml` refuses to start without `ORIGIN_HOST`,
   `STORAGE_BUCKET` and `DB_HOST`. Values with a password in them
   (`*_DATABASE_URL`, the JWT keys) belong in the app-env secret, which is
   read second and wins.
2. Syncs `s3://quiroflow-prod-deploy-353744712717/compose/` into
   `/opt/quiroflow/compose/` with `--delete`. The bundle is `compose.yaml`
   and `Caddyfile` from `infra/docker`; `compose.local.yml` (the developer
   override) is skipped. With no compose file there, deploy.sh exits 0 and
   does nothing.
3. Writes the secret `quiroflow/prod/app-env` (a JSON object) to `app.env`,
   one `KEY=value` per line. A value that contains a newline (a PEM key) must
   be stored base64-encoded.
4. Logs in to ECR, then runs
   `docker compose --env-file infra.env --env-file app.env pull` and
   `up -d --remove-orphans`. The Caddyfile is a bind mount, which `up -d`
   does not reload, so when the sync changed it deploy.sh also runs
   `docker compose restart caddy`.

What the compose stack is expected to do:

- **Caddy** listens on 80 and 443 and gets a Let's Encrypt certificate for
  `origin.quiroflow.com`. On 80 it serves only the ACME challenge and
  redirects. Upstream, it sets `Host` from the `X-Viewer-Host` header
  (`header_up Host {header.X-Viewer-Host}`) and `X-Forwarded-Proto: https`.
  CloudFront has to send the origin's name as Host, because it validates the
  origin's certificate against it. Forwarding the viewer's Host instead would
  need Caddy to hold certificates for `app.quiroflow.com` and every clinic
  subdomain. The app still sees the viewer's Host, which its ~90
  `getRequestURL(event).origin` call sites need. Only CloudFront can reach
  443, so the header cannot be forged from outside. For the client IP, trust
  `X-Forwarded-For` from CloudFront's ranges, or read
  `CloudFront-Viewer-Address`, which the origin request policy forwards.
- **One site, two roles:** Caddy serves the single site `origin.quiroflow.com`
  (`{$CADDY_SITES}`, defaulting to `ORIGIN_HOST`) and sends a request to the
  Supabase API when `X-Viewer-Host` is `API_HOST`, to the app otherwise. That
  keeps Caddy to one certificate, which it can obtain before cutover while
  `app`/`api` still point at Netlify and Supabase. Its `trusted_proxies` is
  `0.0.0.0/0`, so port 443 must stay open to CloudFront's prefix list only.
  A second site, `api.quiroflow.com` with Caddy's own CA, is reachable only
  inside the Docker network, for the app's server-side calls; CloudFront never
  reaches it.
- **Routes:** `/auth/v1`, `/rest/v1`, `/storage/v1` (TUS resumable uploads
  included) and `/realtime/v1` (WebSocket) go to the Supabase services;
  everything else goes to the app.
- **A cron consumer** reads `CRON_QUEUE_URL` (see below). **It is not
  written yet:** the compose file's `worker` service is the pg_net outbox
  replacement, not this. Keep `cronsEnabled` false until a consumer exists,
  or the queue fills and the backlog alarm fires. The nightly `pg_dump` to
  `BACKUPS_BUCKET` has no owner yet either.
- **Storage** uses `STORAGE_BUCKET` with the instance role's credentials (no
  keys), under the prefix `stub/` (its `STORAGE_TENANT_ID` default).

### What the app-env secret must hold

The compose file reads these from `app.env`: `JWT_SECRET`, `ANON_KEY`,
`SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
`NUXT_CRON_SECRET`, the database URLs, and for Realtime
`REALTIME_DB_PASSWORD` (user `REALTIME_DB_USER`, default `supabase_admin`),
`REALTIME_DB_ENC_KEY` (16 characters), `REALTIME_SECRET_KEY_BASE` and
`REALTIME_RELEASE_COOKIE`. The full list is in `infra/docker`'s README.

`STORAGE_DATABASE_URL` must end in `?sslmode=no-verify`, not `require`.
node-postgres reads `require` as full verification against Node's CA list,
which does not include RDS's CA, so Storage would not connect. RDS still
refuses any connection without TLS (`rds.force_ssl`). `AUTH_DATABASE_URL`
and `REST_DATABASE_URL` work with `sslmode=require`.

### Crons

Today, 18 pg_cron jobs `net.http_post` a `*-cron` endpoint. On AWS, each one
is an EventBridge Scheduler schedule (the list is
[`lib/crons.ts`](lib/crons.ts), copied from production's `cron.job` on
17 Dec 2026). Each schedule puts this message on `quiroflow-prod-cron`:

```json
{ "kind": "cron", "job": "verifactu-1min", "path": "/api/automations/verifactu-cron" }
```

The consumer receives the message, POSTs `http://app:3000<path>` with the
`NUXT_CRON_SECRET` header the endpoints already check, and deletes the
message when the call returns 2xx. A message received three times without a
2xx goes to the DLQ, and that raises an alarm. The consumer should drop a tick
older than its interval (its `SentTimestamp`), because a backlog of
every-minute ticks is worth only the newest one.

Differences from pg_cron:

- `import-jobs`, `practicehub-web` and `receptionist-draft` (every minute)
  only fired when a SQL `where exists` found work. A schedule cannot run SQL,
  so they now fire every minute and the endpoint returns quickly when there is
  nothing to do. Each call is cheap on our own host.
- `receptionist-draft-15min` is not carried over. It was the fallback for the
  conditional every-minute job, which now always runs.
- The four SQL-only jobs (`close-expired-bonos`, `prune-api-request-logs`,
  `prune-cron-run-details`, `refresh-segment-members`) stay in pg_cron on RDS,
  unchanged.

A test fails if a `*-cron.post.ts` is added under `server/api` without an
entry in `lib/crons.ts`, or if an entry names an endpoint that does not exist.

**The schedules are created DISABLED.** While Supabase's pg_cron still calls
the same endpoints, both firing would send every reminder twice. They are
switched on at cutover (step 7).

## Deploying

Nothing below has been run. Each step needs the owner's go-ahead. Run the
commands from `infra/cdk`.

### 0. Credentials for the two accounts

This session's own credentials belong to neither quiroflow account, so
`cdk diff` could not run from here; that is the first thing to do. Use IAM
Identity Center or an admin role in the management account (881777829440),
not root keys, and assume `OrganizationAccountAccessRole` in each member
account. In `~/.aws/config`:

```ini
[profile quiroflow-prod]
role_arn = arn:aws:iam::353744712717:role/OrganizationAccountAccessRole
source_profile = quiroflow-mgmt
region = eu-west-1

[profile quiroflow-backups]
role_arn = arn:aws:iam::901869887818:role/OrganizationAccountAccessRole
source_profile = quiroflow-mgmt
region = eu-west-1
```

```bash
aws sts get-caller-identity --profile quiroflow-prod
```

```bash
aws sts get-caller-identity --profile quiroflow-backups
```

### 1. Bootstrap (once per account, eu-west-1 only)

This creates the `CDKToolkit` stack: a small S3 bucket, an ECR repository, an
SSM parameter and deploy roles. It costs cents a month. Do **not** bootstrap
us-east-1.

```bash
npx cdk bootstrap aws://901869887818/eu-west-1 --profile quiroflow-backups
```

```bash
npx cdk bootstrap aws://353744712717/eu-west-1 --profile quiroflow-prod
```

### 2. The vault first

S3 refuses a replication rule whose destination bucket does not exist yet.

```bash
npx cdk diff QuiroflowBackupVault --profile quiroflow-backups
```

```bash
npx cdk deploy QuiroflowBackupVault --profile quiroflow-backups
```

### 3. Prod (no CloudFront yet, crons off)

Billing starts here: RDS, EC2 and the Elastic IP run from the moment they
exist. Confirm the SNS email that arrives at hola@quiroflow.com, or no alarm
will ever be delivered.

```bash
npx cdk diff QuiroflowProd --profile quiroflow-prod
```

```bash
npx cdk deploy QuiroflowProd --profile quiroflow-prod
```

### 4. The app's secrets

Write the app's environment to a JSON file **outside the repository** (it is
public), then:

```bash
aws secretsmanager put-secret-value --secret-id quiroflow/prod/app-env --secret-string file:///path/outside/repo/app-env.json --profile quiroflow-prod --region eu-west-1
```

Then, in Netlify DNS, add an **A record** for `origin.quiroflow.com` pointing
to the `HostElasticIp` output.

### 5. The certificate (us-east-1, by hand)

```bash
aws acm request-certificate --region us-east-1 --domain-name app.quiroflow.com --subject-alternative-names '*.quiroflow.com' --validation-method DNS --profile quiroflow-prod
```

```bash
aws acm describe-certificate --region us-east-1 --certificate-arn <arn> --query 'Certificate.DomainValidationOptions[].ResourceRecord' --profile quiroflow-prod
```

Add the CNAME it prints to Netlify DNS and wait for `ISSUED`.

### 6. CloudFront

Put the ARN in `cdk.json` under `"context"` (`"appCertificateArn": "arn:aws:acm:us-east-1:353744712717:certificate/…"`)
in a PR. An ARN is not a secret. Do not pass it with `-c` on the command
line: a later deploy without it would **delete the distribution**. Then:

```bash
npx cdk diff QuiroflowProd --profile quiroflow-prod
```

```bash
npx cdk deploy QuiroflowProd --profile quiroflow-prod
```

`app.quiroflow.com` keeps pointing at Netlify until its CNAME is changed to
the `DistributionDomainName` output. That change, and a `*.quiroflow.com`
CNAME for the clinic subdomains, belong to the cutover.

### 7. Cutover: crons

In the same hour that the 18 HTTP pg_cron jobs are unscheduled on Supabase,
set `"cronsEnabled": true` in `cdk.json` (in a PR, for the same reason as the
ARN), then:

```bash
npx cdk deploy QuiroflowProd --profile quiroflow-prod
```

The database move itself (dump, restore, roles, cutover order) belongs to
`scripts/aws-migration/`, not here.

### What the owner approves

- Credentials for both accounts (step 0).
- Bootstrapping two environments, both in eu-west-1 (step 1).
- Each `cdk deploy`, after reading its `cdk diff`. The deploy in step 3
  starts the monthly cost.
- The app secrets in Secrets Manager (step 4), and confirming the SNS alarm
  email.
- In Netlify DNS: `origin.quiroflow.com` A record, ACM validation CNAME, and
  at cutover the `app` and `*` CNAMEs.
- The ACM certificate request in us-east-1 (step 5).
- Turning the crons on at cutover (step 7).
- That a GitHub release may deploy: the `quiroflow-prod-github-deploy` role
  trusts this repository's tags and `main`. Using it needs a workflow change
  (not in this PR).

## Monthly cost (eu-west-1, on demand, 730 h)

Prices are from the AWS Price List API on 17 Dec 2026.

| Resource | Price | Per month |
|---|---|---|
| RDS db.t4g.small, single-AZ, PostgreSQL | $0.035/h | $25.55 |
| RDS gp3 storage, 20 GiB | $0.127/GB-month | $2.54 |
| RDS automated backups, 7 days | free up to the database's size | $0 |
| Performance Insights, 7 days | free tier | $0 |
| EC2 t4g.small | $0.0184/h | $13.43 |
| EBS gp3, 30 GiB | $0.088/GB-month | $2.64 |
| Public IPv4 (Elastic IP in use) | $0.005/h | $3.65 |
| Secrets Manager, 2 secrets | $0.40 each | $0.80 |
| S3: files, dumps, deploy bundles, plus the vault copies (a few GB each) | $0.023/GB-month + requests | ~$1–2 |
| ECR, ~3 GB of app images | $0.10/GB-month | ~$0.30 |
| SQS, ~0.7 M requests (ticks, long polls, deletes) | first 1 M free | $0 |
| EventBridge Scheduler, ~0.2 M invocations | first 14 M free | $0 |
| CloudFront: transfer and requests | 1 TB and 10 M requests free | $0 |
| CloudFront Functions | 2 M free, then $0.10/M | ~$0–0.30 |
| CloudWatch: 10 alarms, 3 agent metrics | free tier (10 + 10) | $0 |
| SNS email, SSM parameter, document and Session Manager, ACM, S3 gateway endpoint, AWS-managed KMS keys | free | $0 |
| CDK bootstrap (2 environments) | | ~$0.05 |
| **Total** | | **≈ $50–52** |

What would change it: Multi-AZ RDS (+~$28), WAF (+$5 plus $1 per rule), RDS
log exports or CloudFront logs to CloudWatch (per GB), and a NAT gateway
(+~$35, deliberately avoided). A one-year reservation of the database and a
Compute Savings Plan on the host would take roughly a quarter off the two
biggest lines, once the size has proven right.

## Deliberately not here

- **Multi-AZ RDS, a staging account and a second host.** The decision for
  now is one stack. Each is a small change later.
- **WAF.** It costs at least ~$6 a month. CloudFront plus an origin that only
  CloudFront can reach is the baseline.
- **VPC flow logs, S3 access logs, RDS log exports and CloudFront logs.**
  They cost money per GB. Add them when someone will read them.
- **Restricting origin traffic to this one distribution** (a secret header
  from CloudFront that Caddy checks). The prefix list admits any CloudFront
  distribution. A header would close that gap, and its value belongs in
  Secrets Manager, not in this public repository.
- **The release workflow** that builds the image, uploads `compose/` and
  sends the `quiroflow-deploy` command. The role it needs is here; the
  workflow belongs with the compose files.
