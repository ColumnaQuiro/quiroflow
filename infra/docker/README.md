# QuiroFlow on AWS: the containers

The app and the parts of Supabase it uses, as one Docker Compose stack for a
single EC2 t4g.small (2 GB, arm64, with swap) in eu-west-1. Postgres is RDS
and files are S3, both outside this stack. CloudFront sits in front. The plan
and its reasons are in the migration doc (Claude Doc `HcLTwKcqpgQVZosf9ckqA1`).

**This is production since 19 Dec 2026.** A published release builds the
image and runs this stack on the host (`.github/workflows/deploy-aws.yml`).
A plain `npm run build` still defaults to the `netlify` preset; the image sets
`NITRO_PRESET=node-server` itself.

| File | What it is |
| --- | --- |
| `../../Dockerfile` | The app image: `nuxt build` with `NITRO_PRESET=node-server`, run as `node` (uid 1000) |
| `compose.yaml` | The stack: app, worker, cron, GoTrue, PostgREST, Storage, Realtime, Caddy |
| `Caddyfile` | TLS, and the routing Supabase's Kong does today |
| `.env.example` | Every variable `compose.yaml` reads, and where each comes from on the box |
| `compose.local.yml`, `local.env.example` | Additions for a local run (MinIO for S3, the local Postgres) |

## Services

