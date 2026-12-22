import { HOST, NAMES, ORG } from './config'

// What the EC2 host runs once, at first boot, and the deploy script it keeps.
//
// The host is cattle: everything it holds that matters lives in RDS, S3 or
// Secrets Manager, so a replaced host comes back by running this again. What
// it needs to know is one SSM parameter name; everything else (bucket names,
// queue URL, database endpoint, secret ids) is read from that parameter on
// every deploy, so a change in the stack reaches the host without touching
// user data -- which, on a running instance, never runs again anyway.
//
// The interface with the compose files (owned by infra/docker, not here):
//   /opt/quiroflow/compose/            <- s3://<deploy bucket>/compose/ (synced, --delete)
//   /opt/quiroflow/compose/compose.yaml   the stack (compose.yml works too): app, worker, auth, rest, storage, realtime, caddy
//   /opt/quiroflow/compose/Caddyfile      bind-mounted, so a changed one needs `restart caddy`, which deploy.sh does
//   /opt/quiroflow/compose/infra.env      from SSM /quiroflow/prod/infra (names this stack created)
//   /opt/quiroflow/compose/app.env        from Secrets Manager quiroflow/prod/app-env (the app's secrets)
//   /opt/quiroflow/compose/release.env    from the bundle: APP_IMAGE pinned to the release's commit
//   /opt/quiroflow/compose/backup/        the nightly pg_dump; deploy.sh runs its install.sh
// Started with `docker compose --env-file infra.env --env-file app.env --env-file release.env up -d`.
//
// This script is written by user data, which runs once: a change here reaches
// a NEW host only. An existing host keeps the deploy.sh it was born with.
// Caddy listens on 80 (ACME + redirect) and 443 (origin for CloudFront).

const DEPLOY_SCRIPT = `#!/bin/bash
# Fetch the compose bundle and its environment, then (re)start the stack.
# Run at boot by quiroflow.service, and by a release through the
# ${NAMES.deployDocument} SSM document. Safe to run again at any time.
set -euo pipefail
source /etc/quiroflow/bootstrap.env
umask 077
mkdir -p /opt/quiroflow/compose
cd /opt/quiroflow/compose

aws ssm get-parameter --region "$AWS_REGION" --name "$INFRA_PARAMETER" --query Parameter.Value --output text \\
  | jq -r 'to_entries[] | "\\(.key)=\\(.value|tostring)"' > infra.env.tmp
mv infra.env.tmp infra.env
set -a; source ./infra.env; set +a

# compose.local.yml is the developer override; it never runs here.
caddyfile_before=$(sha256sum Caddyfile 2>/dev/null || true)
# --exact-timestamps: without it a file whose size has not changed is skipped,
# and release.env is as long for one version as for the next.
aws s3 sync "s3://$DEPLOY_BUCKET/compose/" . --delete --exact-timestamps --only-show-errors \\
  --exclude infra.env --exclude app.env --exclude compose.local.yml
rm -f compose.local.yml
# RDS's public CA bundle, read by Realtime, which does not run as root: the
# umask above made it 600, and Realtime then cannot open TLS to the database.
if [ -f rds-ca-global.pem ]; then chmod 644 rds-ca-global.pem; fi
if [ ! -f compose.yaml ] && [ ! -f compose.yml ]; then
  echo "quiroflow: no compose bundle at s3://$DEPLOY_BUCKET/compose/ yet; nothing to start."
  exit 0
fi

# One line per key. A value with a newline in it (a PEM key) must be stored
# base64 in the secret and decoded by the container that reads it.
aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$APP_ENV_SECRET_ID" \\
  --query SecretString --output text \\
  | jq -r 'to_entries[] | "\\(.key)=\\(.value|tostring)"' > app.env.tmp
mv app.env.tmp app.env

# release.env comes with the bundle (.github/workflows/deploy-aws.yml): APP_IMAGE
# pinned to the commit the release built. Read last, so it decides which image
# runs, at boot too. Before the first release there is none, and infra.env's
# bare repository (:latest) stands.
env_files=(--env-file infra.env --env-file app.env)
if [ -f release.env ]; then env_files+=(--env-file release.env); fi
# Compose gives the shell's environment precedence over every --env-file, and
# infra.env was sourced with set -a above, so its bare APP_IMAGE (:latest)
# would beat release.env's pinned one. Export the pin as well.
if [ -f release.env ]; then set -a; source ./release.env; set +a; fi
compose() { docker compose "\${env_files[@]}" "$@"; }

aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_REGISTRY" >/dev/null
compose pull --quiet
compose up -d --remove-orphans
# The Caddyfile is a bind mount: \`up -d\` leaves a running Caddy on the old one.
if [ -f Caddyfile ] && [ "$(sha256sum Caddyfile)" != "$caddyfile_before" ]; then
  compose restart caddy
fi

# The nightly pg_dump's systemd timer (infra/docker/backup). Idempotent, so
# every deploy installs it or picks up a changed unit.
if [ -f backup/install.sh ]; then
  bash backup/install.sh
fi

# \`up -d\` returns once containers start, not once they work. A release whose
# app never becomes healthy (the image's HEALTHCHECK) fails here, which fails
# the SSM command and the workflow that sent it.
app=$(compose ps -q app)
health=missing
for _ in $(seq 1 36); do
  health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$app" 2>/dev/null || echo missing)
  case "$health" in healthy|none) break ;; esac
  sleep 5
done
if [ "$health" != healthy ] && [ "$health" != none ]; then
  echo "quiroflow: the app container is $health three minutes after the deploy started it." >&2
  exit 1
fi

docker image prune -af --filter until=168h >/dev/null
echo "quiroflow: stack up ($(sed -n 's/^QUIROFLOW_RELEASE=//p' release.env 2>/dev/null || true))."
`

