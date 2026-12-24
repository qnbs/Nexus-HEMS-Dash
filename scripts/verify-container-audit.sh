#!/usr/bin/env bash
# Proves with the production image that a command audit entry survives replacing the container.
# Same storage setup as docker-compose.prod.yml: read-only root, named volume, uid 65532, mock mode.
#
# Usage: ./scripts/verify-container-audit.sh <image>
set -euo pipefail

image="${1:?Image required}"
run="nexus-audit-$$"
data_dir=/app/apps/api/data
api_key=$(openssl rand -hex 32)
jwt_secret=$(openssl rand -hex 32)

cleanup() {
  docker rm -f "$run" >/dev/null 2>&1 || true
  docker volume rm "$run" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAIL  $1" >&2
  docker logs "$run" 2>&1 | tail -30 >&2 || true
  exit 1
}

start() {
  docker run -d --name "$run" \
    --read-only --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp \
    -v "$run:$data_dir" -p 127.0.0.1::3000 \
    -e ADAPTER_MODE=mock -e NEXUS_HEMS_DATA_DIR="$data_dir" \
    -e JWT_SECRET="$jwt_secret" -e API_KEYS="$api_key" -e API_KEY_SCOPES="$api_key:admin" \
    -e WS_ORIGINS=ws://localhost:3000 "$image" >/dev/null
  base="http://$(docker port "$run" 3000/tcp | head -1)"
  for _ in $(seq 1 30); do
    health=$(curl -fsS --max-time 2 "$base/api/health" 2>/dev/null) && break
    sleep 1
  done
  [[ $(jq -r .mode <<<"${health:-null}") == mock ]] || fail "no health report in mock mode: ${health:-none}"
  [[ $(jq -r .storage.writable <<<"$health") == true ]] || fail "storage is not writable: $health"
  token=$(curl -fsS "$base/api/auth/token" -H 'Content-Type: application/json' \
    -d "{\"clientId\":\"audit-check\",\"apiKey\":\"$api_key\",\"scope\":\"admin\"}" | jq -r .token)
}

entries() {
  curl -fsS "$base/api/v1/command-audit?limit=50" -H "Authorization: Bearer $token" |
    jq --arg id "$command_id" '[.entries[] | select(.commandId == $id)] | length'
}

docker volume create "$run" >/dev/null
start
command_id=$(cat /proc/sys/kernel/random/uuid)
now=$(date +%s%3N)
curl -fsS "$base/api/commands/replay" -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' -d "{\"type\":\"battery-control\",\"payload\":{\"powerW\":1200},
  \"envelope\":{\"commandId\":\"$command_id\",\"idempotencyKey\":\"$command_id\",
  \"createdAt\":$now,\"expiresAt\":$((now + 60000))}}" >/dev/null || fail "command was rejected"
[[ $(entries) == 1 ]] || fail "expected one audit entry before the replacement"

docker rm -f "$run" >/dev/null
start
[[ $(entries) == 1 ]] || fail "audit entry is gone after replacing the container"
echo "OK  audit entry $command_id survived the container replacement"
