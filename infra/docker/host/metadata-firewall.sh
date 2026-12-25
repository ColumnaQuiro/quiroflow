#!/usr/bin/env bash
# Only Storage (S3) and the cron consumer (SQS) may ask the instance metadata
# service for the host's credentials. Their addresses are fixed in
# compose.yaml. Everything else on the stack's network is refused, so a hole
# in the app does not lead to the host's own permissions.
#
# DOCKER-USER is the chain Docker keeps for the administrator: it survives
# Docker's own rewrites. Safe to run again at any time.
set -euo pipefail
allowed=(172.30.0.10 172.30.0.11)
bridge=br-quiroflow
imds=169.254.169.254

iptables -N QUIROFLOW-IMDS 2>/dev/null || iptables -F QUIROFLOW-IMDS
for ip in "${allowed[@]}"; do iptables -A QUIROFLOW-IMDS -s "$ip" -j RETURN; done
iptables -A QUIROFLOW-IMDS -j REJECT
iptables -N DOCKER-USER 2>/dev/null || true
iptables -C DOCKER-USER -i "$bridge" -d "$imds" -j QUIROFLOW-IMDS 2>/dev/null \
  || iptables -I DOCKER-USER -i "$bridge" -d "$imds" -j QUIROFLOW-IMDS
