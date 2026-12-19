# Local Development Runbook

Step-by-step to boot the full StreamOpus stack on macOS. Follow in order. **Do not skip ahead** — if step N fails, do not start step N+1.

If you hit an error, copy the exact message and ask Claude. Most issues are env-var typos or missing services.

---

## Prerequisites

Install once. Skip if you already have these.

```bash
# Homebrew (if not installed)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Docker Desktop (for Mongo, Redis, LiveKit)
brew install --cask docker
open -a Docker   # GUI must be running before docker commands work

# Node 20+ (already installed if frontend builds)
node --version   # expect v20.x or v22.x

# Python 3.10+ (for the 3 AI services)
brew install python@3.11
python3 --version
```

Verify:
```bash
docker info >/dev/null && echo "Docker OK"
node --version && npm --version
```

---

## Step 1 — Start infrastructure (Mongo + Redis + LiveKit)

We run these in Docker so they're isolated and easy to reset.

Create `docker-compose.dev.yml` at the repo root if it doesn't exist (Claude can write this for you if missing — ask):

```yaml
version: '3.8'
services:
  mongo:
    image: mongo:7
    ports: ["27017:27017"]
    volumes: [mongo-data:/data/db]

  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]
    command: redis-server --save "" --appendonly no

  livekit:
    image: livekit/livekit-server:latest
    command: --dev --bind 0.0.0.0
    ports:
      - "7880:7880"   # signaling (WebSocket)
      - "7881:7881"   # TCP fallback
      - "7882:7882/udp"  # ICE/UDP media

volumes:
  mongo-data:
```

Start the stack:

```bash
cd /Users/vipul/Desktop/Project/Opus
docker compose -f docker-compose.dev.yml up -d
```

**Verify each is up:**

```bash
# Mongo
docker exec -it opus-mongo-1 mongosh --eval "db.runCommand({ping: 1})" 2>/dev/null \
  || docker exec -it $(docker ps -qf name=mongo) mongosh --eval "db.runCommand({ping: 1})"
# Expect: { ok: 1 }

# Redis
docker exec $(docker ps -qf name=redis) redis-cli ping
# Expect: PONG

# LiveKit
curl -s http://localhost:7880/ | head -1
# Expect: "OK" or LiveKit welcome message
```

If any of these fail, **stop and fix before continuing.**

---

## Step 2 — Backend environment

```bash
cd /Users/vipul/Desktop/Project/Opus/backend
cp .env.example .env
```

Now open `backend/.env` and fill in:

- `JWT_SECRET` and `JWT_REFRESH_SECRET`: generate two long random strings, e.g.
  ```bash
  openssl rand -base64 64   # run twice, paste each into the file
  ```
- All other defaults should work as-is for local dev.

You can leave R2, email, and OAuth blank for now — recording uploads will fail without R2, but signup/signin/joining a call will work.

---

## Step 3 — Backend boot

```bash
cd /Users/vipul/Desktop/Project/Opus/backend
npm install   # only if you haven't already
npm run dev
```

**Expected output:**

```
[<timestamp>] [INFO] Server started on http://localhost:8000
[<timestamp>] [INFO] MongoDB connected
[<timestamp>] [INFO] Redis connected
```

**Verify from another terminal:**

```bash
curl http://localhost:8000/health
# Expect: {"success":true,"checks":{"mongodb":"ok","redis":"ok"},...}
```

If `mongodb` or `redis` show `"error"`, step 1 didn't really succeed — go back.

If you see `Missing required env var: JWT_SECRET`, step 2 wasn't completed — go back.

**Leave this terminal running.** All further steps are in new terminals.

---

## Step 4 — Frontend environment

```bash
cd /Users/vipul/Desktop/Project/Opus/frontend
cp .env.local.example .env.local
```

Defaults work for local dev. No edits needed unless you're testing across multiple devices on a LAN (then point `NEXT_PUBLIC_API_URL` at your machine's LAN IP).

---

## Step 5 — Frontend boot

```bash
cd /Users/vipul/Desktop/Project/Opus/frontend
npm install   # only if you haven't already
npm run dev
```

**Expected output:**

```
- Local:   http://localhost:3000
- Network: https://192.168.x.x:3000
```

Open http://localhost:3000 in your browser. You should see the StreamOpus landing/signin page.

**If the page loads but throws errors in the console**, copy the errors and stop here.

---

## Step 6 — Smoke test the basics

In a private window or a second browser:

1. Click "Sign up" → fill the form → submit.
2. Check `backend` logs — you should see `signup` succeed.
3. Email verification is required by default. If `EMAIL_USER` is blank in `.env`, the verification email won't be sent. Two options:
   - **Option A (recommended for local dev):** mark the user as verified directly in Mongo:
     ```bash
     docker exec -it $(docker ps -qf name=mongo) mongosh streamopus --eval \
       'db.users.updateOne({email: "<your-email>"}, {$set: {isEmailVerified: true}})'
     ```
   - **Option B:** configure Gmail SMTP in `.env` and use the real link.
