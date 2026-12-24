#!/usr/bin/env bash
# Starts the production frontend image as Helm and Compose do (read-only root, no capabilities) and
# checks that it serves our nginx configuration, not the default one of the base image.
# Usage: scripts/verify-frontend-container.sh <image> [uid]
set -euo pipefail

image=${1:?usage: verify-frontend-container.sh <image> [uid]}
uid=${2:-10101}
run="nexus-frontend-check-$$"
trap 'docker rm -f "$run" >/dev/null 2>&1 || true' EXIT

fail() {
  echo "FAIL  $1" >&2
  docker logs "$run" 2>&1 | tail -30 >&2 || true
  exit 1
}

# Nothing listens at the API address, so a proxied request must end in 502.
docker run -d --name "$run" \
  --read-only --user "$uid:$uid" --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp --tmpfs /var/cache/nginx --tmpfs /run \
  --add-host api:127.0.0.1 -p 127.0.0.1::8080 "$image" >/dev/null
base="http://$(docker port "$run" 8080/tcp | head -1)"
for _ in $(seq 1 20); do
  curl -fsS --max-time 2 -o /dev/null "$base/" 2>/dev/null && break
  sleep 1
done

headers=$(curl -sS -D - -o /dev/null "$base/") || fail "no answer"
nonce=$(curl -sS "$base/" | grep -o 'nonce-[A-Za-z0-9+/=_-]*' | head -1)
grep -qi '^content-security-policy:' <<<"$headers" || fail "no Content-Security-Policy header"
if [[ -z $nonce ]] || ! grep -qF "'$nonce'" <<<"$headers"; then fail "the CSP header does not contain the nonce of the page"; fi
grep -qi '^x-frame-options: deny' <<<"$headers" || fail "no X-Frame-Options header"

status() { curl -sS -o /dev/null -w '%{http_code}' "$base$1"; }
[[ $(status /tariffs) == 200 ]] || fail "a page address does not return the app"
[[ $(status /api/health) == 502 ]] || fail "/api is not passed on to the API: $(status /api/health)"
[[ $(status /ws) == 400 ]] || fail "/ws accepts requests that are not WebSocket: $(status /ws)"
upgrade() { curl -sS -o /dev/null -w '%{http_code}' -H 'Connection: Upgrade' -H "Upgrade: $1" "$base/ws"; }
[[ $(upgrade h2c) == 400 ]] || fail "/ws passes an h2c upgrade on: $(upgrade h2c)"
[[ $(upgrade websocket) == 502 ]] || fail "/ws is not passed on to the API: $(upgrade websocket)"
echo "OK  the image serves our nginx configuration as uid $uid with a read-only root"
