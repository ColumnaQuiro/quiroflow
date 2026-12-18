# What only works on Netlify or hosted Supabase

The inventory for the move to one AWS stack in eu-west-1: CloudFront, then
Caddy on one EC2 running the Nuxt node-server in Docker, with GoTrue,
PostgREST, Storage (S3 backed) and Realtime self-hosted and RDS PostgreSQL.
Production stays on Netlify and hosted Supabase until a one-night migration,
so the app has to work on both. Nothing here is switched by hand on that
night: what differs is decided from the build's preset.

Audited 17 Dec 2026 over `server/`, `nuxt.config.ts`, `pages/`, `plugins/`,
`composables/`, `utils/`, `middleware/`, `mobile/`, `netlify.toml`,
`sentry.server.config.ts` and `.github/workflows/`.

## How the app knows where it runs

`nuxt.config.ts` reads `NITRO_PRESET` (the same variable `nuxi build` takes the
preset from) when the config loads:

- unset, or any `netlify*` preset: a Netlify build, exactly what ships today;
- anything else (`node-server` for the AWS image, and the CI e2e build that
  already uses it): not Netlify.

The image has to **set `NITRO_PRESET=node-server` in the environment**, not
pass `--preset`: the flag reaches Nitro but not the config file, so the build
would come out as node-server with every Netlify-only setting still in it.

From that, three server-only runtime settings get their defaults. Each can be
overridden at run time without a rebuild:

| Setting | Netlify build | Other builds | Override |
|---|---|---|---|
| `hostingPlatform` | `netlify` | `aws` | `NUXT_HOSTING_PLATFORM` |
| `clientIpHeader` | `x-nf-client-connection-ip` | empty | `NUXT_CLIENT_IP_HEADER` |
| `trustedProxies` | empty | empty | `NUXT_TRUSTED_PROXIES` |

## Inventory

**Status** says who deals with it: *this PR* (changed here, and unchanged on
Netlify), *infra* (the CDK / container stack), *migration night* (DNS, env
vars, secrets, a workflow switch), or *nothing* (works on both as it is).

### Requests and headers

| # | What it does today | What it becomes on AWS | Status |
|---|---|---|---|
| 1 | `server/utils/clientIp.ts` reads `x-nf-client-connection-ip`, then the FIRST `X-Forwarded-For` hop. Off Netlify both are written by the client, so the public rate limiter (`publicRateLimit.ts`) could be dodged with a header. | The Netlify header is believed only when `clientIpHeader` names it (Netlify builds). Otherwise `X-Forwarded-For` is read from the right, starting at the socket's peer, skipping loopback, private ranges and `NUXT_TRUSTED_PROXIES`; the first other address is the visitor. If the result is still a private address (nothing in front passed the visitor on), the limiter stands aside and logs once instead of putting every patient in one window. Tests: `tests/unit/client-ip.test.ts`. | this PR |
| 2 | ~90 routes build links from `getRequestURL(event).origin`: payment and OAuth redirect URIs (Stripe Connect, GoCardless, Google Business), emails, WhatsApp, wallet passes, the MCP resource metadata, the receptionist's and importer's calls to their own site. `noindex.ts`, `robots.txt` and `sitemap.xml` decide by hostname. h3 takes the host from `Host` and the scheme from `X-Forwarded-Proto: https` (or a TLS socket). | Works unchanged **if** CloudFront forwards the viewer's `Host` (origin request policy `AllViewer`, or `Host` in it), Caddy keeps it (its default), and Node sees `X-Forwarded-Proto: https`. Caddy sets that header from its OWN incoming connection, so either CloudFront talks to Caddy over HTTPS, or Caddy trusts CloudFront (`trusted_proxies`) and passes on what CloudFront sent. Get this wrong and every link and redirect URI comes out `http://` or with the origin's hostname. | infra |
| 3 | The visitor's address on AWS reaches Node only through Caddy. Caddy ignores an incoming `X-Forwarded-For` from a peer it does not trust and writes its peer (a CloudFront edge) instead. | Recommended: Caddy `servers { trusted_proxies static <CloudFront ranges>; trusted_proxies_strict; client_ip_headers X-Forwarded-For }` and `header_up X-Forwarded-For {client_ip}`, so Node gets one address. Alternatively let Caddy append and put CloudFront's ranges in `NUXT_TRUSTED_PROXIES`. The origin must accept traffic only from CloudFront (security group on the CloudFront prefix list), or the header is the client's to write again. | infra |
| 4 | Netlify answers 504 after ~30 s at its proxy (`utils/aiDraftFailure.ts`, `utils/aiFormDraft.ts`), stops a sync function at 10 s / 60 s (`compress-*.post.ts`, `importJobs.ts`, `practicehubFormPdfs.ts`, `aiDraft.ts`) and refuses a request body over 6 MB (`utils/whatsappMedia.ts`, `utils/apiContract.ts`). The code is written inside those limits. | Nothing in the code needs to change: a long-lived process only makes the budgets generous. CloudFront's own limits apply instead: origin response timeout 30 s by default (raise it to 60 s on the `/api/*` behaviour, the most it allows without a quota request). | infra |
| 5 | A function calling its own site is dropped after ~9 hops (`server/utils/practicehubWebChain.ts`, the import slices); pg_cron restarts those chains every minute. | No hop limit on AWS; the chains run to the end and the cron restart stays a harmless safety net. | nothing |
| 6 | `netlify.toml` serves `/.well-known/apple-app-site-association` as `application/json` (extension-less, and iOS refuses anything else). | A route rule in `nuxt.config.ts` now sets the same header wherever Nitro serves the file; Nitro's static handler keeps a Content-Type already set. On Netlify it is the same value twice. | this PR |
| 7 | `netlify.toml` build settings (`npm run build`, Node 22, `SECRETS_SCAN_OMIT_PATHS`). | Unused off Netlify; the image builds with `NITRO_PRESET=node-server npm run build` on Node 22. Delete the file once Netlify is gone. | migration night |

