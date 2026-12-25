#!/usr/bin/env bash
# Sets up on the host what the containers cannot do for themselves. Runs on
# every deploy (backup/install.sh calls it); idempotent.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
units=(quiroflow-app-credentials.service quiroflow-app-credentials.timer quiroflow-metadata-firewall.service)
changed=0
for unit in "${units[@]}"; do
  if ! cmp -s "$here/$unit" "/etc/systemd/system/$unit"; then
    install -m 0644 "$here/$unit" "/etc/systemd/system/$unit"
    changed=1
  fi
done
if [ "$changed" = 1 ]; then systemctl daemon-reload; fi

# The app gets its own credentials before the host's are closed to it. If
# they cannot be made, leave everything as it was: email must keep going out.
if ! systemctl start quiroflow-app-credentials.service; then
  echo "quiroflow: no credentials for the app; the metadata firewall was not applied." >&2
  exit 0
fi
systemctl enable --now quiroflow-app-credentials.timer >/dev/null
systemctl enable quiroflow-metadata-firewall.service >/dev/null
systemctl restart quiroflow-metadata-firewall.service
echo "quiroflow: the app has its own AWS credentials; the host's are closed to it."
