# QuiroFlow on AWS: the CDK app

The production stack for app.quiroflow.com on AWS, as code. It is deployed,
and it has been production since the 19 Dec 2026 cutover. Running
`cdk deploy` is still the owner's decision; the exact commands are under
[Deploying](#deploying), which reads as the first-time setup it was written
for.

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

Five stacks, all in **eu-west-1**:

| Stack | Account | Holds |
|---|---|---|
| `QuiroflowBackupVault` | quiroflow-backups `901869887818` | The copy of backups and files that prod cannot delete |
| `QuiroflowProd` | quiroflow-prod `353744712717` | Everything that runs, CloudFront included |
| `QuiroflowEmail` | quiroflow-prod `353744712717` | What SES did with each email, told to the app |
| `QuiroflowManagementTrail` | the organization's management account `881777829440` | The record of what is done there, and nothing else |
| `QuiroflowTrailReview` | quiroflow-backups `901869887818` | The daily look at both audit trails |

Two things live in **us-east-1**: CloudFront's ACM certificate, which you request
once by hand (step 5), and the delivery of its [access logs](#access-logs), which
`bin/access-logs.ts` turns on. Neither is in a stack, because a CloudFormation stack in
us-east-1 needs a CDK bootstrap there. That bootstrap is an S3 bucket and an
ECR repository, which are regional resources the org's SCP keeps out of
us-east-1. CloudFront itself is global, so it is declared in the eu-west-1
stack. The only Lambda is the daily trail review, which serves nobody (a test
checks this), and there is no Lambda@Edge and no cross-Region anything.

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
| `BackupsBucket` | Nightly `pg_dump` ([`infra/docker/backup`](../docker/backup), a systemd timer on the host): kept 35 days, replicated to the vault. The host can write and read here but **not delete**. | |
| `DeployBucket` | What a release ships, under `compose/`. Versioned, so a bad bundle can be put back. | |
| `AccessLogsBucket` | CloudFront's [access logs](#access-logs): kept 30 days, not versioned, not replicated. Only the log delivery can write to it, and neither the host nor a release can read it. Empty until the delivery is turned on. | |
| `ReplicationRole` | S3 replication to the vault, with no other permissions | |
| `AppRepository` | ECR `quiroflow/app`, scan on push, keeps the last 20 images | Third-party images are pulled from their own registries. |
| `CronQueue` and `CronDeadLetterQueue` | SQS, SSE, TLS only. Ticks live for 1 hour; after 3 failed tries a tick moves to the DLQ (kept 14 days) | |
| `ScheduleGroup` and 18 `Cron-*` schedules | EventBridge Scheduler, one per HTTP cron, from [`lib/crons.ts`](lib/crons.ts). UTC, created **DISABLED** | See [Crons](#crons). |
| `SchedulerRole` | `sqs:SendMessage` on those two queues, nothing else | |
| `AppEnvSecret` | Secrets Manager `quiroflow/prod/app-env`: the app's environment as one JSON object | Created with a random placeholder. You fill it in (step 4). |
| `rds-master` secret | `quiroflow/prod/rds-master`, generated, user `postgres` | The migrations own and grant objects as `postgres`, as on Supabase. |
| `InfraConfig` | SSM parameter `/quiroflow/prod/infra`: bucket names, queue URL, DB endpoint, secret ids and the host's instance id, as JSON | Free, and not secret. The host turns it into `infra.env` on every deploy; the release workflow reads it to find the image repository, the bucket and the host. |
| `HostRole` | Read/write on the storage bucket; put/read on backups; read on `deploy/compose/*`; read on its two secrets and the parameter; consume the cron queue; pull from its ECR repo; publish to the alarm topic (the backup job's failure email); CloudWatch agent; SSM Session Manager | Least privilege. |
| `GitHubOidc` and `GitHubDeployRole` | GitHub Actions OIDC (no stored keys) for `ColumnaQuiro/quiroflow` on **tags and `main` only**. It can push the app image, write `compose/` in the deploy bucket, run **only** the `quiroflow-deploy` SSM document on **only** this host, open **only** the `quiroflow-db-tunnel` session to it, read the parameter, and list and read (never change) the cron schedules. | A release cannot run arbitrary commands on the host, open a shell, or forward to anything but the database. Pull requests from forks get no token. Used by [`deploy-aws.yml`](../../.github/workflows/deploy-aws.yml), see [Releases](#releases). |
| `AppMailRole` | `quiroflow-prod-app-mail`: send email through SES as quiroflow.com, nothing else. The host assumes it and hands the app its credentials ([`infra/docker/host`](../docker/host)) | The app container cannot reach the host's own role: only Storage and the cron consumer can. |
| `Trail` | CloudTrail, every Region, management events only (the free first copy), written to the vault account | Prod's credentials cannot erase the record of what they did. |
| `DeployDocument` | SSM command document that runs `/opt/quiroflow/bin/deploy.sh` | |
| `DbTunnelDocument` | SSM Session document `quiroflow-db-tunnel`: forwards a port on the caller to the database's endpoint and port, both fixed in the document | The database has no route in from outside the VPC; this is how a release's checks reach it, through the host (and `migrate.yml`, once it targets RDS). |
| `Edge` (only with `appCertificateArn`) | CloudFront for `app.quiroflow.com`, `api.quiroflow.com` (the mobile app's Supabase URL) and `*.quiroflow.com`: HTTP/2 and HTTP/3, TLS 1.2 (2021 policy) or newer, Price Class 100. The origin is `origin.quiroflow.com` over HTTPS with a 60 s timeout. Default behaviour: no caching, every viewer header except Host. `/_nuxt/*` is cached with the query string in the key. `/book/*` is cached only as the origin's `Cache-Control` allows, keyed by host, language (es/en/fr) and every query string. Two CloudFront Functions do the rest (see below). | |
| `AlarmTopic` and 11 alarms | SNS email to hola@quiroflow.com. Host: CPU, memory, disk, system check (with automatic **EC2 recover**), instance check. Database: CPU, free storage, freeable memory. Crons: oldest tick older than 10 min (the consumer has stopped), anything in the DLQ. Backups: no successful dump (`QuiroFlow/Backups` `DumpSucceeded`) in 30 hours, no data counting as none. | The first 10 alarms are free; the eleventh is $0.10 a month. The backup alarm also fires ~30 hours after the first deploy if no release has installed the timer by then. |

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

A third bucket, `quiroflow-vault-trail-901869887818`, holds CloudTrail from
prod and from the management account: locked for 90 days, deleted after 400.
**Deploy this stack before the one with a new trail**: CloudTrail checks the
bucket when it is created.

### QuiroflowManagementTrail

One trail, `quiroflow-management`: every Region, management events only (the
free first copy). That account runs nothing but can enter the other two, so
what is done in it is recorded where it cannot be erased from there. It has no
CDK bootstrap and does not need one:
`cdk deploy QuiroflowManagementTrail --profile quiroflow-mgmt`.

### QuiroflowTrailReview

Every day at 06:30 UTC a small Lambda reads what both trails wrote in the last
24 hours and emails hola@quiroflow.com **only when something stands out**: the
trail stopped or changed, no log arriving, root used, somebody unknown, the
host's credentials used from another address, new users, keys or permissions,
a way in opened to the host or the database, backups or bucket protection
changed, or 20 denied calls by one actor. The rules are in
[`trail-review/rules.mjs`](trail-review/rules.mjs); a `cdk deploy` shows up in
the next morning's email if it touches one of them, which is intended.

It replaced GuardDuty on 27 Dec 2026 (the owner's choice). What was given up:
it looks once a day, not every few minutes, and it does not see network
traffic. Two alarms cover the review itself: it failed, or it did not run.

To see what it would say about the last 24 hours without emailing anybody:

```bash
aws lambda invoke --function-name quiroflow-trail-review --cli-binary-format raw-in-base64-out \
  --payload '{"dryRun":true}' --profile quiroflow-backups --region eu-west-1 /dev/stdout
```

### QuiroflowEmail

The SES configuration set `quiroflow-prod`, which the app's sends name; the SNS
topic `quiroflow-prod-ses-events`, where SES reports deliveries, opens, clicks,
bounces, complaints and rejections; and the topic's HTTPS subscription to
`https://app.quiroflow.com/api/webhooks/ses`. An alarm emails when the app is
not taking them. The set also has SES stop trying an address that bounced for
good or complained.

It is a stack of its own so that deploying it cannot touch the host. The
sending identity (domain, DKIM, MAIL FROM) is still made by hand.

Turning it on, in this order:

1. In `quiroflow/prod/app-env`, set `NUXT_SES_EVENTS_TOPIC_ARN` to
   `arn:aws:sns:eu-west-1:353744712717:quiroflow-prod-ses-events`.
2. Publish a release that has `/api/webhooks/ses`. Nothing is sent differently
   yet.
3. `npx cdk deploy QuiroflowEmail --profile quiroflow-prod`. SNS asks the app to
   confirm the subscription, and the app does it by itself. Check that SNS >
   Subscriptions says **Confirmed**; if it says Pending, press
   **Request confirmation**.
4. Set `NUXT_SES_CONFIGURATION_SET` to `quiroflow-prod` in the same secret and
   run the "Deploy to AWS" workflow again for the same tag. **Never before step
   3**: SES refuses every email that names a set it does not have.
5. Send a patient email from a clinic that goes through SES, open it and click
   a link, and check that its row in `email_messages` has `delivered_at`,
   `first_opened_at` and `first_clicked_at`. For a bounce, send to
   `bounce@simulator.amazonses.com`.
6. Before more clinics send through SES, load the addresses that Resend and
   Brevo already know are dead into SES > Suppression list (bulk actions take a
   CSV of `address,BOUNCE` or `address,COMPLAINT`): both providers' own lists,
   plus `email_messages` where `bounce_kind = 'Permanent'` or `complained_at` is
   set. They are patients' addresses: keep the file out of the repository and
   delete it afterwards. SES reviews an account at 5% bounces and stops it at
   10%, US clinics included.
7. Set `NUXT_EMAIL_SES_REGIONS` to `us,eu` and run the workflow again.

To go back, put the variable from step 7 (or step 4) as it was and run the
workflow again.

### The origin's shared header

The security group admits all of CloudFront, which is every AWS customer's
distributions. So ours also sends `X-Origin-Verify`, and Caddy answers 403
without it. The value is `ORIGIN_VERIFY` in the app-env secret, read by
CloudFormation (never in the template) and by the host. The order matters:

1. Add `ORIGIN_VERIFY` (`openssl rand -hex 32`) to `quiroflow/prod/app-env`.
   The host does not read it until its next deploy or reboot.
2. `cdk deploy QuiroflowProd`, and wait for the distribution to be `Deployed`.
3. Publish a release. Caddy asks for the header from then on.

**A reboot between 1 and 2, with a Caddyfile that checks the header, refuses
every request**, so do them together. To stop checking in a hurry, remove the
field from the secret and run the `quiroflow-deploy` document. CloudFormation
does not notice a changed secret by itself: to rotate the value, stop checking,
change it, update the distribution, and check again.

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

### Access logs

One line for each request that reaches CloudFront, so that "who tried this, and
what did they get?" has an answer. Kept **30 days** in
`quiroflow-prod-access-logs-353744712717`, then deleted (S3 does it once a day,
so a file can last a day more).

Each line has the date and time, the IP address, the method, the host, the path
and the result. It has no query string, `Referer` or cookies, and the path is
not CloudFront's own field: the two functions above write it with `*` in place
of a file's name in Storage, the code of a private link (`/doc/*`, `/v/*`), and
anything encoded or that looks like a key. A new route with a `[token]` or
`[code]` has to be added to `PRIVATE_LINKS` in
[`lib/cloudfront-functions.ts`](lib/cloudfront-functions.ts); a test fails until
it is. `/_nuxt/*` runs no function, and neither does a request CloudFront
answers itself (http to https), so those have no path (`-`).

The stack makes the bucket and the functions. The delivery is separate, because
its API exists only in us-east-1, where the SCP refuses CloudFormation. So a
`cdk deploy` alone records nothing. With the owner's go-ahead, in this order:

```bash
npx tsx bin/access-logs.ts check
```

runs both functions in AWS on a temporary copy that no visitor reaches, and
deletes it. A function that fails there would fail on every request. Then deploy
`QuiroflowProd` (read the warning about `Host` in [Deploying](#deploying)), and:

```bash
npx tsx bin/access-logs.ts on
```

`status` says whether it is on, and `off` stops it; what is already written goes
within the 30 days. Changes can take up to 12 hours to apply. To read a day:

```bash
aws s3 cp --recursive s3://quiroflow-prod-access-logs-353744712717/AWSLogs/353744712717/CloudFront/2027/01/15/ ./access-logs --profile quiroflow-prod
```

The files are gzipped, one JSON object per line. The path is in
`viewer-request-log-data`, percent-encoded (`%2F` is `/`). They hold IP
addresses, so delete the copy when you are done.

## Interface with the compose files (`infra/docker`)

The host knows one name: the SSM parameter `/quiroflow/prod/infra`.
`/opt/quiroflow/bin/deploy.sh` (in [`lib/host-bootstrap.ts`](lib/host-bootstrap.ts))
runs at every boot and on every release. It does this:

1. Writes the parameter's JSON to `/opt/quiroflow/compose/infra.env`. Keys:
   `AWS_REGION`, `APP_URL`, `ORIGIN_HOST`, `STORAGE_BUCKET`, `BACKUPS_BUCKET`,
   `DEPLOY_BUCKET`, `CRON_QUEUE_URL`, `DB_HOST`, `DB_PORT`,
   `DB_MASTER_SECRET_ID`, `APP_ENV_SECRET_ID`, `ECR_REGISTRY`, `APP_IMAGE`,
   `API_HOST`, `REALTIME_DB_HOST`, `REALTIME_DB_PORT`, `HOST_INSTANCE_ID`.
   `infra/docker/compose.yaml` refuses to start without `ORIGIN_HOST`,
   `STORAGE_BUCKET` and `DB_HOST`. Values with a password in them
   (`*_DATABASE_URL`, the JWT keys) belong in the app-env secret, which is
   read second and wins.
2. Syncs `s3://quiroflow-prod-deploy-353744712717/compose/` into
   `/opt/quiroflow/compose/` with `--delete`. The bundle is `compose.yaml`
   and `Caddyfile` from `infra/docker`, the backup job's script, units and
   installer under `backup/`, and `release.env` (`APP_IMAGE` pinned to the
   release's commit). `compose.local.yml` (the developer override) is
   skipped. With no compose file there, deploy.sh exits 0 and does nothing.
3. Writes the secret `quiroflow/prod/app-env` (a JSON object) to `app.env`,
   one `KEY=value` per line. A value that contains a newline (a PEM key) must
   be stored base64-encoded.
4. Logs in to ECR, then runs
   `docker compose --env-file infra.env --env-file app.env --env-file release.env pull`
   and `up -d --remove-orphans`. `release.env` is read last, so the image is
   the release's even at boot; before the first release there is none and
   `APP_IMAGE`'s bare repository (`:latest`) stands. The Caddyfile is a bind
   mount, which `up -d` does not reload, so when the sync changed it
   deploy.sh also runs `docker compose restart caddy`.
5. Runs `backup/install.sh`, which installs or updates the nightly dump's
   systemd timer (idempotent).
6. Waits up to three minutes for the app container's health check
   (the image's `HEALTHCHECK`) and **fails** if it is not healthy, which fails
   the SSM command and the release that sent it.

deploy.sh is written by user data, which runs once, at the first boot: a
change to it in [`lib/host-bootstrap.ts`](lib/host-bootstrap.ts) reaches a
**new** host only. On a running host, replace the file by hand (Session
Manager) or replace the host.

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
- **A cron consumer** reads `CRON_QUEUE_URL` (see below): the compose
  service `cron`, running `scripts/cron-consumer.mjs` from the app image
  (PR #1724). The `worker` service is a different thing, the pg_net outbox
  replacement. Keep `cronsEnabled` false until the consumer runs, or the
  queue fills and the backlog alarm fires.
- **The nightly `pg_dump`** to `BACKUPS_BUCKET` is a systemd timer on the
  host, not a container: [`infra/docker/backup`](../docker/backup)
  (PR #1725), installed by deploy.sh from the bundle.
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

On Supabase, pg_cron jobs called each `*-cron` endpoint with `net.http_post`.
On AWS, each one is an EventBridge Scheduler schedule (the list is
[`lib/crons.ts`](lib/crons.ts), copied from production's `cron.job` on
17 Dec 2026, plus `outbox-worker-minute`, the backstop for the outbox worker
added the day after). Each schedule puts this message on `quiroflow-prod-cron`:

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

**The schedules were created DISABLED**, so that they and Supabase's pg_cron
would not both send every reminder. They were switched on at the cutover
(step 7), and `"cronsEnabled": true` in `cdk.json` keeps them on. To add a
cron: an entry in `lib/crons.ts`, then `cdk deploy QuiroflowProd`. Until that
deploy, `deploy-aws.yml` refuses any release that ships the endpoint.

## Deploying

All of this was run for the 19 Dec 2026 cutover; it stays as the record of
how the stack was set up, and for rebuilding it. Each `cdk deploy` still needs
the owner's go-ahead. Run the commands from `infra/cdk`.

> **A deploy that changes `Host` stops production.** `deploy.sh` lives in the
> instance's user data, so any edit to `lib/host-bootstrap.ts` makes
> CloudFormation stop and start the server, for a script a running host never
> reads again. `cdk diff` shows it as `HostInstanceId` "known after apply".
> The live stack still has the user data of 19 Dec 2026, so this is true of
> the next deploy. To deploy without the outage, make a change set from
> `cdk.out/QuiroflowProd.template.json` with the live stack's `UserData` put
> back, check that it lists no `AWS::EC2::Instance`, and execute that.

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
aws acm request-certificate --region us-east-1 --domain-name app.quiroflow.com --subject-alternative-names '*.quiroflow.com' '*.app.quiroflow.com' --validation-method DNS --profile quiroflow-prod
```

```bash
aws acm describe-certificate --region us-east-1 --certificate-arn <arn> --query 'Certificate.DomainValidationOptions[].ResourceRecord' --profile quiroflow-prod
```

Add the CNAMEs it prints to Netlify DNS and wait for `ISSUED`.
`*.app.quiroflow.com` is not optional: clinic booking pages live at
`<slug>.app.quiroflow.com`, and `*.quiroflow.com` matches one label only.
The certificate in `cdk.json` (`68a46424-…`, 19 Dec 2026) has all three
names; the first one (`7a84c1a8-…`) lacked the clinic wildcard.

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

`app.quiroflow.com` keeps pointing at Netlify until its record is changed to
the `DistributionDomainName` output. That change, and `api`, `developers` and
`*.app` CNAMEs (the clinic subdomains), belong to the cutover:
`docs/aws/migration-runbook.md`.

### 7. Cutover: crons

In the same hour that the HTTP pg_cron jobs are unscheduled on Supabase,
set `"cronsEnabled": true` in `cdk.json` (in a PR, for the same reason as the
ARN), then:

(Done: `cdk.json` has had it since the 19 Dec 2026 cutover, when the
schedules were enabled through the API. Without it in `cdk.json`, the next
`cdk deploy` would quietly set every schedule back to DISABLED.)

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
- That a GitHub release deploys here: the repository variable
  `AWS_DEPLOY_ENABLED` and the secret `AWS_DB_URL` (see [Releases](#releases)),
  at cutover.

## Releases

[`.github/workflows/deploy-aws.yml`](../../.github/workflows/deploy-aws.yml)
ships a **published GitHub release** here, as
[`deploy.yml`](../../.github/workflows/deploy.yml) ships it to Netlify. It is
**off until cutover**: every job runs only when the repository variable
`AWS_DEPLOY_ENABLED` is `true`. It does not touch `deploy.yml` or
`migrate.yml`: at cutover, `deploy.yml` has to stop deploying releases to
Netlify and `migrate.yml` has to apply migrations to RDS (through the same
tunnel action, which sets the `DB_URL` the scripts read first). Until then a
merged migration reaches RDS only by hand, and the release's migration check
stops the deploy until it has.

Each run, as `quiroflow-prod-github-deploy` (OIDC, no keys):

1. **checks** (x64): opens an SSM tunnel to RDS through the host
   ([`.github/actions/rds-tunnel`](../../.github/actions/rds-tunnel)), then
   `check:migrations-applied` against RDS and `check:crons-scheduled` with
   `CRON_SCHEDULER=eventbridge` (every `*-cron` endpoint needs an **ENABLED**
   schedule in this group).
2. **image** (native arm64, beside the checks): builds the Dockerfile
   (`NITRO_PRESET=node-server`) and pushes `quiroflow/app:<commit sha>`;
   skipped when that tag is already in ECR.
3. **ship**: syncs `compose.yaml`, `Caddyfile`, `backup/` and `release.env` to
   `compose/` (with `--delete`), sends `quiroflow-deploy` to the host and waits
   for it. Any failure fails the run, and so does a host that reports another
   release than the one being shipped.

   `release.env` and `compose.yaml` are padded with a comment to a size no
   other run has. The host born on the cutover syncs without
   `--exact-timestamps`, so it skips a file whose size has not changed: it
   stayed on v1.163.0 through v1.164.0 and v1.165.0, with both runs green.
   `host-bootstrap.ts` has the flag now, but that reaches a **new** host only.
   Until this one is replaced, an edit to the `Caddyfile` or `backup/` that
   keeps the file's length is still skipped.

What it needs at cutover:

- **Variable** `AWS_DEPLOY_ENABLED` = `true`.
- **Secret** `AWS_DB_URL`: the master user's URL,
  `postgresql://postgres:<password>@<DatabaseEndpoint>:5432/postgres?sslmode=require`,
  with the password from Secrets Manager `quiroflow/prod/rds-master`. Only its
  user, password and database are used; the tunnel replaces host and port.
  A **repository** secret, not an organization one. If the master password
  is rotated, update it.

A rollback is the same workflow run by hand from `main` with an older tag as
`ref`: the image is already in ECR, so it only re-points `release.env`. Before
cutover, a manual run with `skip_cron_check` deploys while the schedules are
still DISABLED (it still needs the variable set).

The host's stderr is not printed in the run's log, because the repository and
its logs are public; the log gives the SSM command id to read it with.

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
| S3: CloudFront access logs, 30 days (delivery to S3 is free) | $0.023/GB-month + requests | cents |
| ECR, ~3 GB of app images | $0.10/GB-month | ~$0.30 |
| SQS, ~0.7 M requests (ticks, long polls, deletes) | first 1 M free | $0 |
| EventBridge Scheduler, ~0.2 M invocations | first 14 M free | $0 |
| CloudFront: transfer and requests | 1 TB and 10 M requests free | $0 |
| CloudFront Functions | 2 M free, then $0.10/M | ~$0–0.30 |
| CloudWatch: 12 alarms, 5 custom metrics (3 agent, 2 backup) | 10 alarms and 10 metrics free, then $0.10 per alarm | $0.20 |
| SNS email, SSM parameter, document and Session Manager, ACM, S3 gateway endpoint, AWS-managed KMS keys | free | $0 |
| CDK bootstrap (2 environments) | | ~$0.05 |
| **Total** | | **≈ $50–52** |

What would change it: Multi-AZ RDS (+~$28), WAF (+$5 plus $1 per rule), RDS
log exports (per GB), and a NAT gateway
(+~$35, deliberately avoided). A one-year reservation of the database and a
Compute Savings Plan on the host would take roughly a quarter off the two
biggest lines, once the size has proven right.

## Deliberately not here

- **Multi-AZ RDS, a staging account and a second host.** The decision for
  now is one stack. Each is a small change later.
- **WAF.** It costs at least ~$6 a month. CloudFront plus an origin that only
  CloudFront can reach is the baseline.
- **VPC flow logs, S3 access logs and RDS log exports.** They cost money per GB. Add them when someone will read them.
- **Restricting origin traffic to this one distribution** (a secret header
  from CloudFront that Caddy checks). The prefix list admits any CloudFront
  distribution. A header would close that gap, and its value belongs in
  Secrets Manager, not in this public repository.
- **A deploy that keeps the old containers until the new ones are healthy.**
  One host means a restart: `up -d` replaces the app container, and a release
  costs a few seconds of 502s from CloudFront. A second host behind a load
  balancer is the fix, and the cost.
