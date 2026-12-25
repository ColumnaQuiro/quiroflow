#!/usr/bin/env bash
# Hands the app container AWS credentials that can send email and nothing else.
#
# The containers used to reach the instance role itself, which also reads the
# secrets and every stored file. Now metadata-firewall.sh keeps the app away
# from it, and this puts an hour's credentials for quiroflow-prod-app-mail in
# a directory the app mounts read-only (compose.yaml, AWS_CONFIG_FILE). The
# SDK reads them again before they expire; the timer renews them long before.
set -euo pipefail
dir=${APP_AWS_DIR:-/opt/quiroflow/app-aws}
infra=${INFRA_ENV:-/opt/quiroflow/compose/infra.env}
uid=${APP_UID:-1000} # `node` in the app image

value() { sed -n "s/^$1=//p" "$infra" | tail -n 1; }
role=$(value APP_MAIL_ROLE_ARN)
region=$(value AWS_REGION)
if [ -z "$role" ]; then
  echo "app-credentials: no APP_MAIL_ROLE_ARN in $infra (the CDK stack predates it)" >&2
  exit 1
fi

umask 077
mkdir -p "$dir"
chmod 0755 "$dir"
tmp=$(mktemp "$dir/.mail.XXXXXX")
trap 'rm -f "$tmp"' EXIT
aws sts assume-role --region "$region" --role-arn "$role" --role-session-name app-mail \
  --duration-seconds 3600 --query Credentials --output json \
  | jq -e '{Version: 1, AccessKeyId, SecretAccessKey, SessionToken, Expiration} | select(.AccessKeyId and .SecretAccessKey and .SessionToken)' > "$tmp"
chown "$uid" "$tmp"
chmod 0400 "$tmp"
printf '[default]\ncredential_process = cat /aws/mail.json\n' > "$dir/config"
chmod 0644 "$dir/config"
# In one step, so the app never reads half a file.
mv -f "$tmp" "$dir/mail.json"
