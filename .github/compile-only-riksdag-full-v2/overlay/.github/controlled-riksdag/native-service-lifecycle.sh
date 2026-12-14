#!/usr/bin/env bash
set -euo pipefail
MODE="${1:?prepare or cleanup required}"
LABEL="ghaw-riksdag-native-condition"
OWNER="${GITHUB_RUN_ID:?}-${GITHUB_JOB:?}"
NETWORK="riksdag-native-v221-internal"
PROXY="riksdag-public-proxy-v221"
IMAGE="riksdag-native-v221:9f9f11532a2f1003077f94bcbdf76fac2deb754a"
ROOT="${RUNNER_TEMP:?}/gh-aw/riksdag-native-v221"
PACKAGE="${RUNNER_TEMP:?}/gh-aw/riksdag-trusted-v221"
node -e 'require(process.argv[1]).checkFiles(process.env)' "$PACKAGE/trusted-stage.cjs"
case "$MODE" in
prepare)
  test "${GITHUB_RUN_ATTEMPT:?}" = 1
  test ! -e "$ROOT"
  ! docker network inspect "$NETWORK" >/dev/null 2>&1
  ! docker container inspect "$PROXY" >/dev/null 2>&1
  mkdir -p "$ROOT/context/native-source" "$ROOT/evidence"
  env -i PATH="$PATH" HOME="$HOME" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null git init "$ROOT/source.git"
  env -i PATH="$PATH" HOME="$HOME" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_TERMINAL_PROMPT=0 git -C "$ROOT/source.git" -c credential.helper= -c core.hooksPath=/dev/null fetch --depth=1 https://github.com/isakskogstad/Riksdag-Regering-MCP.git 9f9f11532a2f1003077f94bcbdf76fac2deb754a
  git -C "$ROOT/source.git" archive FETCH_HEAD | tar -x -C "$ROOT/context/native-source"
  node "$PACKAGE/verify-service-source.cjs" "$ROOT/context/native-source"
  cp "$PACKAGE/Dockerfile" "$PACKAGE/stdio-bootstrap.mjs" "$ROOT/context/"
  cp "$PACKAGE/public-data-squid.conf" "$ROOT/public-data-squid.conf"
  docker build --network default --pull=false --tag "$IMAGE" "$ROOT/context" 2>&1 | tee "$ROOT/evidence/image-build.log"
  docker image inspect "$IMAGE" --format '{{.Id}}' > "$ROOT/evidence/image-id.txt"
  docker network create --internal --label "$LABEL=$OWNER" "$NETWORK" > "$ROOT/evidence/network-id.txt"
  docker run -d --rm --name "$PROXY" --label "$LABEL=$OWNER" --network bridge --user 13:13 --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m,uid=13,gid=13 -v "$ROOT/public-data-squid.conf:/etc/squid/controlled.conf:ro" --entrypoint /usr/sbin/squid ghcr.io/github/gh-aw-firewall/squid:0.29.11@sha256:861739ecf924dd2db5e5fb652db2ad82aaafd1615623297ddabc8f41a36b2847 -N -f /etc/squid/controlled.conf > "$ROOT/evidence/proxy-id.txt"
  docker network connect --alias "$PROXY" "$NETWORK" "$PROXY"
  ;;
cleanup)
  if test -d "$ROOT"; then
    if docker container inspect "$PROXY" >/dev/null 2>&1; then
      test "$(docker inspect "$PROXY" --format "{{index .Config.Labels \"$LABEL\"}}")" = "$OWNER"
      docker logs "$PROXY" > "$ROOT/evidence/proxy.log" 2>&1 || true
      docker stop "$PROXY"
    fi
    if docker network inspect "$NETWORK" >/dev/null 2>&1; then
      test "$(docker network inspect "$NETWORK" --format "{{index .Labels \"$LABEL\"}}")" = "$OWNER"
      docker network rm "$NETWORK"
    fi
  fi
  ;;
*) exit 2;;
esac