4. Sign in. You should land on the dashboard.

If signin succeeds, **Phase 1 is complete.** Continue to Phase 2 (recording happy path) in `LAUNCH_READINESS.md`.

---

## Step 7 — (Optional) Python AI services

Only needed if you want to test transcription, translation, or AI voice features. These can be skipped during initial smoke testing.

Each service is a Flask app in its own `venv`.

**TTS service (port 5001):**

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python app.py
# Verify: curl http://localhost:5001/health
```

**Transcription service (port 5002):**

```bash
cd /Users/vipul/Desktop/Project/Opus/transcription-service
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python app.py
# Verify: curl http://localhost:5002/health
```

**Translation service (port 5003):**

```bash
cd /Users/vipul/Desktop/Project/Opus/translation-service
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python app.py
# Verify: curl http://localhost:5003/health
```

Each service downloads its model on first run (Whisper for transcription is ~150MB-3GB depending on size, TTS is ~1.5GB, translation is ~300MB per language). **First run can take 5-20 minutes.** Subsequent runs are fast.

---

## Common errors and what to do

### `EADDRINUSE :::8000`
Another process owns port 8000.
```bash
lsof -i :8000
kill -9 <pid>
```

### `MongoNetworkError: connect ECONNREFUSED ::1:27017`
Mongo container isn't running. `docker compose -f docker-compose.dev.yml ps` — make sure mongo is `Up`. If not, `docker compose -f docker-compose.dev.yml up -d mongo`.

### `Missing required env var: JWT_SECRET`
`backend/.env` is missing the var. Step 2 wasn't completed. Don't try to bypass this — the validator exists for a reason.

### `WebSocket connection to ws://localhost:7880/ failed`
LiveKit isn't running. Check step 1. `docker logs $(docker ps -qf name=livekit)` for clues.

### Frontend page loads but video doesn't show after join
Check the **backend logs** for "LiveKit token generation failed". Almost always a mismatch between `LIVEKIT_API_KEY`/`SECRET` on the backend and what the LiveKit server was started with. The dev defaults in `docker-compose.dev.yml` are `devkey`/`secret` — match those exactly in `backend/.env`.

### `CORS blocked`
The browser's origin is not in the backend's `FRONTEND_URL` allowlist. If you're hitting `https://192.168.1.2:3000` instead of `http://localhost:3000`, set `FRONTEND_URL` in `backend/.env` to match, and restart the backend.

### Recording starts but nothing uploads
This is expected if R2 credentials are blank. Either fill them in or accept that recording is broken in dev until you do.

---

## Stopping everything

```bash
# Frontend / backend: Ctrl+C in their terminals
# Docker:
docker compose -f docker-compose.dev.yml down
# Python services: Ctrl+C in their terminals
```

Mongo data persists in the `mongo-data` Docker volume. To nuke it:

```bash
docker compose -f docker-compose.dev.yml down -v
```

## Testing live output locally (Setups S0, added 2026-11-11)

Going live goes through LiveKit Egress, which renders Cue's stream page (`frontend/app/egress`) in headless Chrome and sends it over RTMP. To test that on a laptop:

1. **LiveKit with Redis and a reachable address.** Egress receives jobs through Redis and joins the room from inside Docker, so LiveKit must share Redis and advertise the Mac's LAN IP (not 127.0.0.1):
   ```
   LIVEKIT_RTC_UDP_PORT=7882 livekit-server --dev --bind 0.0.0.0 --node-ip $(ipconfig getifaddr en0) --redis-host 127.0.0.1:6379
   ```
2. **Docker** (Colima here): `colima start`.
3. **Local RTMP receiver** (stands in for YouTube or Twitch) and **Egress**, on one Docker network. Config: `dev/egress.yaml` (dev-only CPU estimate and self-signed-certificate flag; never use in production).
   ```
   docker network create cue-dev
   docker run -d --name cue-rtmp --network cue-dev -p 19350:1935 -p 18888:8888 bluenviron/mediamtx:latest
   # 18888 is its HLS player, used by the private test stream (TEST_STREAM_RTMP_URL=rtmp://cue-rtmp:1935/test, TEST_STREAM_PLAYER_URL=http://localhost:18888/test)
   docker run -d --name cue-egress --network cue-dev --add-host host.docker.internal:host-gateway --cap-add SYS_ADMIN \
     -e EGRESS_CONFIG_FILE=/etc/egress.yaml -e EGRESS_WS_URL=ws://$(ipconfig getifaddr en0):7880 \
     -v $PWD/dev/egress.yaml:/etc/egress.yaml livekit/egress:latest
   ```
4. **Backend** `.env`: `EGRESS_TEMPLATE_URL=https://host.docker.internal:3000/egress` (empty = LiveKit's default layout).
5. Go live to the custom RTMP address `rtmp://cue-rtmp:1935/live` with any stream key, then watch or record it on the Mac:
   ```
   ffmpeg -i rtmp://localhost:19350/live/<key> -t 10 -c copy out.mp4
   ```