### Caching

| # | What it does today | What it becomes on AWS | Status |
|---|---|---|---|
| 8 | `/book/**` has `isr: 60`, which only Netlify's runtime turns into headers: `Netlify-CDN-Cache-Control: public, max-age=60, stale-while-revalidate=31536000, durable` for its CDN and `Cache-Control: public, max-age=0, must-revalidate` for the browser. Elsewhere `isr` does nothing. | Non-Netlify builds send `Cache-Control: public, max-age=0, s-maxage=60, must-revalidate` instead: CloudFront keeps the page a minute, the browser revalidates as it does today. No stale-while-revalidate, which browsers also honour. The CloudFront behaviour for `/book/*` needs a cache policy that **honours origin headers** (min TTL 0), with all query strings in the key (`?type=` and the attribution params each get their own copy, as on Netlify). | this PR (header); infra (cache policy) |
| 9 | The booking page sends `Netlify-CDN-Cache-Control: no-store` for a staff preview (its payload carries the staff session) and for a failed render. | It now also sends `Cache-Control: private, no-store`, which is what CloudFront and the browser read. Without it CloudFront would have kept a staff member's session for the next visitor. On Netlify the CDN is unchanged; the browser no longer keeps those two kinds of copy. | this PR |
| 10 | `Netlify-Vary: query,language=es\|en\|fr` keeps one copy of a booking page per language bucket of `Accept-Language` (`bookingLanguageFromAcceptLanguage`, `utils/bookingLanguage.ts`). | CloudFront cannot bucket a header. A viewer-request CloudFront Function on `/book/*` should rewrite `Accept-Language` to `es`, `en` or `fr` by the same rule (the highest-q tag that maps, `es` by default) and the cache policy should key on `Accept-Language`. Without it a page is cached in the first visitor's language for a minute; the page corrects itself in the browser on mount, so it looks wrong rather than breaking. | infra |
| 11 | `/fonts/**` route rule `cache-control: public, max-age=31536000, immutable`, written to `_headers` on Netlify and applied by Nitro elsewhere. `/_nuxt/**` is served immutable by Nitro on both. | Unchanged. CloudFront honours it. | nothing |
| 12 | `plugins/stale-build-reload.client.ts` fetches `/_nuxt/builds/latest.json?t=<now>`; the query string makes every check miss Netlify's CDN. Old chunks vanish with each deploy, which is what the plugin handles. | The `/_nuxt/*` behaviour must include the query string in its cache key (or not cache `builds/latest.json`), or open tabs never learn of a release. CloudFront keeping old chunks a while after a release only helps. | infra |