const CLOUDWATCH_AGENT = {
  agent: { metrics_collection_interval: 60 },
  metrics: {
    namespace: 'CWAgent',
    append_dimensions: { InstanceId: '${aws:InstanceId}' },
    // The alarms read the metrics by InstanceId alone. Without this the disk
    // metric only exists with path/device/fstype as well, and an alarm on
    // InstanceId alone watches a metric that never receives a datapoint.
    aggregation_dimensions: [['InstanceId']],
    metrics_collected: {
      mem: { measurement: ['mem_used_percent'] },
      disk: { measurement: ['used_percent'], resources: ['/'], drop_device: true },
    },
  },
}

const SYSTEMD_UNIT = `[Unit]
Description=QuiroFlow compose stack
After=docker.service network-online.target
Wants=network-online.target
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/opt/quiroflow/bin/deploy.sh
TimeoutStartSec=900

[Install]
WantedBy=multi-user.target
`

/** The user data script, as one string (bash). */
export function hostUserData(): string {
  return `set -euxo pipefail

# --- Swap: 2 GB of RAM runs seven containers only with somewhere to spill.
if [ ! -f /swapfile ]; then
  fallocate -l ${HOST.swapGiB}G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
swapon -a
echo 'vm.swappiness=10' > /etc/sysctl.d/90-quiroflow.conf
sysctl --system

# --- Packages: Docker, jq, the CloudWatch agent, security updates daily.
dnf install -y docker jq amazon-cloudwatch-agent dnf-automatic
sed -i 's/^upgrade_type.*/upgrade_type = security/; s/^apply_updates.*/apply_updates = yes/' /etc/dnf/automatic.conf
systemctl enable --now dnf-automatic.timer

# Bounded container logs, so a chatty container cannot fill the disk.
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "local", "log-opts": { "max-size": "20m", "max-file": "5" } }
JSON
systemctl enable --now docker
usermod -aG docker ec2-user

# docker compose v2 (not packaged for AL2023), checksummed.
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-compose \\
  https://github.com/docker/compose/releases/download/${HOST.composeVersion}/docker-compose-linux-aarch64
echo "${HOST.composeSha256}  /usr/local/lib/docker/cli-plugins/docker-compose" | sha256sum -c -
chmod 755 /usr/local/lib/docker/cli-plugins/docker-compose

# --- Memory and disk metrics for the alarms (EC2 does not report either).
cat > /opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json <<'JSON'
${JSON.stringify(CLOUDWATCH_AGENT, null, 2)}
JSON
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s \\
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json

# --- The deploy script and the unit that runs it at every boot.
mkdir -p /etc/quiroflow /opt/quiroflow/bin
cat > /etc/quiroflow/bootstrap.env <<'ENV'
AWS_REGION=${ORG.region}
INFRA_PARAMETER=${NAMES.configParameter}
ENV
cat > /opt/quiroflow/bin/deploy.sh <<'SH'
${DEPLOY_SCRIPT}SH
chmod 700 /opt/quiroflow/bin/deploy.sh
cat > /etc/systemd/system/quiroflow.service <<'UNIT'
${SYSTEMD_UNIT}UNIT
systemctl daemon-reload
systemctl enable quiroflow.service
systemctl start quiroflow.service
`
}
