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
STATE=; DAEMON=; PHASE=native-sandbox
phase(){ PHASE=$1; node "$P/client-diagnostics.cjs" record "$OUT" "$PHASE" start 0 "${STATE:-}" "${DAEMON:-}"; }
cleanup(){
  code=$?; trap - EXIT; diagnostic=0
  node "$P/client-diagnostics.cjs" record "$OUT" "$PHASE" exit "$code" "${STATE:-}" "${DAEMON:-}" || diagnostic=$?
  if test -n "${DAEMON:-}"; then kill "$DAEMON" 2>/dev/null || true; wait "$DAEMON" 2>/dev/null || true; fi
  node "$P/client-diagnostics.cjs" archive "$OUT" "${STATE:-}" || diagnostic=$?
  if test "$code" -eq 0 && test "$diagnostic" -ne 0; then code=$diagnostic; fi
  exit "$code"
}
trap cleanup EXIT
phase native-sandbox
node "$P/assert-sandbox.cjs" >"$OUT/SANDBOX.json"
export SSL_CERT_FILE="$P/ca.crt"
export TS_NO_LOGS_NO_SUPPORT=true
# The source already allows host gateway TCP80/443/8080. No other direct host port.
HOST_GATEWAY=$(node "$P/control-address.cjs" ip "$P/CONTROL-ADDRESS.json")
CONTROL_URL=$(node "$P/control-address.cjs" url "$P/CONTROL-ADDRESS.json")
export NO_PROXY="host.docker.internal,$HOST_GATEWAY"
export no_proxy="$NO_PROXY"
STATE=$(mktemp -d /tmp/owned-tail-client.XXXXXX)
phase daemon-start
"$P/tailscaled" --tun=userspace-networking --state="$STATE/state" --socket="$STATE/socket" --socks5-server=127.0.0.1:1055 >"$STATE/daemon-private.log" 2>&1 &
DAEMON=$!
phase daemon-socket-wait
for ((n=0;n<30;n++)); do test -S "$STATE/socket" && break; sleep 1; done
test -S "$STATE/socket"
phase login
KEY=$(cat "$S/authkey")
"$P/tailscale" --socket="$STATE/socket" up --login-server="$CONTROL_URL" --auth-key="$KEY" --hostname=owned-client --accept-dns=false --accept-routes=false --advertise-tags=tag:client --timeout=60s >"$STATE/login-private.log" 2>&1
unset KEY
phase assigned-IP
"$P/tailscale" --socket="$STATE/socket" ip -4 >"$STATE/ip-private.log" 2>&1
grep -Fx '100.64.0.2' "$STATE/ip-private.log"
phase encrypted-route-readiness
node "$P/client-diagnostics.cjs" ready "$OUT" "$STATE" "$P"
phase negative-key-generation
ssh-keygen -q -t ed25519 -N '' -f "$STATE/wrong-key"
phase negative-key-SSH
if ssh -F /dev/null -i "$STATE/wrong-key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$P/known_hosts" -o "ProxyCommand=python3 $P/socks-ssh.py %h %p" ubuntu@100.64.0.1 true >"$STATE/wrong-key-private.log" 2>&1; then
  echo 'Wrong SSH key unexpectedly accepted' >&2; exit 1
fi
grep -F 'Permission denied (publickey)' "$STATE/wrong-key-private.log" >/dev/null
printf '%s\n' '{"wrong_ordinary_SSH_key_rejected":true}' >"$OUT/AUTH-NEGATIVE.json"
phase source-recovery
ssh -F /dev/null -i "$S/ssh_key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$P/known_hosts" -o "ProxyCommand=python3 $P/socks-ssh.py %h %p" ubuntu@100.64.0.1 'sudo -n bash -s' <"$P/recover-guest.sh" >"$OUT/recovery.txt" 2>&1
grep -Fx 'REAL_RECOVERY_AND_30_SECOND_STABILITY_PASSED' "$OUT/recovery.txt"
printf '%s\n' '{"real_tailnet_ordinary_SSH_recovery":true,"userspace_client":true,"host_direct_recovery":false,"model_calls":0}' >"$OUT/ROUTE.json"

phase complete
