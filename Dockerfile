# syntax=docker/dockerfile:1.10
#
# The QuiroFlow web app as a container, for the AWS stack
# (infra/docker/compose.yaml; infra/docker/README.md says how to run it).
#
# Production today is Netlify, built by `npm run build` with the `netlify`
# Nitro preset in nuxt.config.ts. Nothing here changes that: this image picks
# the `node-server` preset through NITRO_PRESET at build time, the same
# override CI's e2e build already uses (.github/workflows/e2e.yml), and Nitro
# honours it over the preset in the config. The output is
# `.output/server/index.mjs`, a plain Node HTTP server.
#
# Built for linux/arm64 (the EC2 box is a Graviton t4g):
#   docker buildx build --platform linux/arm64 -t quiroflow-app .
#
# Build and runtime are both Debian (glibc). Nitro copies the native modules
# the server needs (sharp's libvips binary, among others) into
# .output/server/node_modules, compiled for the libc they were installed on,
# so the runtime stage has to be the same libc as the build stage.

ARG NODE_IMAGE=node:22-bookworm-slim

# --- dependencies -----------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts skips the root's own postinstall (`nuxt prepare`, which
# needs the source) and husky's `prepare` (no .git here). A bare
# `npm rebuild` would run that postinstall again, so the dependencies whose
# install scripts matter are rebuilt by name. Cypress is left out on purpose:
# its script downloads a ~500 MB browser runner the image never uses.
# (`npm query ':attr(scripts, [postinstall])'` lists the candidates.)
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund \
 && npm rebuild esbuild @firebase/util protobufjs unrs-resolver

# --- build ------------------------------------------------------------------
FROM deps AS build
COPY . .
# The heap cap is what CI's 7 GB runners give Node by default. Higher only
# lets garbage pile up beside rolldown's own (native) memory: at 6 GB the
# kernel killed the build in an 8 GB Docker VM.
ENV NITRO_PRESET=node-server \
    NUXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=4096
# Sentry's release and source-map upload, exactly as on Netlify: with no
# token the build is the same app and simply uploads nothing. The token is a
# BuildKit secret so it never lands in a layer:
#   docker buildx build --secret id=sentry_auth_token,env=SENTRY_AUTH_TOKEN \
#     --build-arg SENTRY_ORG=… --build-arg SENTRY_PROJECT=… --build-arg GITHUB_SHA=$(git rev-parse HEAD) .
ARG SENTRY_ORG= \
    SENTRY_PROJECT= \
    GITHUB_SHA=
# `nuxt build` directly, not `npm run build`: scripts/with-node.sh only adds
# nvm and the machine-wide heavy-check queue, neither of which exists here.
RUN --mount=type=secret,id=sentry_auth_token,env=SENTRY_AUTH_TOKEN \
    SENTRY_ORG="$SENTRY_ORG" SENTRY_PROJECT="$SENTRY_PROJECT" GITHUB_SHA="$GITHUB_SHA" \
    npx nuxt build
# The outbox worker (compose.yaml's `worker`) and the cron consumer (`cron`)
# each run a dependency-free script from this same image. Each is copied when
# the tree has it, so the image builds either way.
RUN mkdir -p /app/runtime-scripts \
 && for s in outbox-worker.mjs cron-consumer.mjs; do \
      if [ -f "scripts/$s" ]; then cp "scripts/$s" /app/runtime-scripts/; fi; \
    done

# --- runtime ----------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    NUXT_TELEMETRY_DISABLED=1
WORKDIR /app
# Only the self-contained server output: Nitro has traced and copied every
# dependency it uses, so no node_modules and no source come along.
COPY --from=build --chown=node:node /app/.output ./.output
COPY --from=build --chown=node:node /app/runtime-scripts/ ./scripts/
# The image's own unprivileged user (uid 1000).
USER node
EXPOSE 3000
# `node` is the only thing to probe with (no curl/wget in the slim image).
# Any HTTP answer below 500 means the server is up; /login is server-rendered
# and needs no session.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/login').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"]
# @sentry/nuxt's server instrumentation has to load before the server does
# (on Netlify its function wrapper does that). It is a no-op without a DSN.
CMD ["node", "--import", "./.output/server/sentry.server.config.mjs", ".output/server/index.mjs"]