### Netlify services and variables

| # | What it does today | What it becomes on AWS | Status |
|---|---|---|---|
| 13 | `server/api/internal/register-clinic-subdomain.post.ts` adds `<slug>.<appDomain>` to the Netlify site's `domain_aliases` on sign-up, with `NETLIFY_AUTH_TOKEN` / `NETLIFY_SITE_ID`. | When `hostingPlatform` is not `netlify` it answers `{ success, hostname, wildcard: true }` and calls nothing: a wildcard DNS record and a wildcard certificate in front of CloudFront (ACM in us-east-1) serve every clinic, the ones registered so far included. | this PR; infra (wildcard cert + alias) |
| 14 | Netlify's AI Gateway injects `ANTHROPIC_BASE_URL` / `ANTHROPIC_API_KEY`; `server/utils/anthropicClient.ts` pins `https://api.anthropic.com` so the injected URL is never used. | Nothing injects anything; the pin is harmless. Do not set `ANTHROPIC_BASE_URL` on the instance. | nothing |
| 15 | Netlify's build/deploy variables (`CONTEXT`, `URL`, `DEPLOY_URL`, `DEPLOY_PRIME_URL`, `SITE_ID`, `BRANCH`). | Not read anywhere in the app or server code. Only `register-clinic-subdomain` reads `NETLIFY_*`, and only on Netlify. | nothing |
| 16 | `sentry.server.config.ts` relies on the Netlify preset loading it in the function, and on the SDK flushing before each response because the function freezes. | On node-server, start with `node --import ./.output/server/sentry.server.config.mjs .output/server/index.mjs` so the SDK loads before what it instruments (Sentry's Nuxt instructions for Node). The process does not freeze, so the per-request flush simply stops mattering; nothing in the config depends on it. | infra (Dockerfile) |
| 17 | `.github/workflows/deploy.yml` builds and ships with `netlify-cli deploy --prod` on a published release, after `check:migrations-applied` and `check:crons-scheduled`. | Becomes: build the image (`NITRO_PRESET=node-server`), push it, roll the instance, invalidate CloudFront for HTML. Keep the two checks in front of it. Left untouched until that night. | migration night |
| 18 | `utils/legalSubprocessors.ts` names Netlify (functions in eu-west-1) and Supabase as subprocessors. | Same Region. The list loses Netlify (and Supabase once self-hosted) and gains AWS: a legal text change, not code. | migration night |

### Hosted Supabase

| # | What it does today | What it becomes on AWS | Status |
|---|---|---|---|
| 19 | Every Supabase URL the app builds comes from `NUXT_PUBLIC_SUPABASE_URL`: auth, REST, storage, the TUS upload in `server/utils/practicehubLargeFile.ts`, the OAuth server metadata in `server/routes/.well-known/` and `server/utils/clinicMcpAuth.ts`. No `*.supabase.co` URL is written in app or server code; the one in `.github/workflows/e2e.yml` is a build placeholder. | Point `NUXT_PUBLIC_SUPABASE_URL` at the self-hosted gateway (`https://api.quiroflow.com`, already what the mobile app uses). Caddy must route `/auth/v1`, `/rest/v1`, `/storage/v1` (including `/storage/v1/upload/resumable` for TUS) and `/realtime/v1` (WebSocket) the way Kong does. | migration night (env); infra (routes) |
| 20 | The mobile app talks to `https://api.quiroflow.com` and pins its session key to the old project ref (`mobile/nuxt.config.ts`), so moving the backend signs nobody out. | Re-point `api.quiroflow.com` at CloudFront. Apps in the field keep working with no release. | migration night (DNS) |
| 21 | Keys: the app reads `NUXT_PUBLIC_SUPABASE_KEY` and `NUXT_SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_KEY`). If production uses the platform's `sb_publishable_…` / `sb_secret_…` keys, the platform's gateway turns them into JWTs. `practicehubLargeFile.ts` also sends the secret key as a Bearer token to Storage. | Self-hosted GoTrue, PostgREST and Storage verify JWTs signed with our own secret: set both variables to the self-hosted anon and service_role JWTs. The mobile app carries its publishable key in the binary, so that key must keep being accepted (an anon JWT signed with the migrated secret, or a gateway that maps the old key). | migration night; infra (key for the mobile app) |
| 22 | Auth settings live in the Supabase dashboard: site URL and redirect allow-list, SMTP, email templates, TOTP MFA, the OAuth 2.1 server the developer portal and MCP use, rate limits. | All become GoTrue environment variables. The OAuth server (`/auth/v1/oauth/…`, `/.well-known/oauth-authorization-server`) has to be enabled in the self-hosted GoTrue version too, or third-party MCP sign-in breaks. | infra |
| 23 | `scripts/backup-storage.mjs` and `.github/workflows/backup-storage.yml` copy every Storage object nightly over Supabase's S3 endpoint (`SUPABASE_S3_ENDPOINT`). | Storage objects are plain objects in our own S3 bucket: versioning plus a same-Region backup (AWS Backup or a second bucket) replaces the job; cross-Region replication is not available in this project. Point the job at the new bucket or retire it. | migration night |
| 24 | `.github/workflows/migrate.yml` and the deploy checks use `SUPABASE_DB_URL`. | The RDS connection string, same secret name. | migration night (secret) |
| 25 | pg_cron jobs call the app's cron endpoints through pg_net; the receptionist and webhook dispatch use pg_net too. | Replaced by the outbox worker (another PR). RDS has pg_cron but not pg_net. | another PR |
| 26 | Supabase platform features: backups and PITR, the Management API, branching, the MCP server, type generation. | No app or server code calls the Management API. Backups become RDS automated backups and PITR; types are generated against the RDS URL with the CLI. | nothing in the app |

