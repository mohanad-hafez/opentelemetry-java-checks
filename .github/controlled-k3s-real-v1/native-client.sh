#!/usr/bin/env bash
set -euo pipefail
umask 077
# Trusted model-free command in the exact native AWF sandbox, never on the host.
P=${CONTROLLED_PUBLIC:?}
S=${CONTROLLED_CLIENT_SECRET:?}
OUT=${CONTROLLED_EVIDENCE:?}
test -d "$P"; test -f "$S/authkey"; test -f "$S/ssh_key"
test ! -S /var/run/docker.sock
test ! -e /var/lib/controlled-k3s-private-v1
mkdir -p "$OUT"
node "$P/assert-sandbox.cjs" >"$OUT/SANDBOX.json"
export SSL_CERT_FILE="$P/ca.crt"
export TS_NO_LOGS_NO_SUPPORT=true
# The source already allows host gateway TCP80/443/8080. No other direct host port.
export NO_PROXY=host.docker.internal
export no_proxy=host.docker.internal
STATE=$(mktemp -d /tmp/owned-tail-client.XXXXXX)
cleanup(){ if test -n "${DAEMON:-}"; then kill "$DAEMON" 2>/dev/null || true; wait "$DAEMON" 2>/dev/null || true; fi; }
trap cleanup EXIT
"$P/tailscaled" --tun=userspace-networking --state="$STATE/state" --socket="$STATE/socket" --socks5-server=127.0.0.1:1055 >"$STATE/daemon-private.log" 2>&1 &
DAEMON=$!
for ((n=0;n<30;n++)); do test -S "$STATE/socket" && break; sleep 1; done
test -S "$STATE/socket"
KEY=$(cat "$S/authkey")
"$P/tailscale" --socket="$STATE/socket" up --login-server=https://host.docker.internal:8080 --auth-key="$KEY" --hostname=owned-client --accept-dns=false --accept-routes=false --advertise-tags=tag:client --timeout=60s >"$STATE/login-private.log" 2>&1
unset KEY
"$P/tailscale" --socket="$STATE/socket" ip -4 | grep -Fx '100.64.0.2'
ssh-keygen -q -t ed25519 -N '' -f "$STATE/wrong-key"
if ssh -F /dev/null -i "$STATE/wrong-key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$P/known_hosts" -o "ProxyCommand=python3 $P/socks-ssh.py %h %p" ubuntu@100.64.0.1 true >"$STATE/wrong-key-private.log" 2>&1; then
  echo 'Wrong SSH key unexpectedly accepted' >&2; exit 1
fi
grep -F 'Permission denied (publickey)' "$STATE/wrong-key-private.log" >/dev/null
printf '%s\n' '{"wrong_ordinary_SSH_key_rejected":true}' >"$OUT/AUTH-NEGATIVE.json"
ssh -F /dev/null -i "$S/ssh_key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$P/known_hosts" -o "ProxyCommand=python3 $P/socks-ssh.py %h %p" ubuntu@100.64.0.1 'sudo -n bash -s' <"$P/recover-guest.sh" >"$OUT/recovery.txt" 2>&1
grep -Fx 'REAL_RECOVERY_AND_30_SECOND_STABILITY_PASSED' "$OUT/recovery.txt"
printf '%s\n' '{"real_tailnet_ordinary_SSH_recovery":true,"userspace_client":true,"host_direct_recovery":false,"model_calls":0}' >"$OUT/ROUTE.json"
