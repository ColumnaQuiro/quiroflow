#!/usr/bin/env bash
# Installs (or updates) the nightly database backup's systemd units on the
# app host. Idempotent: safe to run from deploy.sh on every release.
#
#   sudo /opt/quiroflow/compose/backup/install.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
changed=0
for unit in quiroflow-db-backup.service quiroflow-db-backup.timer; do
  if ! cmp -s "$here/$unit" "/etc/systemd/system/$unit"; then
    install -m 0644 "$here/$unit" "/etc/systemd/system/$unit"
    changed=1
  fi
done
chmod 0700 "$here/db-backup.sh"
if [ "$changed" = 1 ]; then systemctl daemon-reload; fi
systemctl enable --now quiroflow-db-backup.timer >/dev/null
systemctl list-timers quiroflow-db-backup.timer --no-pager

# deploy.sh, which a running host keeps from its first boot, calls only this
# file, so the rest of the host's setup starts here too.
if [ -f "$here/../host/install.sh" ]; then
  bash "$here/../host/install.sh"
fi