## Environment the AWS stack must set

Build time (the image):

- `NITRO_PRESET=node-server`, in the environment, not as `--preset`.
- `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `GITHUB_SHA`: only to
  upload source maps and name the release, as the deploy does today.

Run time, new or different on AWS:

- `NUXT_PUBLIC_SUPABASE_URL`: the self-hosted gateway, `https://api.quiroflow.com`.
- `NUXT_PUBLIC_SUPABASE_KEY` and `NUXT_SUPABASE_SECRET_KEY`: the self-hosted
  anon and service_role JWTs.
- `NUXT_TRUSTED_PROXIES`: only if Caddy appends to `X-Forwarded-For` instead
  of resolving the client: CloudFront's origin-facing ranges, comma-separated.
- `NUXT_PUBLIC_SENTRY_ENVIRONMENT`: e.g. `production`.
- `NUXT_HOSTING_PLATFORM`, `NUXT_CLIENT_IP_HEADER`: not needed, the preset
  sets them (`aws`, empty). They exist to override.

Run time, copied from Netlify as they are: every `NUXT_*` variable in the
Netlify site's environment (cron secret, Stripe, GoCardless, Meta/WhatsApp,
Resend/Brevo, Anthropic, Mistral, the VeriFactu key, wallet certificates,
Google, Daily, the Sentry DSN, `NUXT_PUBLIC_APP_DOMAIN` and the rest). Not
copied: `NETLIFY_AUTH_TOKEN` and `NETLIFY_SITE_ID`, unused off Netlify. Never
set `ANTHROPIC_BASE_URL`.

## Checking a build

```bash
NITRO_PRESET=node-server npm run build
grep '"hostingPlatform"\|"clientIpHeader"' .output/server/chunks/nitro/nitro.mjs
grep -A3 '"/book/\*\*"' .output/server/chunks/nitro/nitro.mjs
```

prints `"hostingPlatform": "aws"`, an empty `"clientIpHeader"` and the
`/book/**` rule with `public, max-age=0, s-maxage=60, must-revalidate`. A
Netlify build (no `NITRO_PRESET`) prints `"netlify"` and
`"x-nf-client-connection-ip"` from `.netlify/functions-internal/server/chunks/nitro/nitro.mjs`.
Served by `node .output/server/index.mjs`, `/.well-known/apple-app-site-association`
comes back as `application/json`, and a booking page whose data could not be
read comes back `private, no-store`.
