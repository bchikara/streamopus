#!/usr/bin/env bash
# Boots the whole stack the browser tests and the API checks run against, the
# way CI does: MinIO standing in for R2, LiveKit in dev mode, MediaMTX for
# RTMP, the API (EMAIL_MODE=outbox) and the production build of the web app,
# both over HTTPS with a certificate made here; then seeds the e2e account.
# Mongo (27017) and Redis (6379) must already be up (CI service containers).
#
#   scripts/ci/e2e-stack.sh up     start everything and wait until healthy
#   scripts/ci/e2e-stack.sh down   stop the servers and remove the containers
#
# Linux only (containers use host networking). It writes backend/.env and
# frontend/.env.local, so outside CI it refuses when backend/.env exists:
# never run it on a machine with real settings or real data.
# Logs: $E2E_LOG_DIR (default $RUNNER_TEMP/cue-e2e or /tmp/cue-e2e).
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"
LOGS="${E2E_LOG_DIR:-${RUNNER_TEMP:-/tmp}/cue-e2e}"
mkdir -p "$LOGS"

# MinIO stopped publishing images (minio/minio on Docker Hub and quay.io/minio/minio
# no longer pull). pgsty/minio is the maintained community build of the same
# server (same entrypoint and `server /data`), pinned by its multi-arch digest.
MINIO_IMAGE=pgsty/minio:RELEASE.2026-08-04T00-00-00Z@sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372
LIVEKIT_IMAGE=livekit/livekit-server:v1.12.0
MEDIAMTX_IMAGE=bluenviron/mediamtx:1.9.3

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_for() { # wait_for <label> <seconds> <command...>
  local label="$1" secs="$2"; shift 2
  for _ in $(seq 1 "$secs"); do if "$@" >/dev/null 2>&1; then echo "up    $label"; return 0; fi; sleep 1; done
  echo "DOWN  $label after ${secs}s"; return 1
}

down() {
  for f in "$LOGS"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; rm -f "$f"; done
  docker rm -f cue-e2e-minio cue-e2e-livekit cue-e2e-mediamtx >/dev/null 2>&1 || true
  echo "Stack stopped"
}

write_settings() {
  if [ "${CI:-}" != "true" ] && [ -f backend/.env ]; then
    echo "backend/.env exists and this is not CI: refusing to overwrite it. Run this on a throwaway Linux machine."; exit 1
  fi
  cat > backend/.env <<'ENV'
NODE_ENV=development
PORT=8000
USE_HTTPS=true
MONGODB_URI=mongodb://localhost:27017/opus
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
JWT_SECRET=ci-only-not-a-secret
JWT_REFRESH_SECRET=ci-only-not-a-secret-either
FRONTEND_URL=https://localhost:3000
LIVEKIT_API_KEY=devkey
LIVEKIT_API_SECRET=secret
LIVEKIT_WS_URL=ws://localhost:7880
R2_ENDPOINT=http://localhost:9000
R2_ACCESS_KEY_ID=minioadmin
R2_SECRET_ACCESS_KEY=minioadmin
R2_BUCKET_NAME=cue-e2e
EMAIL_MODE=outbox
URL_IMPORT_ALLOW_PRIVATE=1
REC_BACKUP_ENABLED=false
AUDIENCE_RTMP_URL=rtmp://cue-rtmp:1935/studio_audience
AUDIENCE_HLS_URL=http://localhost:8888/studio_audience
ENV
  # Media work finds OpenCV through SUBJECT_PYTHON (set by the media-tools action in CI).
  if [ -n "${SUBJECT_PYTHON:-}" ]; then echo "SUBJECT_PYTHON=$SUBJECT_PYTHON" >> backend/.env; fi
  echo "NEXT_PUBLIC_API_URL=https://localhost:8000" > frontend/.env.local
}

containers() {
  docker rm -f cue-e2e-minio cue-e2e-livekit cue-e2e-mediamtx >/dev/null 2>&1 || true
  docker run -d --name cue-e2e-minio -p 9000:9000 -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin "$MINIO_IMAGE" server /data >/dev/null
  docker run -d --name cue-e2e-livekit --network host "$LIVEKIT_IMAGE" --dev --bind 0.0.0.0 >/dev/null
  docker run -d --name cue-e2e-mediamtx --network host -v "$ROOT/mediamtx.yml:/mediamtx.yml:ro" "$MEDIAMTX_IMAGE" >/dev/null
  # The RTMP specs publish to rtmp://cue-rtmp:1935 (the local container's name).
  if ! grep -q 'cue-rtmp' /etc/hosts; then
    if [ "${CI:-}" = "true" ]; then echo '127.0.0.1 cue-rtmp' | sudo tee -a /etc/hosts >/dev/null; else echo "note  add '127.0.0.1 cue-rtmp' to /etc/hosts for the RTMP specs"; fi
  fi
}

up() {
  port_open 27017 || { echo "Mongo is not on 27017"; exit 1; }
  port_open 6379 || { echo "Redis is not on 6379"; exit 1; }
  command -v mongosh >/dev/null || echo "note  mongosh is not on PATH: the browser tests reset their session with it"
  write_settings
  containers
  [ -f certs/cert.pem ] || ./scripts/dev-cert.sh
  wait_for 'MinIO' 60 curl -sf http://localhost:9000/minio/health/live
  R2_ENDPOINT=http://localhost:9000 R2_ACCESS_KEY_ID=minioadmin R2_SECRET_ACCESS_KEY=minioadmin R2_BUCKET_NAME=cue-e2e node e2e/support/minio-bucket.cjs
  wait_for 'LiveKit' 60 curl -sf http://localhost:7880
  # MediaMTX only serves the RTMP specs (left out until CI has the egress worker): never fatal.
  wait_for 'MediaMTX' 30 curl -sf http://localhost:9997/v3/paths/list || docker logs --tail 20 cue-e2e-mediamtx || true
  MONGODB_URI=mongodb://localhost:27017/opus node e2e/support/seed-ci.cjs

  # The API from source (type checking is the backend job's work, not this boot's).
  (cd backend && TS_NODE_TRANSPILE_ONLY=true nohup npx ts-node src/server.ts > "$LOGS/backend.log" 2>&1 & echo $! > "$LOGS/backend.pid")

  # The web app's production build: reuse .next when CI downloaded it, else build here.
  if [ ! -f frontend/.next/BUILD_ID ]; then
    (cd frontend && NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_API_URL=https://localhost:8000 NODE_OPTIONS=--max-old-space-size=6144 npx next build) > "$LOGS/frontend-build.log" 2>&1 \
      || { tail -50 "$LOGS/frontend-build.log"; exit 1; }
  fi
  (cd frontend && NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 nohup node server.js > "$LOGS/frontend.log" 2>&1 & echo $! > "$LOGS/frontend.pid")

  wait_for 'API https://localhost:8000' 180 curl -skf https://localhost:8000/health/live \
    || { tail -60 "$LOGS/backend.log"; exit 1; }
  wait_for 'web app https://localhost:3000' 120 curl -skf -o /dev/null https://localhost:3000/signin \
    || { tail -60 "$LOGS/frontend.log"; exit 1; }
  curl -sk https://localhost:8000/health/live | grep -q '"emailOutbox":true' || { echo "The API is not in EMAIL_MODE=outbox"; exit 1; }
  echo "Stack ready (logs in $LOGS)"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) echo "usage: $0 up|down"; exit 2 ;;
esac