| Service | Image | Listens (inside the network) | Public path | Memory limit |
| --- | --- | --- | --- | --- |
| `app` | `quiroflow-app` (this repo) | 3000 | every host but the API's | 640 MiB |
| `worker` | `quiroflow-app` | none | none | 128 MiB |
| `cron` | `quiroflow-app` | none | none | 96 MiB |
| `auth` | `supabase/gotrue:v2.200.0` | 9999 | `/auth/v1/*` | 96 MiB |
| `rest` | `postgrest/postgrest:v14.5` | 3000 | `/rest/v1/*` | 160 MiB |
| `storage` | `supabase/storage-api:v1.112.1` | 5000 | `/storage/v1/*` | 192 MiB |
| `realtime` | `supabase/realtime:v2.191.1` | 4000 | `/realtime/v1/*` | 384 MiB |
| `caddy` | `caddy:2.11.9-alpine` | 80, 443 | all of the above | 96 MiB |
| `caddy-ca` | `caddy:2.11.9-alpine` | none (copies Caddy's CA for the app, then exits) | none | none |

Only Caddy publishes ports. The image versions are the ones production runs on
Supabase as of 17 Dec 2026 (GoTrue's `/health`, Storage's `/version`, and
PostgREST's `application_name` in `pg_stat_activity`). Realtime does not report
its version, so it is the newest release, which includes the newest Realtime
migration production has applied.

### Memory budget

The limits add up to 1792 MiB, on a box with roughly 1.8 GiB left after the
kernel and Docker. The limits do not
reserve anything. They stop one service from taking the box down, and the swap
file covers the rare moment when several peak together. Measured at idle in a
local run, after the smoke test: Realtime 258 MiB, Storage 120 MiB, the app
115 MiB, PostgREST 77 MiB, the cron consumer about 50 MiB, GoTrue 25 MiB, Caddy 17 MiB. Storage is the one
closest to its limit; it is the first to raise if uploads get large.
Node's heap is capped below each container's limit (`--max-old-space-size`), so
the app collects its garbage instead of being killed by the OOM killer.

If the box swaps all the time (`vmstat 5`, `si`/`so` columns), the cheapest
fix is a t4g.medium, not tighter limits.

## How a request reaches a service

CloudFront serves `app.quiroflow.com` and `api.quiroflow.com` (and whatever
else it is given) and connects to one origin, `origin.quiroflow.com`, which is
Caddy on the box. CloudFront sends `Host: origin.quiroflow.com` and the name
the visitor asked for in `X-Viewer-Host`. Caddy reads that name and routes on
it: `$API_HOST` goes to the Supabase services below, anything else to the app.
Each upstream sees the visitor's name as `Host` and `X-Forwarded-Host`, as it
would behind Netlify or Kong.

The visitor's address comes from `CloudFront-Viewer-Address` (`ip:port`) and
is passed on as `X-Forwarded-For`. That header is believed from any address
(`TRUSTED_PROXIES`), which is safe only while port 443 is open to CloudFront
alone.

The app's own server-side calls to Supabase do not leave the box: inside the
network `$API_HOST` is an alias of Caddy, which answers it on a second site
with a certificate from its own CA. The app trusts that CA
(`NODE_EXTRA_CA_CERTS`). Caddy keeps that certificate readable by root only,
so the one-shot `caddy-ca` service copies it to the `caddy_ca` volume, and the
app starts after it.

## The API host does Kong's job

`https://api.quiroflow.com` is already the Supabase URL the mobile app ships
with, along with the publishable key `sb_publishable_…`. Nothing behind Kong
understands an `sb_` key: Kong turns it into a JWT. The Caddyfile does the same:

- `apikey` = `SUPABASE_PUBLISHABLE_KEY` becomes `Authorization: Bearer $ANON_KEY`
- `apikey` = `SUPABASE_SECRET_KEY` becomes `Authorization: Bearer $SERVICE_ROLE_KEY`
- `apikey` is a JWT (a legacy key) becomes `Authorization: Bearer <it>`

This happens only when the request has no `Authorization` of its own: a
signed-in user's token is passed on untouched. The key can also arrive as
`?apikey=` (the Realtime websocket). Any other key gets a 401, as with Kong's
key-auth, except on the routes Kong leaves open: GoTrue's `verify`, `callback`,
`authorize`, `.well-known`, SAML and OAuth endpoints, and all of `/storage/v1`.
`/rest/v1/` (the OpenAPI document of the whole schema) needs the secret key, as
on Supabase today. `/realtime/v1/api/tenants` and `/realtime/v1/api/openapi`
are refused. CORS preflights are answered by Caddy, and every API response
carries `Access-Control-Allow-Origin: *`.

So **`SUPABASE_PUBLISHABLE_KEY` must stay `sb_publishable_YcvVhzmzvUvhf4vfv2edKg_PmQrl7To`**,
the value compiled into every installed app.

## Run it locally

You need the local Supabase stack running (`supabase start`, Postgres on
54322), Docker with buildx, and about 6 GB of Docker memory for the image
build.

**Use a copy of the database, never the shared one.** GoTrue, Storage and
Realtime apply their own migrations when they start, at versions newer than the
Supabase CLI's. The Postgres on 54322 is shared by every worktree on the
machine. So copy it into its own database on the same server, and drop the copy
when you are done:

```bash
docker exec supabase_db_quiroflow psql -U supabase_admin -d postgres -c "create database quiroflow_aws_smoke"
```

```bash
docker exec supabase_db_quiroflow sh -c "pg_dump -U supabase_admin -d postgres --exclude-extension=pg_cron --exclude-extension=pg_net --exclude-schema=_realtime --exclude-schema=cron --exclude-schema=net | psql -q -U supabase_admin -d quiroflow_aws_smoke"
```

```bash
docker exec supabase_db_quiroflow psql -U supabase_admin -d quiroflow_aws_smoke -c "create schema if not exists _realtime authorization supabase_admin"
```

pg_cron can only live in one database, so it stays out. `_realtime` is created
empty so that this stack's Realtime seeds its own tenant instead of reusing the
local stack's, which points at the shared database.

**Keep this stack's Realtime running only while you test it.** Replication
slots belong to the whole server, not to one database. This Realtime takes the
same two (temporary) slot names as the Supabase CLI's own Realtime, so while it
runs, Realtime for every other worktree on the machine cannot take them. They go
away as soon as it stops (`... stop realtime`).

Then build and start it, from this directory. The worker is left out locally
(profile `worker` in `compose.local.yml`):

```bash
../../scripts/heavy-queue.sh docker buildx build --platform linux/arm64 --load -t quiroflow-app:local ../..
```

The image's `nuxt build` is as heavy as `npm run build` (its heap is capped at
4 GB), so it goes through the same one-at-a-time queue. Stopping a build with
Ctrl-C stops the client, not always BuildKit: check nothing is still building
before starting another, or the two run out of memory together.

```bash
cp local.env.example local.env
```

```bash
docker compose -p quiroflow-aws-smoke --env-file local.env -f compose.yaml -f compose.local.yml up -d
```

The app is at https://app.localhost:8443 and the API at https://api.localhost:8443,
served with Caddy's own local certificate authority, which the browser will warn
about. There is no CloudFront locally, so the browser talks to Caddy on those
names directly (`ORIGIN_HOST=app.localhost:8443` in `local.env`). Check it:

```bash
curl -k https://api.localhost:8443/auth/v1/health -H "apikey: sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH"
```

To stop it and remove the copy:

```bash
docker compose -p quiroflow-aws-smoke --env-file local.env -f compose.yaml -f compose.local.yml down -v
```

```bash
docker exec supabase_db_quiroflow psql -U supabase_admin -d postgres -c "drop database quiroflow_aws_smoke with (force)"
```

## On the box

The CDK app (`infra/cdk/`) owns the instance and its `deploy.sh` runs, beside
this file (synced to the box under the same name):

```bash
docker compose --env-file infra.env --env-file app.env pull
```

```bash
docker compose --env-file infra.env --env-file app.env up -d --remove-orphans
```

What it needs from this stack:

- **Ports:** 80 and 443/tcp, on Caddy only. 443 open to CloudFront's origin
  prefix list only, and answered only with our distribution's
  `X-Origin-Verify` (`ORIGIN_VERIFY` in the app-env secret; infra/cdk/README.md,
  "The origin's shared header"). 80 open for Let's Encrypt's HTTP-01 challenge; everything else
  on 80 is redirected to HTTPS.
- **DNS:** `origin.quiroflow.com` (`ORIGIN_HOST`) resolving to the box, so
  Caddy can get its certificate. CloudFront connects to it over HTTPS.
- **Instance metadata:** `HttpPutResponseHopLimit: 2`. Storage reaches S3, and
  `cron` reaches SQS, with the instance role through IMDS, and from inside a container that is one hop more
  than the default of 1 allows.
  Only those two may: their addresses are fixed in `compose.yaml` and
  `host/metadata-firewall.sh` refuses the rest. The app has its own
  credentials, which can only send email: `host/app-credentials.sh` renews them
  every 15 minutes in `/opt/quiroflow/app-aws`. `host/install.sh` sets both up
  on every deploy, and leaves the firewall off if the credentials cannot be
  made (`systemctl status quiroflow-app-credentials` says why).
- **Instance role:** `s3:GetObject`, `PutObject`, `DeleteObject`, `ListBucket`,
  `AbortMultipartUpload` and `ListMultipartUploadParts` on the Storage bucket;
  `sqs:ReceiveMessage`, `DeleteMessage` and `ChangeMessageVisibility` on the
  cron queue.
- **Volumes:** `caddy_data` holds the certificates, the ACME account and
  Caddy's local CA (which the app trusts). Keep it on the root EBS volume and
  do not recreate it on deploy, or Let's Encrypt's rate limits are hit after a
  few redeploys. `caddy_config` is Caddy's autosave; `caddy_ca` is a copy
  of the CA's public certificate, rewritten on every `up`. Nothing else is
  stateful: data is in RDS and S3.
- **Env files:** `infra.env` (SSM `/quiroflow/prod/infra`: `ORIGIN_HOST`,
  `APP_URL`, `STORAGE_BUCKET`, `DB_HOST`, `DB_PORT`, `APP_IMAGE`,
  `AWS_REGION`) and `app.env` (Secrets Manager `quiroflow/prod/app-env`: the
  keys, the per-service database passwords, the Realtime secrets and every
  `NUXT_*` variable the Netlify site has today). `.env.example` lists them all.
  GoTrue's email is set in `compose.yaml` itself: Resend's SMTP, the six
  templates in `auth-templates/` (copied byte for byte from the Supabase
  dashboard on 18 Dec 2026; Caddy serves them to GoTrue on `:8099`, inside the
  network only) and their subjects. The one secret is `AUTH_SMTP_PASS` in
  `app.env`, a send-only Resend API key. A template edited in the dashboard is
  not picked up here: change the file. `auth.env`, if present, overrides
  anything under GoTrue's own `GOTRUE_*` names, for a local run.
- **Image:** `APP_IMAGE` is the image pushed to ECR, built from the repo root
  `Dockerfile` for `linux/arm64`. The worker uses the same image.
- **Caddyfile changes:** the Caddyfile is a bind mount, so `up -d` does not
  notice an edit to it. After syncing a new one, `docker compose restart caddy`
  (or `exec caddy caddy reload --config /etc/caddy/Caddyfile`).
- **Logs:** `json-file`, rotated at 3 × 10 MB per container. Switch the
  `x-logging` anchor to `awslogs` to send them to CloudWatch.

### The database (RDS)

The migration scripts (`scripts/aws-migration/`) own this. What the stack
expects to find:

- The Supabase roles, each with a password: `supabase_auth_admin` (GoTrue),
  `authenticator` (PostgREST, able to `SET ROLE` to `anon`, `authenticated`
  and `service_role`), `supabase_storage_admin` (Storage) and the Realtime user
  (`REALTIME_DB_USER`, `supabase_admin` by default).
- A schema `_realtime` owned by the Realtime user. Realtime keeps its tenant
  table there and will not start without it.
- Everything Realtime needs to create its own `realtime` schema without a
  superuser: `rds-realtime.sql`, run by the master user after every restore.
  Without it Realtime starts and broadcast works, but database changes (the
  Inbox, team chat) never arrive.
- Replication for Realtime: `rds.logical_replication = 1` in the parameter
  group, the `rds_replication` role granted to the Realtime user, and the
  `supabase_realtime` publication with the four tables published today:
  `whatsapp_messages`, `patient_app_messages`, `inbox_notes` and `team_messages`.
- TLS. RDS enforces it (`rds.force_ssl`). The URLs `compose.yaml` builds carry
  `sslmode=require` (`no-verify` for Storage, whose driver reads `require` as
  "verify against Node's CA list", which lacks the RDS CA). Realtime encrypts
  with `REALTIME_DB_SSL=true`, the default; to verify the server, mount the
  RDS CA bundle and point `REALTIME_DB_SSL_CA_CERT` at it. The image does
  both (`rds-ca-global.pem`); the 18 Dec 2026 dress rehearsal ran all of this
  against RDS.

GoTrue, Storage and Realtime run their own migrations on start. Against a copy
of production that is a no-op or a small step forward, because the images
match what production runs.

### Keeping people signed in across the move

- `JWT_SECRET` has to be the Supabase project's JWT secret, with `ANON_KEY` and
  `SERVICE_ROLE_KEY` signed with it. Otherwise every access token in every
  browser and phone stops verifying at once. If the project signs with
  asymmetric keys, GoTrue needs them too (`GOTRUE_JWT_KEYS` in `auth.env`).
  Check this before the dress rehearsal.
- The web app's cookie is named after the first label of its Supabase URL's
  host (`sb-<that>-auth-token`). Pointing the web app at `api.quiroflow.com`
  renames it, which signs everyone out, unless `nuxt.config.ts` pins the old
  name the way `mobile/nuxt.config.ts` already does. That is a change to the
  app, not to this stack.

## The worker

`worker` runs `scripts/outbox-worker.mjs` from the app image: what pg_net
used to send, POSTed to `http://app:3000/api/platform/outbox-cron` with
`NUXT_CRON_SECRET`. The script comes from the pg_net replacement; the
Dockerfile copies it into the image when it exists, so until that merges the
worker has nothing to run and restarts. It drains what it has in flight on
SIGTERM, hence the 70 s stop grace period.

The scheduled crons (EventBridge → SQS) are not this worker's job: `cron`,
below, takes them.

## The crons

On Supabase, eighteen pg_cron jobs `net.http_post` the app's `*-cron`
endpoints. RDS has no pg_net, so on AWS each one is an EventBridge Scheduler
schedule (`infra/cdk/lib/crons.ts`) that puts a tick on the SQS queue
`quiroflow-prod-cron`:

```json
{ "kind": "cron", "job": "verifactu-1min", "path": "/api/automations/verifactu-cron" }
```

`cron` runs `scripts/cron-consumer.mjs` from the app image. It long-polls the
queue (`CRON_QUEUE_URL`, in `infra.env`) and POSTs each tick's path on
`http://app:3000` with the `x-cron-secret` header the endpoints check
(`NUXT_CRON_SECRET`). It sends `Host` and `X-Forwarded-Proto` of the public
origin (`APP_URL`), as a call through CloudFront and Caddy would arrive,
because some crons build links and follow-up calls from their request's
origin.

- **Deleted only on 2xx.** Any other answer, or none within 240 s, leaves the
  tick alone: the queue's 5-minute visibility timeout hands it back, and the
  third receive moves it to `quiroflow-prod-cron-dlq`, which raises the
  `CronDeadLetters` alarm. A message that is not a tick, or whose path is not
  an `/api/…-cron` endpoint, is never called and goes the same way, so the
  secret never goes anywhere else.
- **One call per job at a time.** A tick for a job whose call is still
  running waits for it in memory, not back on the queue, where each extra
  receive would count towards the dead-letter limit. Its visibility is renewed
  before its own call if it waited more than 30 s.
- **A backlog costs one call.** A tick is dropped (deleted, not called) when a
  call of the same job started after the tick was sent and succeeded. After an
  outage, sixty queued minute-ticks of `verifactu-1min` make one call. The
  queue keeps ticks for an hour, so nothing older ever arrives.
- **Credentials:** the instance role's, from IMDSv2. SigV4 and the SQS JSON
  protocol are written out in the script, because the runtime image has no
  `node_modules` to bring an AWS SDK. The CDK's `HostRole` gets what it needs
  from `cronQueue.grantConsumeMessages(hostRole)`: `ReceiveMessage`,
  `DeleteMessage`, `ChangeMessageVisibility`, `GetQueueAttributes`,
  `GetQueueUrl`.
- **SIGTERM:** it stops polling at once, lets the calls in flight finish for
  up to 110 s (`stop_grace_period: 120s`), and gives every tick it holds but
  has not started back to the queue immediately (visibility 0).
- **Logs:** one line per call (`verifactu-1min: 200 in 140 ms`), one per tick
  dropped as covered, and the status and the start of the body for every
  failure. `docker compose logs -f cron`.
- **Alarms:** `CronBacklog` (the oldest tick has waited over 10 minutes) means
  this container is down or cannot reach SQS; `CronDeadLetters` means an
  endpoint failed the same tick three times. Read the failure in the logs, fix
  it, then purge or redrive the DLQ.

Optional settings: `CRON_CONSUMER_MAX_INFLIGHT` (ticks held at once, running
or waiting; 8), `CRON_CONSUMER_CALL_TIMEOUT_MS` (240000, inside the visibility
timeout) and `CRON_CONSUMER_STOP_GRACE_MS` (110000).

**Keep the schedules off until cutover.** The CDK creates them disabled
(`cronsEnabled: false`): while Supabase's pg_cron still calls the same
endpoints, both firing would send every reminder twice. This container can
run before then; with the schedules off it just long-polls an empty queue.

Locally `cron` is off (profile `cron` in `compose.local.yml`). To run the
script by hand against a real queue, set `CRON_QUEUE_URL`, `AWS_REGION`, the
usual `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`(/`AWS_SESSION_TOKEN`),
`NUXT_CRON_SECRET` and `CRON_CONSUMER_APP_URL=http://localhost:3000`, then
`node scripts/cron-consumer.mjs`.

## Not covered here

- Edge functions and GraphQL: QuiroFlow deploys none and has no `pg_graphql`,
  so the API host routes neither.
- Image transformations: nothing asks for them, so there is no imgproxy.
- Clinic booking subdomains and custom domains: every viewer host other than
  `$API_HOST` already goes to the app; which ones reach the box is decided in
  CloudFront.
