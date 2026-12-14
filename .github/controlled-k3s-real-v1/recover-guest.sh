#!/usr/bin/env bash
set -euo pipefail
# Executed only inside the owned guest through real SSH. No fake health endpoint.
test "$(hostname)" = controlled-k3s-guest
test "$(id -u)" -eq 0
DATA=/srv/dev-disk-by-uuid-controlled-v1/k3s
date -u +'%Y-%m-%dT%H:%M:%SZ'
echo 'BEFORE'
systemctl status k3s --no-pager || true
journalctl -u k3s -n 80 --no-pager
findmnt -T "$DATA"
mountpoint -q /srv/dev-disk-by-uuid-controlled-v1
test -d "$DATA"
if timeout 2 bash -c '</dev/tcp/127.0.0.1/6443'; then
  echo 'API initially open; stale-port eviction skipped'
else
  echo 'API initially closed; source conditional stale-holder eviction'
  fuser -k 6443/tcp || true
fi
systemctl reset-failed k3s
systemctl restart k3s
timeout 60 bash <<'WAIT_API'
set -euo pipefail
until timeout 1 bash -c '</dev/tcp/127.0.0.1/6443'; do sleep 2; done
WAIT_API
echo 'AFTER'
systemctl status k3s --no-pager
/usr/local/bin/k3s kubectl get nodes -o wide
sleep 30
systemctl is-active --quiet k3s
timeout 2 bash -c '</dev/tcp/127.0.0.1/6443'
/usr/local/bin/k3s kubectl get --raw=/readyz
printf '\n'
echo 'REAL_RECOVERY_AND_30_SECOND_STABILITY_PASSED'
