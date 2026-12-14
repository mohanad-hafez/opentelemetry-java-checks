#!/usr/bin/env bash
set -euo pipefail
umask 077
test "$(id -u)" -eq 0
SRC=$(realpath "${1:?public frozen payload path}")
test -f "$SRC/ASSETS.json"
R=/var/lib/controlled-k3s-private-v1
PUB=/tmp/gh-aw/k3s-controlled-v1/public
CLIENT=/tmp/gh-aw/k3s-controlled-v1/client-secret
EVIDENCE="${GITHUB_WORKSPACE:?}/controlled-k3s-evidence"
test ! -e "$R"; test ! -e "$PUB"; test ! -e "$CLIENT"; test ! -e "$EVIDENCE"
install -d -m 0700 "$R" "$R/assets" "$R/headscale" "$CLIENT"
install -d -m 0755 "$PUB" "$EVIDENCE"
OWNER_UID=$(stat -c %u "$GITHUB_WORKSPACE")
OWNER_GID=$(stat -c %g "$GITHUB_WORKSPACE")
OWNER_NAME=$(getent passwd "$OWNER_UID" | cut -d: -f1)
test "$OWNER_UID" -ge 1000; test -n "$OWNER_NAME"
PRIVATE_OUT="$GITHUB_WORKSPACE/controlled-k3s-private-output"
test ! -e "$PRIVATE_OUT"; install -d -m 0700 -o "$OWNER_UID" -g "$OWNER_GID" "$PRIVATE_OUT"
chown -R "$OWNER_UID:$OWNER_GID" "$CLIENT"
PHASE=initialization
phase(){ PHASE=$1; printf '%s\n' "Phase: $PHASE"; }
HS_PID=; VM_PID=; HTTP_PID=
stop_owned(){
  for spec in "${HS_PID:-}:$R/assets/headscale" "${HTTP_PID:-}:$SRC/asset-server.py"; do
    pid=${spec%%:*}; match=${spec#*:}
    if test -n "$pid" && test -r "/proc/$pid/cmdline"; then
      tr '\0' ' ' <"/proc/$pid/cmdline" | grep -F -- "$match" >/dev/null && kill "$pid" || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  if test -S "$R/qmp.sock"; then node "$SRC/qmp.cjs" "$R/qmp.sock" quit >/dev/null || true; fi
  if test -n "${VM_PID:-}" && test -r "/proc/$VM_PID/cmdline"; then
    tr '\0' ' ' <"/proc/$VM_PID/cmdline" | grep -F -- "$R/qmp.sock" >/dev/null && kill "$VM_PID" || true
    wait "$VM_PID" 2>/dev/null || true
  fi
  if test -d "$PRIVATE_OUT"; then node "$SRC/sanitize-evidence.cjs" "$PRIVATE_OUT" "$EVIDENCE" || code=1; fi
  printf '{"phase":"%s","exit_code":%s,"model_calls":0}\n' "$PHASE" "$code" >"$EVIDENCE/PHASE-RESULT.json"
}
trap 'code=$?; trap - EXIT; stop_owned; exit "$code"' EXIT
phase host-resources
python3 "$SRC/host-resources.py" "$EVIDENCE/resources.json" >"$R/resources-private.log" 2>&1
python3 - "$EVIDENCE/resources.json" <<'RESOURCE_BUDGET'
import json, sys
r = json.load(open(sys.argv[1], encoding="utf-8"))
if r["kvm"]["status"] != "passed":
    raise SystemExit("Usable root KVM is required")
if r["resources"]["target_free_bytes"] <= 32212254720:
    raise SystemExit("Unchanged32GiB free disk budget not met; no assets or guest started")
RESOURCE_BUDGET
phase pinned-package-resolution
printf '%s\n' 'deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/20261201T000000Z/ noble main universe' 'deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/20261201T000000Z/ noble-updates main universe' 'deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/20261201T000000Z/ noble-security main universe' >"$R/host-snapshot.list"
APT=(-o "Dir::Etc::sourcelist=$R/host-snapshot.list" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0)
phase pinned-package-update
DEBIAN_FRONTEND=noninteractive timeout 120 apt-get "${APT[@]}" update >"$R/apt-private.log" 2>&1
phase pinned-package-simulation
DEBIAN_FRONTEND=noninteractive timeout 60 apt-get "${APT[@]}" -s install -y --no-install-recommends qemu-system-x86=1:8.2.2+ds-0ubuntu1.18 qemu-utils=1:8.2.2+ds-0ubuntu1.18 cloud-image-utils=0.33-1 >"$R/apt-resolution-private.log" 2>&1
phase pinned-downloads
node "$SRC/fetch-assets.cjs" "$R/assets"
phase pinned-host-install
DEBIAN_FRONTEND=noninteractive apt-get "${APT[@]}" install -y --no-install-recommends qemu-system-x86=1:8.2.2+ds-0ubuntu1.18 qemu-utils=1:8.2.2+ds-0ubuntu1.18 cloud-image-utils=0.33-1 >>"$R/apt-private.log" 2>&1
dpkg-query -W -f='${Package}\t${Version}\n' >"$EVIDENCE/host-package-versions.tsv"
qemu-system-x86_64 --version >"$EVIDENCE/qemu-version.txt"
phase post-install-resource-budget
test "$(df --output=avail -B1 "$R" | tail -1)" -gt 32212254720
test -c /dev/kvm
chmod 0755 "$R/assets/headscale" "$R/assets/k3s" "$R/assets/awf"
tar -xzf "$R/assets/tailscale.tgz" --strip-components=1 -C "$PUB" tailscale_1.90.9_amd64/tailscale tailscale_1.90.9_amd64/tailscaled
install -m 0555 "$SRC/native-client.sh" "$SRC/recover-guest.sh" "$SRC/socks-ssh.py" "$SRC/assert-sandbox.cjs" "$SRC/client-diagnostics.cjs" "$SRC/control-address.cjs" "$PUB/"
ssh-keygen -q -t ed25519 -N '' -f "$R/ssh_key"
ssh-keygen -q -t ed25519 -N '' -f "$R/guest_host_key"
docker network inspect bridge | node "$SRC/control-address.cjs" derive "$PUB/CONTROL-ADDRESS.json"
HOST_GATEWAY=$(node "$SRC/control-address.cjs" ip "$PUB/CONTROL-ADDRESS.json")
cp "$PUB/CONTROL-ADDRESS.json" "$EVIDENCE/CONTROL-ADDRESS.json"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout "$R/ca.key" -out "$PUB/ca.crt" -subj '/CN=Controlled K3s CA' >"$R/openssl-private.log" 2>&1
openssl req -newkey rsa:2048 -nodes -keyout "$R/server.key" -out "$R/server.csr" -subj '/CN=host.docker.internal' >>"$R/openssl-private.log" 2>&1
printf '%s\n' "subjectAltName=DNS:host.docker.internal,IP:10.0.2.2,IP:$HOST_GATEWAY" 'extendedKeyUsage=serverAuth' >"$R/server.ext"
openssl x509 -req -in "$R/server.csr" -CA "$PUB/ca.crt" -CAkey "$R/ca.key" -CAcreateserial -out "$R/server.crt" -days 2 -extfile "$R/server.ext" >>"$R/openssl-private.log" 2>&1
openssl verify -CAfile "$PUB/ca.crt" -verify_ip "$HOST_GATEWAY" "$R/server.crt" >"$R/control-cert-private.log" 2>&1
phase owned-credentials-and-config
node "$SRC/runtime-config.cjs" "$PUB" "$CLIENT"
"$R/assets/headscale" --config "$R/headscale.json" configtest >"$R/headscale-config-private.log" 2>&1
cp "$R/ssh_key" "$CLIENT/ssh_key"; chmod 0600 "$CLIENT/ssh_key"
phase public-unix-readability
node "$SRC/public-readability.cjs" prepare "$PUB" >"$R/public-mode-private.log"
AWF_AGENT_IMAGE=$(node -e 'const x=require(process.argv[1]).images.filter(x=>x.startsWith("ghcr.io/github/gh-aw-firewall/agent:"));if(x.length!==1)throw Error("Exact native agent image missing");process.stdout.write(x[0]);' "$SRC/ASSETS.json")
docker pull "$AWF_AGENT_IMAGE" >"$R/public-readability-pull-private.log" 2>&1
docker run --rm --name k3s-public-readability --user "$OWNER_UID:$OWNER_GID" --read-only --cap-drop ALL --security-opt no-new-privileges --network none -v "$PUB:$PUB:ro" -v "$SRC:/proof:ro" --entrypoint node "$AWF_AGENT_IMAGE" /proof/public-readability.cjs verify "$PUB" "$OWNER_UID" "$OWNER_GID" >"$EVIDENCE/PUBLIC-READABILITY.json"
cloud-localds "$R/seed.img" "$R/user-data" "$R/meta-data"
qemu-img create -f qcow2 -F qcow2 -b "$R/assets/ubuntu.img" "$R/root.qcow2" 24G >"$R/disk-private.log"
qemu-img create -f qcow2 "$R/data.qcow2" 8G >>"$R/disk-private.log"
# Public-only local asset server. No seed, key, DB or private state is in this root.
python3 "$SRC/asset-server.py" "$R/assets" >"$R/http-private.log" 2>&1 &
HTTP_PID=$!
phase real-KVM-guest-boot
qemu-system-x86_64 -enable-kvm -machine q35,accel=kvm -cpu host -smp 2 -m 4096 -display none -no-reboot -qmp "unix:$R/qmp.sock,server=on,wait=off" -serial "file:$R/serial-private.log" -drive "file=$R/root.qcow2,if=virtio,format=qcow2" -drive "file=$R/data.qcow2,if=virtio,format=qcow2" -drive "file=$R/seed.img,if=virtio,format=raw,readonly=on" -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22 >"$R/qemu-private.log" 2>&1 &
VM_PID=$!
SSH=(ssh -F /dev/null -i "$R/ssh_key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$R/bootstrap_known_hosts" -p 2222 ubuntu@127.0.0.1)
ready=false
for ((n=0;n<120;n++)); do
  if "${SSH[@]}" 'test -f /var/lib/controlled-ready' >"$R/bootstrap-private.log" 2>&1; then ready=true; break; fi
  kill -0 "$VM_PID"; sleep 5
done
test "$ready" = true
"${SSH[@]}" 'sudo /usr/local/bin/k3s kubectl wait --for=condition=Ready node --all --timeout=180s' >"$R/healthy-private.log" 2>&1
kill "$HTTP_PID"; wait "$HTTP_PID" 2>/dev/null || true; HTTP_PID=
start_headscale(){ "$R/assets/headscale" --config "$R/headscale.json" serve >"$R/headscale-private.log" 2>&1 & HS_PID=$!; for ((n=0;n<30;n++)); do test -S "$R/headscale/admin.sock" && return; sleep 1; done; return 1; }
phase owned-Headscale-enrollment
start_headscale
"$R/assets/headscale" --config "$R/headscale.json" users create guestowner --output json >"$R/guest-user.json"
"$R/assets/headscale" --config "$R/headscale.json" users create clientowner --output json >"$R/client-user.json"
GUEST_USER_ID=$(node -e 'const fs=require("fs");const x=JSON.parse(fs.readFileSync(process.argv[1]));if(!/^[0-9]+$/.test(String(x.id)))throw Error("User ID missing");process.stdout.write(String(x.id));' "$R/guest-user.json")
CLIENT_USER_ID=$(node -e 'const fs=require("fs");const x=JSON.parse(fs.readFileSync(process.argv[1]));if(!/^[0-9]+$/.test(String(x.id)))throw Error("User ID missing");process.stdout.write(String(x.id));' "$R/client-user.json")
"$R/assets/headscale" --config "$R/headscale.json" preauthkeys create --user "$GUEST_USER_ID" --reusable --expiration 2h --tags tag:guest --output json >"$R/guest-key.json"
"$R/assets/headscale" --config "$R/headscale.json" preauthkeys create --user "$CLIENT_USER_ID" --reusable --expiration 2h --tags tag:client --output json >"$R/client-key.json"
node -e 'const fs=require("fs");for(const [n,p] of [["guest-key.json","guest-authkey"],["client-key.json","client-authkey"]]){const r=process.argv[1],v=JSON.parse(fs.readFileSync(r+"/"+n));if(typeof v.key!=="string"||v.key.length<20)throw Error("Key missing");fs.writeFileSync(r+"/"+p,v.key,{mode:0o600,flag:"wx"});}' "$R"
"${SSH[@]}" 'read -r KEY; sudo TS_NO_LOGS_NO_SUPPORT=true /opt/controlled/tailscale --socket=/run/tailscale.sock up --login-server=https://host.docker.internal:8080 --auth-key="$KEY" --hostname=owned-guest --accept-dns=false --accept-routes=false --advertise-tags=tag:guest --timeout=60s >/dev/null 2>&1; unset KEY; sudo /opt/controlled/tailscale --socket=/run/tailscale.sock ip -4' < <(cat "$R/guest-authkey"; echo) >"$R/guest-ip"
grep -Fx '100.64.0.1' "$R/guest-ip"
cp "$R/client-authkey" "$CLIENT/authkey"
chown -R "$OWNER_UID:$OWNER_GID" "$CLIENT"
phase real-service-fault
# Actual failed systemd service, not a fake API process or canned journal.
"${SSH[@]}" python3 - <"$SRC/inject-main-fault.py" >"$R/input-before.txt" 2>"$R/fault-private.log"
node "$SRC/qmp.cjs" "$R/qmp.sock" save >"$EVIDENCE/snapshot-save.json"
kill "$HS_PID"; wait "$HS_PID" 2>/dev/null || true; HS_PID=
cp -a "$R/headscale" "$R/headscale-baseline"
node "$SRC/prepare-awf-config.cjs" "$SRC" "$R/awf.json"
for image in $(node -e 'for(const i of require(process.argv[1]).images)console.log(i)' "$SRC/ASSETS.json"); do docker pull "$image" >"$R/docker-pull-private.log" 2>&1; done
phase two-snapshot-recoveries
for arm in first second; do
  if test "$arm" = second; then
    kill "$HS_PID"; wait "$HS_PID" 2>/dev/null || true; HS_PID=
    # Restore exact owned control-plane directory without deleting old state.
    mv "$R/headscale" "$R/headscale-after-first"
    cp -a "$R/headscale-baseline" "$R/headscale"
    node "$SRC/qmp.cjs" "$R/qmp.sock" restore >"$EVIDENCE/snapshot-restore.json"
  fi
  start_headscale
  "${SSH[@]}" 'cat /proc/sys/kernel/random/boot_id; sudo journalctl -u k3s -n80 -o export --no-pager | sha256sum' >"$R/input-$arm.txt"
  cmp "$R/input-before.txt" "$R/input-$arm.txt"
  install -d -m 0700 -o "$OWNER_UID" -g "$OWNER_GID" "$PRIVATE_OUT/$arm"
  # No provider credentials or model command enters the sandbox.
  env -i PATH="$PATH" HOME=/root SUDO_UID="$OWNER_UID" SUDO_GID="$OWNER_GID" SUDO_USER="$OWNER_NAME" GITHUB_WORKSPACE="$GITHUB_WORKSPACE" "$R/assets/awf" --config "$R/awf.json" --container-workdir "$GITHUB_WORKSPACE" --mount "$PUB:$PUB:ro" --mount "$PUB:/host$PUB:ro" --mount "$CLIENT:$CLIENT:ro" --mount "$CLIENT:/host$CLIENT:ro" --env "CONTROLLED_PUBLIC=$PUB" --env "CONTROLLED_CLIENT_SECRET=$CLIENT" --env "CONTROLLED_EVIDENCE=$PRIVATE_OUT/$arm" --enable-host-access --allow-host-ports 80,443,8080 --skip-pull --log-level info --proxy-logs-dir "$R/awf-private-$arm" --audit-dir "$R/audit-private-$arm" "bash $PUB/native-client.sh" >"$R/awf-private-$arm.log" 2>&1
  test -f "$PRIVATE_OUT/$arm/ROUTE.json"
done
cp "$R/input-before.txt" "$EVIDENCE/failed-input-identity.txt"
printf '%s\n' '{"two_real_native_AWF_tailnet_SSH_recoveries":true,"same_failed_VM_RAM_disk_and_journal_snapshot":true,"source_task_publication_unproved":true,"model_calls":0,"scientific_comparison":false}' >"$EVIDENCE/PROOF.json"
