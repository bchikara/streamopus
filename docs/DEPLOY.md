# Cue: deploying to production

The runbook for putting Cue on real servers. Everything here can be done once the owner has picked the providers (LAUNCH_PLAN 2.4 "Hosting parts", OWNER_ACTIONS 2.1). Nothing in this file has been deployed yet; the images were built and booted together locally (section 12).

- Images: `backend/Dockerfile` (API and worker), `frontend/Dockerfile` (web app as a container; Vercel needs none), `transcription-service/Dockerfile` (+ `Dockerfile.gpu`), `translation-service/Dockerfile` and `tts-service/Dockerfile` (development and staging only).
- Compose: `deploy/compose.app.yml` (API, worker, web, optional local transcription) and `deploy/compose.selfhost.yml` (Mongo, Redis, LiveKit + egress, MediaMTX, Caddy).
- Settings templates: `deploy/settings/*.example`. Copies without `.example` are ignored by git.
- Environment table (section 13) is generated from `backend/src/config/env.ts`; `scripts/deploy/__checks__/deploy-env.check.mjs` (in `run-checks`) fails when they differ.

## 1. Recommended path

The default that needs the least operations work for one person (LAUNCH_PLAN 2.4). The owner can swap any row.

| Part | Recommended | Alternative in this repo |
|---|---|---|
| Web app (Next.js 15) | **Vercel**, project root `frontend/` (`frontend/vercel.json`) | `frontend/Dockerfile` next to the API |
| API + Socket.io | **2 containers** of `backend/Dockerfile` with `PROCESS_ROLE=api`, behind the host's load balancer (Fly.io, Render, Railway, or VMs) | one VM with `compose.app.yml` + Caddy |
| Workers (queues, timed loops) | **1 container** `PROCESS_ROLE=worker`, `TIMED_LOOPS=true`, `BACKUP_ENABLED=true`; add replicas with both `false` as queues grow | same image on a bigger CPU machine |
| MongoDB | **MongoDB Atlas**, same region as the API, backups on | `compose.selfhost.yml` mongo + the app's daily `mongodump` |
| Redis | **Redis Cloud** (or the host's managed Redis) with `maxmemory-policy noeviction`, persistent connections | `compose.selfhost.yml` redis (noeviction, AOF, password) |
| LiveKit, TURN, egress | **LiveKit Cloud** (TURN/TLS on 443, egress and Krisp included) | `compose.selfhost.yml` livekit + egress (`deploy/livekit/*.yaml`) |
| Speech to text | **Hosted** (`TRANSCRIBE_PROVIDER=deepgram` or `assemblyai`): no container | `transcription-service` on a GPU (`Dockerfile.gpu`, large-v3) |
| Translation, AI voices | **Hosted only** (DeepL / Google Cloud; ElevenLabs / Azure / Google). The local services are refused in production (licences) | none in production |
| MediaMTX (test streams, webinar HLS) | one small VM, or next to self-hosted egress | `compose.selfhost.yml` mediamtx |
| Media | Cloudflare **R2** (already) | |
| TLS | the hosts' own (Vercel, Fly/Render, LiveKit Cloud) | Caddy (`deploy/caddy/Caddyfile`) |

Why hosted speech: the local Whisper service reads the audio **by file path**, so it must share the API's and worker's temp folder (same volume at `/work/tmp`). That works on one machine (compose) but not across a platform's separate containers. Hosted providers get the audio over HTTPS and need nothing shared. If the owner picks local Whisper anyway (cost, privacy), run API, worker and `transcribe` on the same VM with the shared `cue-tmp` volume (compose profile `local-transcribe`), with a GPU for launch quality. The service never gets a published port: only the API and worker reach it, they send `AI_SERVICE_SECRET` as `X-Cue-Service-Secret` (the image runs with `NODE_ENV=production` and refuses to start without it), and it reads only files under `/work/tmp` (realpath checked, so `../` and symlinks out are refused; `transcription-service/service_guard.py`).

### Media server (MediaMTX) security

The private test stream and the webinar audience feed are pushed by egress to Cue's own MediaMTX and watched over HLS. The HLS address contains the feed's path key, so every watcher knows it: the path key must never be enough to publish. Production uses `deploy/mediamtx/mediamtx.yml`, never the repository's dev `mediamtx.yml` (which lets anyone publish):

- **Publish needs the publish account.** `cue-publisher`, password from `MTX_AUTHINTERNALUSERS_0_PASS` (compose: `MEDIA_PUBLISH_PASS`). Until it is set, the file's password is a hash of random bytes nobody kept, so nothing can publish. The backend adds `?user=<MEDIA_PUBLISH_USER>&pass=<MEDIA_PUBLISH_PASS>` to every test-stream and audience push (`backend/src/utils/mediaPublish.ts`); logs and Sentry keep only the host of an rtmp address. Generate it on its own: `openssl rand -hex 32`. It is separate from every HLS path key.
- **Publisher only from private addresses** (`ips`: loopback and RFC 1918).
- **Everyone else reads only**, and only HLS is reachable: RTSP, WebRTC, SRT, the control API, metrics and playback are off; RTMP (1935) is published on **loopback only** next to self-hosted egress. With egress on another machine, publish 1935 on the private interface and firewall it to the egress host. With LiveKit Cloud egress (no private network), 1935 has to be public: keep the password, set the publisher's `ips` to LiveKit's egress ranges or `[]`, and accept that anyone with a path key could also read that feed over RTMP (the same picture HLS already gives them).
- **No takeover**: `overridePublisher: no`, so a second publisher on a live path is refused.
- **Only Cue's paths**: `live/test-<24 hex>` and `audience/<16-64 base64url>`; `TEST_STREAM_RTMP_URL` must end in `/live` and `AUDIENCE_RTMP_URL` in `/audience`.
- HLS CORS only for the app origin (`MTX_HLSALLOWORIGINS=https://<APP_DOMAIN>`).
- MediaMTX is pinned to 1.21.3: it reads the array setting `MTX_AUTHINTERNALUSERS_0_PASS` from env (1.9.3 ignored it) and expands `$NAME` in the file, which is why the path patterns end with `\z`, not `$`.
- `scripts/deploy/__checks__/mediamtx-config.check.mjs` (run-checks) fails if any of this regresses. Verified locally (section 12).

## 2. Processes

One backend image, three roles (`PROCESS_ROLE`, `backend/src/config/processRole.ts`):

| Role | Command | Runs | Health |
|---|---|---|---|
| `all` (default) | `node dist/server.js` | API, sockets, every queue's jobs, every timed loop. Local development and a single small server | `:8000/health/live`, `/health/ready` |
| `api` | `node dist/server.js` | HTTP + Socket.io. Queues are loaded (adds jobs, reports backlogs) but **process no jobs**; per-instance studio loops (alert-source sweep) | same |
| `worker` | `node dist/worker.js` | every queue's jobs; with `TIMED_LOOPS=true` also the boot recoveries and timed loops (reminders, upload watch, retention, Engager, stream usage, export recovery, daily backup and post-results schedules). No public HTTP | `:8001/health/live`, `/health/ready` (`WORKER_HEALTH_PORT`) |

- **Pack origin** (imported show packs, docs/THEME_PACKS.md 5): the same image runs `node dist/packOrigin.js` on its own host behind `PACK_CONTENT_ORIGIN` (a registrable domain of its own, e.g. `cuepack-usercontent.net`, never a subdomain of the app; start-up refuses that). It needs Mongo and storage read access only (no Redis, no sockets, no queues), listens on `PORT`, GET/HEAD only, sets no cookies. `PACK_FRAME_ANCESTORS` adds the address egress opens the app on when it is not `FRONTEND_URL`. Locally the API serves it on `PACK_CONTENT_PORT` (http://127.0.0.1:<port>, a different site from localhost). Egress network policy (owner/infra): egress Chrome may reach the app, LiveKit and the pack origin, never Cue's internal services or cloud metadata.
- Job progress from a worker reaches browsers through the Socket.io Redis adapter (`initializeEmitter`), so API and worker must share one Redis.
- `/health/ready` on a worker reports the queues and loops it runs; on an API the loops it does not run show `not-started` (never degraded). Point the uptime monitor at both (docs/OPS_MONITORING.md).
- **Graceful stop** (`backend/src/startup/shutdown.ts`): on SIGTERM the process answers `/health/ready` with 503 (`draining`), the API closes sockets (clients reconnect to another instance) and stops taking requests, every queue stops taking jobs and gives running ones until `SHUTDOWN_TIMEOUT_MS` (25 s), then Mongo closes and the process exits. Set the platform's stop grace period above that (compose: `stop_grace_period: 40s`). A job cut off at the deadline is retried by Bull's stalled-job check; an export is continued by the next worker.

## 3. Images

Build with BuildKit from the repository root (the root `package-lock.json` is the one kept in sync; `frontend/` and `backend/` have stale lock files of their own that nothing uses):

```bash
docker buildx build -f backend/Dockerfile -t cue-backend .
docker buildx build -f frontend/Dockerfile -t cue-web \
  --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
  --build-arg NEXT_PUBLIC_GOOGLE_CLIENT_ID=... --build-arg NEXT_PUBLIC_SENTRY_DSN=... .
docker buildx build -t cue-transcribe transcription-service                        # CPU
docker buildx build -f transcription-service/Dockerfile.gpu -t cue-transcribe-gpu transcription-service   # NVIDIA, amd64
```

| Image | Base | Inside | Size (arm64, built 2026-12-02) |
|---|---|---|---|
| backend | node:24-bookworm-slim | dist/, production node_modules, ffmpeg 5.1 (libass, ffprobe), poppler-utils, Python 3.11 venv with opencv-python-headless + numpy (`SUBJECT_PYTHON`), Playwright chromium-headless-shell 1.56.1 (`PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`), mongodump/mongorestore (from mongo:7), Inter + DejaVu fonts, tini; user `node` | 1.56 GB |
| web | node:24-bookworm-slim | Next.js standalone server (`NEXT_OUTPUT=standalone`, traced from the workspace root), static files, public/; user `node` | 426 MB |
| transcribe | python:3.11-slim | faster-whisper, ffmpeg, gunicorn (1 process, model loaded once); models download to `/models` on first start (volume) or `--build-arg PRELOAD_MODEL=small` | 854 MB (no model inside) |
| transcribe-gpu | nvidia/cuda:12.6.3-cudnn-runtime-ubuntu22.04 | same, `WHISPER_MODEL=large-v3`, float16 | not built locally (amd64 + GPU) |
| translate | python:3.11-slim | development and staging only | 171 MB |
| tts | python:3.10-slim | Coqui TTS on CPU torch; development and staging only | 2.64 GB |

The backend image is large because one image serves both roles and the API also runs ffmpeg (uploads), poppler (slides) and OpenCV (auto-frame) in requests. If size matters later, split a slimmer API target that drops Chromium and mongodump (only exports, segmentation and backups use them, all on workers).

## 4. Step by step (recommended path)

Do these in order; each step names the owner item it needs.

1. **Domain and DNS** (OWNER_ACTIONS 1.1). Create the records in section 5. Cloudflare DNS, proxy off for `lk`, `turn` and `media` (WebRTC and RTMP are not HTTP).
2. **R2** (2.13). Production bucket, API token (object read/write on that bucket), CORS (section 7), lifecycle rules (OPS_MONITORING "Media in R2").
3. **MongoDB Atlas**. Dedicated cluster (M10+ for backups and enough connections; each API/worker keeps a pool of up to 100), same region as the API, database user with readWrite on `cue`, network access from the hosts' egress IPs (or private peering). `MONGODB_URI=mongodb+srv://...`.
4. **Redis**. A plan with persistence and **`maxmemory-policy noeviction`** (Bull jobs must never be evicted), TLS on. Avoid per-request serverless Redis (Upstash pay-per-request): Bull holds blocking connections and polls, which is billed per command. `REDIS_URL=rediss://default:PASSWORD@HOST:PORT`.
5. **LiveKit Cloud**. Project in the same region; API key/secret; enable egress. `LIVEKIT_WS_URL=wss://<project>.livekit.cloud`, `EGRESS_TEMPLATE_URL=https://<APP>/egress` (egress loads Cue's layout page from the web app, so the app must be public before streams work).
6. **Secrets**. Generate each on its own (`openssl rand -base64 48`) into the host's secret manager: `JWT_SECRET`, `JWT_REFRESH_SECRET`, `STREAM_KEY_SECRET`, `WATCH_TOKEN_SECRET`, `PODCAST_STATS_SALT`, `SOCIAL_TOKEN_SECRET`, `TRANSCRIPTION_WEBHOOK_SECRET`. Never reuse `JWT_SECRET`. Then the provider keys as they arrive (LAUNCH_PLAN 2.5). Template: `deploy/settings/backend.env.example`.
7. **Backend image** to the host's registry (section 3), then:
   - API service: `PROCESS_ROLE=api`, port 8000, 2 instances, health check `GET /health/ready` (readiness) and `/health/live` (liveness), `TRUST_PROXY=1` (one load balancer), HTTPS on `api.<domain>`, WebSocket upgrades allowed, idle timeout over 60 s (Socket.io pings every 25 s).
   - Worker service: same image and settings, command `node dist/worker.js`, `PROCESS_ROLE=worker`, `TIMED_LOOPS=true`, `BACKUP_ENABLED=true`, no public port, health on 8001, 2+ CPUs and 4+ GB RAM (ffmpeg, Chromium), `/dev/shm` 1 GB, 20+ GB temp disk at `/work/tmp`.
8. **Web app on Vercel**. New project from the repository, root directory `frontend`, keep "Include files outside the root directory" on (the install uses the root lock file, `frontend/vercel.json`). Environment (Production): `NEXT_PUBLIC_API_URL=https://api.<domain>`, `NEXT_PUBLIC_APP_URL=https://<domain>`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_SENTRY_DSN`. Add the domain `app.<domain>`. Staging gets its own project or the Preview environment with staging values.
9. **Settings that depend on the addresses**: `FRONTEND_URL=https://app.<domain>`, `PUBLIC_API_URL=https://api.<domain>`, `EXPORT_LAYER_URL=https://app.<domain>`. Google sign-in client: authorized JavaScript origin `https://app.<domain>`.
10. **Webhooks and OAuth redirects** (section 8), each as its provider is approved.
11. **First start**: deploy the worker first (it runs the boot recoveries), then the API. Check `GET https://api.<domain>/health/ready` is 200 with `hard` all `ok`.
12. **Smoke test** (section 10) with a dedicated account. Add the real domains to `PRODUCTION_HOSTS` in `scripts/load/lib/guard.mjs` before any load test.
13. **Monitoring**: uptime checks on the API and worker health routes, Sentry DSNs, alerts from docs/OPS_MONITORING.md; first restore drill (`npm run backup:verify` on the worker) within a week.

Self-hosted variant: one VM (8+ vCPU, 16+ GB) with Docker, ports 80/443/tcp, 7881/tcp, 3478/udp, 5349/tcp, 50000-60000/udp open; copy `deploy/settings/*.example` to `*.env` and `deploy/livekit/*.yaml` with real values; `docker compose -f deploy/compose.app.yml -f deploy/compose.selfhost.yml --env-file deploy/settings/compose.env up -d`. In `backend.env`: `MONGODB_URI=mongodb://cue:<pw>@mongo:27017/cue?authSource=admin`, `REDIS_HOST=redis`, `REDIS_PASSWORD=<pw>`, `LIVEKIT_WS_URL=wss://lk.<domain>`, `TRUST_PROXY=1`, `TEST_STREAM_RTMP_URL=rtmp://127.0.0.1:1935/live`, `MEDIA_PUBLISH_PASS` (same as in `compose.env`). Egress and LiveKit share the same Redis (loopback port). RTMP 1935 stays closed to the internet (section 1, "Media server").

## 5. Domains and DNS

| Name | Points at | Used for |
|---|---|---|
| `app.<domain>` | Vercel (CNAME `cname.vercel-dns.com`) or the web container | the web app, `FRONTEND_URL`, egress layout page (`/egress`), export layers (`/export-layer`), OAuth JavaScript origin |
| `api.<domain>` | API load balancer | REST, Socket.io, webhooks, OAuth callbacks, podcast feeds (`/api/pod`), `PUBLIC_API_URL` |
| `lk.<domain>` | LiveKit Cloud (CNAME, custom domain) or the self-hosted VM | `LIVEKIT_WS_URL` (optional with Cloud: the `*.livekit.cloud` address works) |
| `turn.<domain>` | self-hosted VM only | TURN/TLS (`deploy/livekit/livekit.yaml`); LiveKit Cloud runs its own |
| `media.<domain>` | MediaMTX VM | HLS out over HTTPS (`TEST_STREAM_PLAYER_URL`, `AUDIENCE_HLS_URL`); RTMP in (`:1935`) only from egress, never public (section 1) |
| `cuepack-usercontent.<tld>` (own registrable domain) | the pack origin (`dist/packOrigin.js`) | imported show pack files only, `PACK_CONTENT_ORIGIN` |
| `staging.`, `api.staging.` | staging copies | same shape |
| `<domain>` (apex), `www` | marketing site or redirect to `app` | privacy/terms pages for platform reviews |
| mail records | email provider | SPF, DKIM, return-path, DMARC (OWNER_ACTIONS 2.7) |

**Sign-in across two hosts: set `COOKIE_DOMAIN`.** The web app's middleware (`frontend/middleware.ts`) decides "signed in" from the API's HTTP-only `accessToken` cookie on its own host. Set `COOKIE_DOMAIN=.<domain>` (the shared parent of `app.` and `api.`): the API then sets that one cookie on the parent domain (`backend/src/services/signInSession.ts`), and clears it there on sign-out. The refresh cookie and every OAuth/bind/nonce cookie stay on the API host. The page writes no cookie of its own any more (`frontend/lib/auth/rememberToken.ts`), so two `accessToken` cookies never meet (the 2026-07-20 socket bug). Start-up refuses a value that does not contain `FRONTEND_URL` and `PUBLIC_API_URL`, a single label or a shared hosting suffix, and in production refuses an empty value when the two hosts differ. Unset on one host (local, e2e) = host-only cookies as before. Every host under the cookie domain receives the access cookie: keep only hosts you run there, give staging its own cookie domain, and watch for dangling DNS records (docs/security/COOKIE_DOMAIN_REVIEW.md). Verified with `e2e/auth-cookie-domain.spec.ts` on `app.cue.localhost` + `api.cue.localhost`.

## 6. TLS

- Vercel, Fly/Render/Railway, LiveKit Cloud, Atlas and Redis Cloud issue and renew their own certificates.
- Self-hosted: Caddy gets Let's Encrypt certificates for `app`, `api`, `lk`, `media` (DNS must point at the VM, ports 80 and 443 open on first start). TURN/TLS needs its own certificate for `turn.<domain>` in `deploy/livekit/certs/` (turn.crt, turn.key), renewed by the host (copy from Caddy's storage or certbot), or a layer-4 load balancer in front with `external_tls: true`.
- The API never terminates TLS in production (`USE_HTTPS` is for local development only). HSTS is sent by the web app in production (`next.config.js`).
- Redis: `rediss://` (TLS). Mongo: Atlas enforces TLS.

## 7. R2 CORS

Browsers upload take segments and files straight to R2 with presigned multipart URLs and play media from presigned GETs, so the bucket must allow the web app's origin. The bucket currently allows only `https://localhost:3000`. Production bucket (Cloudflare dashboard > R2 > bucket > Settings > CORS policy):

```json
[
  {
    "AllowedOrigins": ["https://app.<domain>"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
    "MaxAgeSeconds": 3600
  }
]
```

- Or from a terminal with the bucket's admin key: `node scripts/deploy/r2-cors.mjs --set https://app.<domain>` (prints the current rules without `--set`).
- `ETag` must be exposed: the browser reads each part's ETag to complete the multipart upload.
- Staging bucket: its own origin (`https://staging.<domain>`). Keep `https://localhost:3000` only on a development bucket, never on production.
- If a CDN fronts media (`CDN_URL`), the same origins apply there.

## 8. Webhooks and OAuth redirects to register

`<API>` = `https://api.<domain>`, `<APP>` = `https://app.<domain>`. Each one only when its feature is switched on.

| Provider | Register | Secret it needs |
|---|---|---|
| Stripe (billing) | webhook `<API>/api/billing/webhook` (checkout.session.completed, customer.subscription.*, invoice.paid, invoice.payment_failed) | `STRIPE_WEBHOOK_SECRET` |
| Stripe Connect (tickets) | webhook for **connected accounts** `<API>/api/payments/webhook` | `STRIPE_CONNECT_WEBHOOK_SECRET` |
| Email provider | bounces/complaints `<API>/api/email/events` (header `X-Email-Webhook-Key`) | `EMAIL_WEBHOOK_SECRET` |
| Email inbound (support replies) | `<API>/api/support/inbound` | `SUPPORT_INBOUND_SECRET` |
| Google sign-in | JavaScript origin `<APP>` | `GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID` |
| GitHub sign-in | callback `<APP>/oauth/github/callback` | `GITHUB_CLIENT_*` |
| YouTube, TikTok, Instagram, Facebook, LinkedIn, X, Twitch | `<API>/api/social/oauth/{youtube,tiktok,instagram,facebook,linkedin,x,twitch}/callback` | platform client id/secret |
| Twitch alerts | `<API>/api/alert-sources/oauth/twitch/callback` | `TWITCH_CLIENT_*` |
| Meeting tools | `<API>/api/connectors/oauth/{linear,slack,jira,asana,notion,google-calendar}/callback` | tool client id/secret |
| Ko-fi | per creator: the webhook URL shown in Settings > Alert sources (`<API>/api/alert-sources/hooks/kofi/<id>`) | the creator's token |
| Transcription service (local only) | progress posts to `<API>/api/transcription/progress` | `TRANSCRIPTION_WEBHOOK_SECRET` (both sides) |

LiveKit needs no webhook (the API polls egress). Outgoing webhooks to customers (`/api/v1`) need nothing registered.

## 9. Scaling: what is safe with several instances

| Part | Several instances? | How |
|---|---|---|
| Socket.io rooms and emits | yes | Redis adapter (`services/socketService.ts`); workers emit through it |
| Socket.io transport | yes, sticky sessions recommended | clients may start on HTTP long-polling before upgrading; without sticky sessions a polling client can bounce between instances. Turn on the load balancer's session affinity (cookie) for `api.<domain>` |
| Rate limits | yes | counted in Redis (`middleware/rateLimitStore.ts`, fail open) |
| Studio state, go-live handles | yes | Redis (`services/studioStore.ts`) |
| Stream chat, YouTube chat reader | yes | Redis leases `streamchat:lead:<sid>`, `ytchat:lead:<sid>:<account>` (one reader per session) |
| Live viewer counts | yes | Redis presence |
| Queue jobs | yes, any number of workers | Bull; each job runs once; ids fixed where a retry must not double (posts, webhooks, reminders) |
| One live meeting per session | yes | unique partial index (`models/Meeting.ts`) |
| Billing/Connect webhooks | yes | event-id claim (`BillingEvent`) |
| Publishing, Engager sends, agent actions | yes | conditional claims and unique keys (backend/CLAUDE.md) |
| Stream usage settle | yes | conditional claim on `StreamRun.endedAt` (fixed in this pass) |
| Timed loops (reminders, upload watch, retention, Engager, export recovery) | **one process** | `TIMED_LOOPS=true` on exactly one worker. Reminders and the Engager claim rows, but the upload notice and export recovery read then write, so two copies could double a notice or a recovery |
| Daily backup + restore drill | one worker | `BACKUP_ENABLED=true` on the same worker (needs mongodump, in the image) |
| Stream alerts queue | per instance | in memory, one per studio (`services/alerts/alertQueue.ts`): a test alert sent to another instance plays on that instance's queue. Fine at launch; move to Redis before many concurrent shows |
| Meeting live transcription | per instance | runs where the meeting's socket is |

**Never run a reverse proxy (or anything that forwards outside traffic) on the API's host that talks to the API over 127.0.0.1**: Ask Cue agent sign-ins are trusted only from loopback (`utils/agentRoutes.ts`), so such a proxy would make outside requests look local. Put the load balancer or proxy on its own host or container network, and keep `AGENT_INTERNAL_API_URL` pointing at the API process itself.

Start with 2 API (1 vCPU / 1 GB each) and 1 worker (2-4 vCPU / 4-8 GB). Add workers on queue backlog (`queues.*.oldestWaitingSec`, OPS_MONITORING alerts). `EXPORT_WORKER_CONCURRENCY` (2) and `EXPORT_CHUNK_CONCURRENCY` (2) bound ffmpeg per worker.

## 10. Smoke test after each deploy

Automated: `SMOKE_WEB=https://app.<domain> SMOKE_API=https://api.<domain> SMOKE_EMAIL=... SMOKE_PASSWORD=... npm run smoke` (dedicated account; `--no-stream` until MediaMTX is up).

By hand, in order:

- [ ] `GET <API>/health/live` 200; `GET <API>/health/ready` 200 with `hard.mongodb/redis/storage = ok`; worker `:8001/health/ready` 200 (through the platform's private network).
- [ ] `/health/ready` `providers`: transcription, translation and TTS name the hosted providers, `ready: true`.
- [ ] `<APP>` loads, no console errors, `/status` shows all green.
- [ ] Sign up, verify email (real inbox), sign out, sign in with password and with Google; open the dashboard after a verify-link sign-in (section 5 cookie issue).
- [ ] Create a studio, open the green room, camera and mic work, join as a guest from a second browser on another network (TURN).
- [ ] Record 1 minute with two people; the take assembles (Library), waveform and transcript appear (worker logs show the jobs).
- [ ] Upload a file from the Library (R2 CORS, multipart), it plays.
- [ ] Export an edit (Chromium in the worker), download it.
- [ ] Go live to a private YouTube/Twitch test channel or the private test stream; stop; the live chip clears.
- [ ] Emails arrive from the real domain (SPF/DKIM pass).
- [ ] Redeploy the API with a job running: it drains (no 5xx at the load balancer), the job finishes or is retried.

## 11. Owner decisions still needed

1. Hosting provider for API and workers (Fly.io / Render / Railway / VMs) and for the web app (Vercel or container) (OWNER_ACTIONS 2.1).
2. Region, and EU data residency at launch or later (3.18): decides Atlas, Redis, LiveKit and R2 regions together.
3. Speech provider (B2): hosted (Deepgram / AssemblyAI) or a GPU host for local Whisper; translation (DeepL / Google) and voices (ElevenLabs / Azure / Google).
4. LiveKit Cloud or self-hosted (cost after the load test; LOAD_AND_COST.md).
5. Monthly budget ceiling for hosting, LiveKit minutes, GPU and AI keys (sets plan caps and alerts).

## 12. Local verification (2026-12-02)

On this Mac (Docker in Colima, arm64, 2 CPUs / 4 GB): every image above except the GPU one was built with BuildKit and booted together on random loopback ports with a throwaway Mongo 7, a password-protected Redis 7 (`noeviction`) and MinIO standing in for R2, all with `NODE_ENV=production`:

- API (`PROCESS_ROLE=api`) and worker (`dist/worker.js`): `/health/live` 200 and `/health/ready` 200 on both (`hard` mongodb/redis/storage all `ok`; `degraded` only for LiveKit, which was not running, and translation/TTS, which production refuses by licence as designed). Docker's own healthchecks reported all four backend/Python containers `healthy`.
- A job added on the API process (a database backup) was not run there and was run by the worker: `mongodump` from the image, archive uploaded to the bucket.
- The API reached the transcription container through `TRANSCRIPTION_API_URL` (`soft.transcription = ok`); a file written by the API container into the shared `/work/tmp` volume was transcribed by path by the transcription container (same uid, faster-whisper `tiny`).
- `docker stop` on API and worker: `Shutdown: SIGTERM received, draining` then `Shutdown: done` within 2-4 s, exit code 0.
- Web container: `/`, `/status`, `/signin`, `/egress`, `/pricing` 200; static chunks and `public/mediapipe` served; `X-Frame-Options`, CSP `frame-ancestors`, HSTS headers present. The `next build` inside Docker needed `--build-arg BUILD_HEAP_MB=3072` on this 4 GB VM (about 15 minutes); give the production builder 8 GB and keep the default.
- TTS and translation containers: `/health` 200.
- Security fixes (same day, after review): with the production MediaMTX config (1.21.3, password from env), an RTMP push with no login, a wrong password, the read-only `any` account, or to a path outside `live/`/`audience/` was refused; the right login published; a second publisher on the live path was refused (`overridePublisher: no`); HLS read worked with CORS for the app origin only. Without the env password, the right password was refused too (the file's placeholder matches nothing). The transcription image refused to start without `AI_SERVICE_SECRET`; with it, `/transcribe` without or with a wrong header answered 401, a path outside `/work/tmp` (`/etc/passwd`, a `../` escape) 400, and a file in the shared folder was transcribed.
- Not covered locally: LiveKit + egress (`compose.selfhost.yml`), Caddy and TLS, the GPU image, real R2 CORS, a real browser session against the containers.

## 13. Environment

### Backend (API and worker)

<!-- env:begin (generated by scripts/deploy/env-doc.mjs; do not edit by hand) -->

225 variables, read by both the API and the worker (same image, same settings). "required" = the process refuses to start without it.


#### Core, processes, Redis, uploads, backups, streams

| Variable | Production | Default | What |
|---|---|---|---|
| `NODE_ENV` | set to `production` | `development` | production on every hosted server: turns on the production refusals (licences, test-only switches) and the required secrets. |
| `PORT` |  | `8000` | The API port inside the container (the load balancer forwards 443 to it). |
| `USE_HTTPS` |  | `false` | Local development only (self-signed certs in ../certs); behind a load balancer TLS ends there, so leave it off. |
| `DEBUG` |  | on, off in production | Verbose logs. Must be unset in production. |
| `MONGODB_URI` | **required** |  | The database (MongoDB Atlas in production: mongodb+srv://...). |
| `REDIS_HOST` |  | `127.0.0.1` | Redis for queues, sockets, rate limits and leases (config/redis.ts); see REDIS_URL for a managed one. |
| `REDIS_PORT` |  | `6379` | Port of REDIS_HOST. |
| `REDIS_URL` |  | (empty) | One address for a managed Redis (redis://, or rediss:// for TLS); wins over host, port and password when set. |
| `REDIS_USERNAME` |  | (empty) | Redis ACL user (managed Redis), with REDIS_PASSWORD. |
| `REDIS_PASSWORD` |  | (empty) | Redis password (managed Redis). |
| `REDIS_TLS` |  | `false` | TLS to Redis (most managed providers); a rediss:// REDIS_URL turns it on too. |
| `PROCESS_ROLE` | `api` or `worker` | `all` | What this process runs: all (API, sockets, queues and timed loops; the default), api, or worker (dist/worker.js). docs/DEPLOY.md. |
| `SHUTDOWN_TIMEOUT_MS` |  | `25000` | How long a stopping process waits for open requests and running jobs before it exits anyway. |
| `WORKER_HEALTH_PORT` |  | `8001` | Worker role only: the port of its /health/live and /health/ready. |
| `TIMED_LOOPS` |  | `true` | Run the timed loops and boot recoveries (reminders, sweeps, export recovery) on this job process. On exactly one. |
| `TRUST_PROXY` |  | `0` | Proxy hops in front of the app (load balancer = 1), so rate limits see the visitor's address. |
| `USAGE_ENFORCE` |  | off, on in production | Refuse work past a plan's monthly limits (usage is always counted). On in production. |
| `UPLOAD_MAX_GB` |  | `10` | Largest file a person can add to their Library, by either upload route, in GB. |
| `UPLOAD_AUTO_TRANSCRIBE` |  | `true` | Start the transcript by itself once an added file is ready (the plan's AI minutes still apply). |
| `URL_IMPORT_ALLOW_PRIVATE` | ignored in production | `false` | TEST ONLY: let imports from a link reach private, loopback and link-local addresses and any port (the e2e test serves its file from localhost). Never honoured in production, whatever it is set to. |
| `GOOGLE_PICKER_API_KEY` |  | (empty) | Add recordings > From Google Drive: the browser API key the Google Picker needs (restrict it to the site's address and the Picker API). With GOOGLE_CLIENT_ID it turns the Drive option on; empty keeps it "not set up". |
| `DROPBOX_APP_KEY` |  | (empty) | Add recordings > From Dropbox: the Dropbox app key for the Chooser. Empty keeps it "not set up". |
| `SENTRY_DSN` |  | (empty) | Sentry project key; empty keeps error reporting off. |
| `ANALYTICS_KEY` |  | (empty) | Product analytics project key (PostHog); empty keeps product analytics off (services/analytics, docs/ANALYTICS.md). |
| `ANALYTICS_HOST` |  | `https://eu.i.posthog.com` | Where events go: PostHog EU cloud by default; a self-hosted PostHog address works too. |
| `ANALYTICS_DEBUG` |  | `false` | Write every accepted event to the log (local checks); sends nothing unless ANALYTICS_KEY is set. |
| `BACKUP_ENABLED` |  | `false` | Back the database up to the bucket once a day (services/backup.ts). |
| `BACKUP_KEEP_DAYS` |  | `30` | Days of daily database backups kept in the bucket. |
| `REC_BACKUP_ENABLED` |  | `true` | The server's backup copy of each person in a take (services/backupCopy/); needs LiveKit egress and R2. |
| `REC_BACKUP_KEEP_DAYS` |  | `7` | Days a person's backup copy is kept once their own recording fully arrived and was assembled. |
| `REC_BACKUP_WAIT_MIN` |  | `30` | Minutes after a take ends to wait for a person's own upload before their backup copy is used instead. |
| `CONTENT_EXPORT_PART_MB` |  | `2048` | Largest zip part of "Download all my content" in MB (default 2048, like Google Takeout; kept under 4096, no zip64); a file larger than a part is offered as its own link. |
| `TEST_STREAM_RTMP_URL` |  | (empty) | Private test streams: where the encoder sends (rtmp://host/app; a random key is added) and that server's player for the same app. Empty keeps them off. |
| `TEST_STREAM_PLAYER_URL` |  | (empty) | Player address for TEST_STREAM_RTMP_URL (HLS over HTTPS). |
| `AUDIENCE_RTMP_URL` |  | (empty) | The webinar watch page's own feed (large-audience view-only mode): where the program egress also sends (rtmp://host/app; the webinar's secret key is added) and the same server's HLS base (<base>/<key>/index.m3u8). Empty keeps it off. |
| `AUDIENCE_HLS_URL` |  | (empty) | HLS base address for AUDIENCE_RTMP_URL. |
| `MEDIA_PUBLISH_USER` |  | `cue-publisher` | The media server's publish account (deploy/mediamtx/mediamtx.yml): added to every test-stream and audience push as ?user=&pass=. Empty: no credential (local dev). |
| `MEDIA_PUBLISH_PASS` |  | (empty) | Password of MEDIA_PUBLISH_USER; the same value as the server's MTX_AUTHINTERNALUSERS_0_PASS. Random, never the HLS path key. |

#### Sign-in tokens

| Variable | Production | Default | What |
|---|---|---|---|
| `JWT_SECRET` | **required** |  | Signs sign-in tokens (and keys the monitoring hashes). Random, 32+ bytes, never reused. |
| `JWT_REFRESH_SECRET` | **required** |  | Still required although unused since rotating refresh tokens; set a random value. |
| `JWT_EXPIRE` |  | `15m` | Access token lifetime. |
| `JWT_REFRESH_EXPIRE` |  | `30d` | Refresh token lifetime. |
| `BOOKING_TOKEN_SECRET` |  | (empty) | Signs guest booking links (reschedule, cancel, release; services/guestBooking/tokens.ts). Empty = derived from JWT_SECRET, so rotating JWT_SECRET then breaks links already emailed; set a random 32+ byte value. |

#### Web app address

| Variable | Production | Default | What |
|---|---|---|---|
| `FRONTEND_URL` |  | `http://localhost:3000` | The web app origin, exactly (https://app.example.com): CORS, socket origin check, links in emails. |
| `COOKIE_DOMAIN` |  | (empty) | Parent domain the sign-in cookie is shared on when the app and API are sibling hosts (.cue.example for app. and api.); empty = API host only. Must contain FRONTEND_URL and PUBLIC_API_URL. |
| `PACK_CONTENT_ORIGIN` |  | `IS_PROD ? '' : 'http://127.0.0.1:5090'` | Show pack content origin (docs/THEME_PACKS.md 5): imported pack files are served only from here, on a registrable domain of its own (cuepack-usercontent.net), never a subdomain of the app. Production: https and not the app's domain (refused at start-up). Dev: http://127.0.0.1:<PACK_CONTENT_PORT>, a different site from localhost. |
| `PACK_CONTENT_PORT` |  | `0` | Port this process serves the pack origin on (services/packs/origin.ts); 0 = not here (production runs dist/packOrigin.js on its own host). |
| `PACK_FRAME_ANCESTORS` |  | (empty) | Extra origins allowed to frame pack content (space-separated), besides FRONTEND_URL: the address the stream renderer opens, when it differs. |

#### Storage (R2), public API address, podcasts, watch links

| Variable | Production | Default | What |
|---|---|---|---|
| `R2_ENDPOINT` | **required** |  | Cloudflare R2 S3 endpoint (https://<account>.r2.cloudflarestorage.com). |
| `R2_ACCESS_KEY_ID` | **required** |  | R2 API token key id (object read/write on the bucket). |
| `R2_SECRET_ACCESS_KEY` | **required** |  | R2 API token secret. |
| `R2_BUCKET_NAME` |  | `opus-recordings` | Media bucket (recordings, exports, clips, backups). |
| `CDN_URL` |  | (empty) | Public address in front of media or the podcast feed, when a CDN is used. |
| `PUBLIC_API_URL` |  | (empty) | The API's public address for podcast feeds and episode files (https://api.example.com); empty: taken from each request. |
| `PODCAST_STATS_DAYS` |  | `30` | Days a counted podcast download row (hashed address) is kept for dedupe and the stats chart. |
| `PODCAST_STATS_SALT` |  | (empty) | Salt for hashing a listener's address and browser; empty: JWT_SECRET (warned in production, config/secrets.ts). |
| `PODCASTINDEX_KEY` |  | (empty) | Podcast Index API key and secret (services/podcast/podcastIndex.ts, add a feed by its address). Empty: "not set up", the owner submits on podcastindex.org instead. |
| `PODCASTINDEX_SECRET` |  | (empty) | Podcast Index API secret, with PODCASTINDEX_KEY. |
| `WATCH_TOKEN_SECRET` |  | (empty) | Signs webinar watch and unsubscribe links; empty: JWT_SECRET (warned in production). Old links keep working (services/watchTokenMigration.ts). |

#### LiveKit, exports, auto-frame

| Variable | Production | Default | What |
|---|---|---|---|
| `LIVEKIT_API_KEY` |  | `devkey` | LiveKit project key (LiveKit Cloud or the self-hosted livekit.yaml keys). Dev default devkey. |
| `LIVEKIT_API_SECRET` |  | `secret` | LiveKit project secret. Dev default secret. |
| `LIVEKIT_WS_URL` |  | `ws://localhost:7880` | LiveKit address browsers connect to (wss://<project>.livekit.cloud or wss://lk.example.com). |
| `EGRESS_TEMPLATE_URL` |  | (empty) | Cue's stream renderer page (LiveKit custom egress template). Empty = LiveKit's default layout. |
| `HOST_GRACE_SECONDS` |  | `180` | How long a show waits for a host who dropped out before ending (services/hostPresence.ts). |
| `EXPORT_WORKER_CONCURRENCY` |  | `2` | Editor exports (services/export): exports rendering at once in this process. |
| `EXPORT_CHUNK_CONCURRENCY` |  | `2` | ffmpeg commands one export runs at once. |
| `EXPORT_LOCAL_INPUT_MAX_MB` |  | `512` | A source file up to this size is copied to local disk for an export; a larger one is read from storage in ranges. |
| `FOOTAGE_JOB_TIMEOUT_MIN` |  | `180` | Minutes one steadied copy or Keep-in-frame job may run before it is stopped and marked failed (queues/footageQueue.ts). |
| `EXPORT_BROWSER_PATH` |  | (empty) | Headless Chromium for export layers; empty uses Playwright's chromium-headless-shell (in the image). |
| `SUBJECT_PYTHON` |  | `python3` | The Python with numpy and OpenCV that finds people for Keep in frame (assets/subject/detect.py). |
| `CLIP_AV_SIGNALS` |  | `true` | Clip detection also listens and looks (laughter, loud moments, movement; services/avSignals). Off: transcript only. |
| `CLIP_AV_WEIGHTS` |  | (empty) | JSON of points per sound/picture signal, e.g. {"laughter":14,"motion":0} (utils/clipAvScore DEFAULT_AV_WEIGHTS). Empty: the defaults. |
| `EXPORT_LAYER_URL` |  | (empty) | Where export workers load the layer page (frontend /export-layer); empty uses FRONTEND_URL. |
| `EXPORT_OVERLAY_LOAD_MS` |  | `15000` | Time an export waits for a layer page to load. |
| `STREAM_DELAY_INGEST_URL` |  | (empty) | Stream delay: where LiveKit egress pushes a delayed destination (Cue's MediaMTX, e.g. rtmp://cue-rtmp:1935/delay). Empty = stream delay off (a delayed destination cannot go live). |
| `STREAM_DELAY_PULL_URL` |  | (empty) | Where the delay relay reads that path back (the same MediaMTX as seen from the API host, e.g. rtmp://127.0.0.1:1935/delay). Empty = STREAM_DELAY_INGEST_URL. |
| `STREAM_DELAY_DIR` |  | (empty) | Folder for the delay buffers (about delay x bitrate per delayed destination). Empty = the system temp folder. |
| `STREAM_DELAY_FFMPEG` |  | `ffmpeg` | The ffmpeg the delay relay runs. |
| `STREAM_DELAY_MAX_RELAYS` |  | `20` | Delayed destinations one API process relays at once; more are refused with a plain reason. |
| `EGRESS_STUB` | ignored in production | `false` | Test only, ignored in production: a stand-in for LiveKit Egress that pushes a test picture with ffmpeg (services/egressStub.ts). |
| `LMS_PACKAGE_MAX_MB` |  | `2048` | Largest video an Export for LMS package carries inside its zip (services/lms/); larger ones stream from Cue instead. At most 3800 (zip without zip64). |
| `MEETING_PAGE_SIZE` |  | `25` | Large meetings: tiles on one gallery page on a desktop (4-49; phones show fewer). The client receives video only for these. |
| `MEETING_TOP_SPEAKERS` |  | `5` | Large meetings: how many of the latest speakers each person hears at once (1-12). Everyone else's audio is not received. |
| `STUDIO_WAITING_ROOM_DEFAULT` |  | `true` | New studio (non-meeting) sessions start with their waiting room on: guests arriving by the link wait until let in (utils/meetingRoom.ts startingRoom). Off keeps the old walk-in behaviour for new sessions too. |
| `ASK_TO_JOIN_DEFAULT` |  | `true` | New sessions let signed-in people with no seat ask to join from the studio address (services/askToJoin.ts). Sessions made before the feature stay off. |

#### Email and support

| Variable | Production | Default | What |
|---|---|---|---|
| `EMAIL_USER` |  | (empty) | SMTP user (with EMAIL_SMTP_HOST; empty host = Gmail). |
| `EMAIL_APP_PASSWORD` |  | (empty) | SMTP password or provider token. |
| `EMAIL_FROM` |  | (empty) | From address (on the domain with SPF/DKIM). |
| `EMAIL_MODE` | unset or `send` | `send` (`outbox` when NODE_ENV=test) | 'send' mails through SMTP; 'outbox' writes each message as a JSON file to EMAIL_OUTBOX_DIR and sends nothing (dev, checks, e2e). |
| `EMAIL_OUTBOX_DIR` |  | (empty) | Outbox mode only: where emails are written instead of sent. |
| `EMAIL_SMTP_HOST` |  | (empty) | SMTP host of the sending provider (Postmark, SES, Resend...). Empty: Gmail with EMAIL_USER / EMAIL_APP_PASSWORD (dev only; docs/EMAILS.md). |
| `EMAIL_SMTP_PORT` |  | `587` | SMTP port (587 STARTTLS). |
| `EMAIL_MESSAGE_ID_DOMAIN` |  | (empty) | Domain after the @ in every Message-ID (your sending domain). Empty: the From address's domain. |
| `EMAIL_WEBHOOK_SECRET` |  | (empty) | Shared secret the provider's bounce/complaint webhook sends as X-Email-Webhook-Key. Empty turns the webhook off. |
| `CONTACT_INBOX` |  | (empty) | Where the public contact form delivers. Empty disables the form (it answers 503). |
| `SUPPORT_EMAIL` |  | (empty) | Where support chat messages are emailed (services/support/). Empty: logged only. |
| `SUPPORT_REPLY_KEY` |  | (empty) | Shared secret for the team's reply route (/api/support/internal). Empty turns that route off. |
| `SUPPORT_API_URL` |  | (empty) | The API's public address, for the thread link in the team's email. Empty: this server on localhost. |
| `SUPPORT_STAFF_IDS` |  | (empty) | Comma-separated user ids of the Cue support team (staff inbox at /support/inbox). ADMIN_USER_ID is always staff. Empty: inbox off. |
| `SUPPORT_REPLY_HOURS` |  | `24` | Hours the person is promised a first reply in (shown in support chat; SLA chips in the inbox). |
| `SUPPORT_HELPDESK_WEBHOOK_URL` |  | (empty) | Optional help-desk webhook (Plain, Front, Help Scout via Zapier...): new threads and messages are POSTed here as JSON. Empty: off. |
| `SUPPORT_HELPDESK_SECRET` |  | (empty) | Signs the help-desk webhook body (X-Cue-Signature: sha256=<hmac>). Required for the webhook to send. |
| `SUPPORT_INBOUND_ADDRESS` |  | (empty) | Inbound mail: replies by email land in the thread. Address like reply@inbound.example.com (plus-addressed per thread). Empty: off. |
| `SUPPORT_INBOUND_SECRET` |  | (empty) | Shared secret for POST /api/support/inbound (X-Support-Inbound-Key or HTTP Basic password) and for signing reply addresses. |
| `STREAM_KEY_SECRET` | **required** |  | Encrypts saved stream keys (Setups). Required in production; dev falls back to JWT_SECRET. |

#### Social platforms, stream chat, meeting tools, public API

| Variable | Production | Default | What |
|---|---|---|---|
| `SOCIAL_TOKEN_SECRET` |  | (empty) | Seals stored platform tokens (YouTube, TikTok). Empty: the stream key secret is used. |
| `YOUTUBE_CLIENT_ID` |  | (empty) | Publishing to YouTube (services/social/): the Google Cloud OAuth client. Empty keeps it "not set up". |
| `YOUTUBE_CLIENT_SECRET` |  | (empty) | Secret for `YOUTUBE_CLIENT_ID`. |
| `YOUTUBE_AUDITED` |  | `false` | The Google Cloud project passed YouTube's API audit: uploads may be public or unlisted. Off: private only. |
| `YOUTUBE_DAILY_QUOTA` |  | `10000` | The project's YouTube Data API units per day (Google's default is 10,000). |
| `YOUTUBE_UPLOAD_UNITS` |  | `1600` | Units one videos.insert costs on Google's quota calculator. |
| `YOUTUBE_METRICS_RESERVE` |  | `3400` | YouTube units kept for uploads: results fetching waits for the next day when fewer than this would remain. |
| `SOCIAL_METRICS_ENABLED` |  | `true` | Post results fetching (services/social/metrics): on unless set to false. |
| `TIKTOK_CLIENT_KEY` |  | (empty) | Publishing to TikTok: the TikTok for Developers app (Login Kit + Content Posting API). Empty keeps it "not set up". |
| `TIKTOK_CLIENT_SECRET` |  | (empty) | Secret for `TIKTOK_CLIENT_KEY`. |
| `TIKTOK_AUDITED` |  | `false` | The TikTok app passed the Content Posting audit: direct posts may be public. Off: drafts to the inbox or only-me posts. |
| `META_APP_ID` |  | (empty) | Publishing to Instagram and Facebook Pages: the Meta app (Facebook Login for Business). Empty keeps both "not set up". |
| `META_APP_SECRET` |  | (empty) | Secret for `META_APP_ID`. |
| `META_CONFIG_ID` |  | (empty) | Facebook Login for Business configuration id (permissions picked in the app dashboard). Empty: scopes are sent instead. |
| `META_APP_REVIEWED` |  | `false` | The Meta app passed App Review for the publishing permissions: anyone may connect. Off: only people with a role on the app. |
| `LINKEDIN_CLIENT_ID` |  | (empty) | Publishing to LinkedIn: the LinkedIn developer app (Share on LinkedIn + Sign In with OpenID Connect). Empty keeps it "not set up". |
| `LINKEDIN_CLIENT_SECRET` |  | (empty) | Secret for `LINKEDIN_CLIENT_ID`. |
| `LINKEDIN_ORG_POSTING` |  | `false` | The app was approved for the Community Management API: posting to Company Pages the member administers. |
| `LINKEDIN_POST_ANALYTICS` |  | `false` | LinkedIn approved the app for post analytics (Community Management API: r_member_postAnalytics, r_organization_social). Off: LinkedIn results say they wait for that approval. |
| `LINKEDIN_API_VERSION` |  | `202510` | LinkedIn-Version header for the versioned /rest API (YYYYMM). |
| `X_CLIENT_ID` |  | (empty) | Publishing to X: the X developer app's OAuth 2.0 client (confidential). Empty keeps it "not set up". |
| `X_CLIENT_SECRET` |  | (empty) | Secret for `X_CLIENT_ID`. |
| `STREAM_CHAT_CONNECT` |  | `false` | Stream chat (services/streamChat/): read chat from YouTube and Twitch while live. Off: every platform shows "not connected", nothing calls out. |
| `STREAM_CHAT_FACEBOOK` |  | `false` | Stream chat: also read Facebook Page live comments (polling the Graph API). Off until Meta App Review grants the Page comment permissions. |
| `STREAM_CHAT_KEEP_DAYS` |  | `365` | Stream chat saved with a take is deleted this many days after it was written, even while the take is kept (0 = kept with the take). |
| `LINEAR_CLIENT_ID` |  | (empty) | Meeting agent actions (services/connectors/): Linear's OAuth app. Empty keeps Linear "not set up". |
| `LINEAR_CLIENT_SECRET` |  | (empty) | Secret for `LINEAR_CLIENT_ID`. |
| `SLACK_CLIENT_ID` |  | (empty) | Meeting agent actions: the Slack app (OAuth v2, incoming-webhook scope). Empty keeps Slack "not set up". |
| `SLACK_CLIENT_SECRET` |  | (empty) | Secret for `SLACK_CLIENT_ID`. |
| `JIRA_CLIENT_ID` |  | (empty) | Meeting agent actions: the Atlassian OAuth 2.0 (3LO) app for Jira. Empty keeps Jira "not set up". |
| `JIRA_CLIENT_SECRET` |  | (empty) | Secret for `JIRA_CLIENT_ID`. |
| `ASANA_CLIENT_ID` |  | (empty) | Meeting agent actions: the Asana OAuth app. Empty keeps Asana "not set up". |
| `ASANA_CLIENT_SECRET` |  | (empty) | Secret for `ASANA_CLIENT_ID`. |
| `NOTION_CLIENT_ID` |  | (empty) | Meeting agent actions: the Notion public integration (OAuth). Empty keeps Notion "not set up". |
| `NOTION_CLIENT_SECRET` |  | (empty) | Secret for `NOTION_CLIENT_ID`. |
| `GOOGLE_CALENDAR_CLIENT_ID` |  | (empty) | Meeting agent actions: a Google OAuth client for Calendar (calendar.events). May be the same client as YouTube's. Empty keeps Google Calendar "not set up". |
| `GOOGLE_CALENDAR_CLIENT_SECRET` |  | (empty) | Secret for `GOOGLE_CALENDAR_CLIENT_ID`. |
| `TWITCH_CLIENT_ID` |  | (empty) | The one Twitch developer app: going live by signing in (services/social/twitchApi.ts) and stream alerts (EventSub, services/alerts/sources/). Empty keeps both "not set up". |
| `TWITCH_CLIENT_SECRET` |  | (empty) | Secret for `TWITCH_CLIENT_ID`. |
| `SOCIAL_QUEUE_PREFIX` |  | `bull` | Redis key prefix of the publish queue (default 'bull', Bull's own). Checks set a throwaway one so they never take real jobs. |
| `SOCIAL_PUBLISH_CONCURRENCY` |  | `8` | Posts one worker publishes at once (uploads and status checks). Each platform's own cap still applies on top (services/social/publishSlots.ts: one upload per connected account, a per-platform ceiling, YouTube's daily quota, TikTok's and Meta's daily posting caps). |
| `API_RATE_PER_MIN` |  | `120` | Public API (/api/v1): requests per minute per API key. |
| `API_COUNTRY_HEADER` |  | `cf-ipcountry` | Request header the edge sets with the visitor's two-letter country (Cloudflare: cf-ipcountry); the only location kept about an API key's use. |
| `WEBHOOK_ALLOW_PRIVATE` | ignored in production | `false` | TEST ONLY: let webhook endpoints be private or loopback addresses on any port (the checks run a local receiver). Never honoured in production. |
| `WEBHOOK_BACKOFF_SCALE` | fixed in production | `1` | TEST ONLY: multiplies the webhook retry waits (checks use a tiny value). Always 1 in production. |
| `SOCIAL_STUB` | ignored in production | `false` | TEST ONLY: every publishing platform is answered by the in-process fake (services/social/stub/), with stub app credentials. Never honoured in production. |
| `SOCIAL_RETRY_SCALE` | fixed in production | `1` | TEST ONLY: multiplies the publish retry waits (e2e uses a tiny value). Always 1 in production. |
| `SOCIAL_EXPIRY_WARN_DAYS` |  | `7` | Days before a connection to a platform ends that its people are warned to reconnect. |
| `ENGAGE_KEEP_DAYS` |  | `30` | The Engager (services/engage/): days a pulled comment is kept after it was written. |
| `ENGAGE_YT_SHARE` |  | `0.2` | Share of YouTube's daily quota the Engager may spend on comments (0..1). |
| `ENGAGE_RESERVE_UPLOADS` |  | `2` | Uploads (with thumbnail) that must still fit in the day after any comment call. |
| `ENGAGE_POLL_MIN` |  | `15` | Minutes between polls of one account while it has a post from the last 7 days (else 4x longer). |
| `ALERT_YOUTUBE_DAILY_UNITS` |  | `3000` | YouTube units per Pacific day that live-chat alerts may spend, across every host (the rest stays for uploads). |
| `ALERT_YOUTUBE_POLL_MS` |  | `30000` | Shortest wait between two live-chat reads per stream, ms (YouTube's own pollingIntervalMillis wins when longer). |
| `COMPETITOR_YT_SHARE` |  | `0.05` | Share of YouTube's daily quota the daily competitor read may spend (0..1); it also keeps ENGAGE_RESERVE_UPLOADS uploads' worth free. |
| `YOUTUBE_PUBLIC_API_KEY` |  | (empty) | Optional YouTube Data API key for reading public channel numbers when a workspace has no connected YouTube channel (competitors). |

#### Sign in with Google / GitHub

| Variable | Production | Default | What |
|---|---|---|---|
| `GOOGLE_CLIENT_ID` | **required** |  | Google sign-in web client id (same value as the frontend NEXT_PUBLIC_GOOGLE_CLIENT_ID). |
| `GOOGLE_CLIENT_SECRET` |  | (empty) | The same Google web client's secret. With it, "Continue with Google" is our own button and a code flow (GET /api/oauth/google/url, POST /api/oauth/google/code; redirect URI <FRONTEND_URL>/oauth/google/callback). Without it the page falls back to the button Google draws. One Tap needs only the client id. |
| `GITHUB_CLIENT_ID` |  | (empty) | GitHub sign-in (not wired in the app yet). |
| `GITHUB_CLIENT_SECRET` |  | (empty) | Secret for `GITHUB_CLIENT_ID`. |

#### Single sign-on

| Variable | Production | Default | What |
|---|---|---|---|
| `SSO_FAKE_IDP` | ignored in production | `false` | TEST ONLY: mounts an in-process fake OpenID provider at /api/dev/fake-oidc (services/sso/fake/) and lets a connection use its issuer. Never honoured in production. |
| `SSO_FAKE_DNS` | ignored in production | `false` | TEST ONLY: domain verification reads TXT records from an in-memory table (POST /api/dev/fake-dns) instead of DNS. Never honoured in production. |
| `CUSTOM_DOMAIN_TARGET` |  | (empty) | The hostname workspaces point their domain at with a CNAME (domains.cue.example); empty = custom domains are not set up here and every Host is served as before. |
| `APP_HOSTS` |  | (empty) | Extra hostnames that are Cue's own besides FRONTEND_URL, PUBLIC_API_URL, PACK_CONTENT_ORIGIN and COOKIE_DOMAIN's subdomains (comma-separated); once custom domains are on, a Host not listed and not verified is refused. |

#### AI providers and billing

| Variable | Production | Default | What |
|---|---|---|---|
| `TRANSCRIPTION_API_URL` |  | `http://localhost:5002` | TRANSCRIBE_PROVIDER=local: the transcription service (needs the same temp folder as this process, docs/DEPLOY.md). |
| `TRANSCRIPTION_WEBHOOK_SECRET` | **required** |  | Shared with the transcription service for its progress calls (/api/transcription/progress). |
| `TRANSLATION_SERVICE_URL` |  | `http://localhost:5003` | TRANSLATE_PROVIDER=local-dev only (refused in production). |
| `TRANSLATION_HEALTH_URL` |  | `http://localhost:5003/health` | Health address of TRANSLATION_SERVICE_URL. |
| `TTS_SERVICE_URL` |  | `http://localhost:5001` | TTS_PROVIDER=local-dev only (refused in production). |
| `AI_SERVICE_SECRET` |  | (empty) | Shared secret for the local Python services (transcription, translation, voices), sent as X-Cue-Service-Secret; they refuse calls without it in production. |
| `TRANSCRIBE_PROVIDER` |  | `local` | AI providers (services/aiProviders/, docs/AI_PROVIDERS.md). Which one runs each feature; a missing key keeps that feature in its "not set up" state. In production `local-dev` translation and TTS are refused (licences). |
| `TRANSLATE_PROVIDER` |  | `local-dev` | local-dev (dev only) \| deepl \| google-cloud (docs/AI_PROVIDERS.md). |
| `TTS_PROVIDER` |  | `local-dev` | local-dev (dev only) \| elevenlabs \| azure \| google. |
| `DEEPGRAM_API_KEY` |  | (empty) | TRANSCRIBE_PROVIDER=deepgram. |
| `DEEPGRAM_MODEL` |  | `nova-3` | Deepgram model. |
| `ASSEMBLYAI_API_KEY` |  | (empty) | TRANSCRIBE_PROVIDER=assemblyai. |
| `ASSEMBLYAI_SPEECH_MODEL` |  | (empty) | AssemblyAI model; empty = its default. |
| `OPENAI_API_KEY` |  | (empty) | TRANSCRIBE_PROVIDER=openai. |
| `OPENAI_TRANSCRIBE_MODEL` |  | `whisper-1` | OpenAI transcription model. |
| `TRANSCRIBE_TIMEOUT_MS` |  | `0` | Time limit of one transcription request, ms; 0 = each provider's own (10 min, AssemblyAI's polling an hour). |
| `DEEPL_API_KEY` |  | (empty) | TRANSLATE_PROVIDER=deepl. |
| `GOOGLE_CLOUD_API_KEY` |  | (empty) | TRANSLATE_PROVIDER=google-cloud or TTS_PROVIDER=google. |
| `ELEVENLABS_API_KEY` |  | (empty) | TTS_PROVIDER=elevenlabs. |
| `ELEVENLABS_MODEL` |  | `eleven_multilingual_v2` | ElevenLabs model. |
| `AZURE_SPEECH_KEY` |  | (empty) | TTS_PROVIDER=azure, with AZURE_SPEECH_REGION. |
| `AZURE_SPEECH_REGION` |  | (empty) | Azure Speech region. |
| `TTS_VOICE_FEMALE` |  | (empty) | Hosted voice id used for the "female" voice; empty = provider default. |
| `TTS_VOICE_MALE` |  | (empty) | Hosted voice id used for the "male" voice; empty = provider default. |
| `ENHANCE_PROVIDER` |  | `local` | Audio enhance (services/audioEnhance/): `local` (ffmpeg here, default) or `auphonic` with AUPHONIC_API_KEY. |
| `AUPHONIC_API_KEY` |  | (empty) | ENHANCE_PROVIDER=auphonic. |
| `AVATAR_PROVIDER` |  | `none` | AI avatar video (services/aiAvatar/): `none` (default, off) or `tavus` with TAVUS_API_KEY. |
| `TAVUS_API_KEY` |  | (empty) | AVATAR_PROVIDER=tavus. |
| `ANTHROPIC_API_KEY` |  | (empty) | Anthropic API key for AI writing (titles, descriptions, tags). Empty keeps those features off (503). |
| `AGENT_INTERNAL_API_URL` |  | (empty) | Where an "Ask Cue" agent run calls Cue's own REST API as the person (services/agent/internalApi.ts); empty = http://127.0.0.1:<PORT>. Must reach this same process's API on a loopback address (agent sign-ins are refused from anywhere else). |
| `AGENT_EVAL_REAL` |  | `false` | Offline only: lets the Ask Cue evals (services/agent/__eval__/run.ts --mode=real\|record) call the real model with ANTHROPIC_API_KEY. Never set in the app, CI or checks. |
| `AGENT_FAKE_MODEL` | ignored in production | `false` | Test stacks only (ignored in production): Ask Cue runs use a scripted model (services/agent/e2eModel.ts) instead of Anthropic, so the panel can be tested end to end with no key and no spend. |
| `STRIPE_SECRET_KEY` |  | (empty) | Stripe billing (config/billing.ts). Without the secret key, the webhook secret and at least one price, payments are "not set up": everyone stays on their current plan and the Billing page says so. |
| `STRIPE_WEBHOOK_SECRET` |  | (empty) | Signing secret of the billing webhook <API>/api/billing/webhook. |
| `STRIPE_PRICE_CREATOR_MONTHLY` |  | (empty) | Price ids (price_...) per paid plan and interval, these six; an empty one is simply not offered. |
| `STRIPE_PRICE_CREATOR_YEARLY` |  | (empty) |  |
| `STRIPE_PRICE_PRO_MONTHLY` |  | (empty) |  |
| `STRIPE_PRICE_PRO_YEARLY` |  | (empty) |  |
| `STRIPE_PRICE_BUSINESS_MONTHLY` |  | (empty) |  |
| `STRIPE_PRICE_BUSINESS_YEARLY` |  | (empty) |  |
| `STRIPE_PORTAL_CONFIG` |  | (empty) | Customer Portal configuration id (bpc_...); empty uses the account's default portal. |
| `STRIPE_TRIAL_DAYS` |  | `0` | Free trial on a first subscription, in days; 0 = no trial. |
| `BILLING_GRACE_DAYS` |  | `7` | Days a past-due subscription keeps its plan before the account drops to Free. |
| `BILLING_STUB` | ignored in production | `false` | TEST ONLY: billing runs against the in-process fake Stripe (services/billing/stub/) with stub keys and prices. Never honoured in production. |
| `READONLY_CLEANUP` |  | `false` | After a trial or plan ends unpaid and the account has been read-only TRIAL.keepDays (90), move its recordings to the Trash (warned 7 days before). Off until the owner turns it on. |
| `TIP_FEE_PERCENT` |  | `5` | Cue's share of each tip, 0-50 (services/money/). OWNER DECISION (OWNER_ACTIONS 3.25): a placeholder until the owner sets it. |
| `MEMBER_FEE_PERCENT` |  | `5` | Cue's share of each membership payment, 0-50. OWNER DECISION (same item). |
| `PAYMENTS_STUB` | ignored in production | `false` | TEST ONLY: tickets, tips, memberships and payout onboarding run against the in-process fake Stripe Connect (services/payments/stub/fakeConnect.ts) with stub keys. Never honoured in production. |
| `PRODUCT_FEE_PERCENT` |  | `5` | Cue's share of each digital product or pay-per-view sale, 0-50. OWNER DECISION (OWNER_ACTIONS 3.26). |
| `PRODUCT_FILE_MAX_MB` |  | `500` | The largest file a creator can sell, 1-4096 MB (a full episode fits the default). OWNER DECISION (same item). |
| `PRODUCT_DOWNLOAD_CAP` |  | `5` | How many times one buyer can download a product file, 1-50. |
| `STRIPE_CONNECT_WEBHOOK_SECRET` |  | (empty) | Creators selling webinar tickets (config/payments.ts): signing secret of the Connect webhook endpoint (events from connected accounts). With STRIPE_SECRET_KEY, selling is "set up"; without either it is off. |
| `TICKET_FEE_PERCENT` |  | `5` | Cue's fee on each ticket, in percent (owner decision; PRODUCT_VISION says 5). |
| `STRIPE_API_VERSION` |  | `2026-11-18.endive` | Stripe-Version sent on the v2 Accounts calls (v1 calls use the account's pinned version). |

#### Admin

| Variable | Production | Default | What |
|---|---|---|---|
| `ADMIN_USER_ID` |  | (empty) | The one account that may open Bull Board (/admin/queues) and the staff inbox. |
| `CHUNK_RETENTION_DAYS` |  | `30` | Days old upload chunks are kept. |

<!-- env:end -->

### Webinar CRM sync (read by `backend/src/config/crmEnv.ts`, not in the table above)

| Variable | Production | What |
|---|---|---|
| `HUBSPOT_CLIENT_ID` / `HUBSPOT_CLIENT_SECRET` | optional | HubSpot public app (docs/OWNER_ACTIONS.md 1.19). Empty: HubSpot is "coming soon to Cue". |
| `SALESFORCE_CLIENT_ID` / `SALESFORCE_CLIENT_SECRET` | optional | Salesforce connected app (OWNER_ACTIONS 1.20). Empty: coming soon. |
| `SALESFORCE_LOGIN_URL` | default | `https://login.salesforce.com`; `https://test.salesforce.com` for a sandbox (nothing else is accepted). |
| `CRM_MAILCHIMP` | default | `true`; `false` hides Mailchimp (hosts paste their own API key). |
| `CRM_STUB`, `CRM_RETRY_SCALE` | never | Test only: in-process fake CRMs and shorter retries; ignored when `NODE_ENV=production`. |

### Web app (build time)

Baked into the bundle by `next build` (Vercel project settings, or `--build-arg` to `frontend/Dockerfile`); a change needs a new build. Template `deploy/settings/frontend.env.example`. `deploy-env.check.mjs` fails when the frontend reads a `NEXT_PUBLIC_` variable not listed here.

| Variable | Production | What |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | **required** | the API origin (`https://api.<domain>`) |
| `NEXT_PUBLIC_APP_URL` | **required** for search and share cards | the public web origin (`https://<domain>`): canonical links, OpenGraph image URLs, `sitemap.xml` and `robots.txt` (`frontend/lib/seo/site.ts`); falls back to `http://localhost:3000` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | for Google sign-in | same value as the backend `GOOGLE_CLIENT_ID` |
| `NEXT_PUBLIC_SENTRY_DSN` | for error reports | frontend Sentry project |
| `NEXT_PUBLIC_STATUS_PAGE_URL` | optional | outside status page instead of `/status` |
| `NEXT_PUBLIC_PACK_CONTENT_ORIGIN` | for imported show packs | the pack content origin, the same value as the API's `PACK_CONTENT_ORIGIN` (its own registrable domain, docs/THEME_PACKS.md 5); empty keeps pack frames off |
| `NEXT_PUBLIC_APP_HOSTS` | for workspace custom domains | Cue's own web hostnames, comma-separated (`app.<domain>,<domain>`); set = custom domains on: any other host is served only when the API says it is a verified workspace domain, and then only its public pages (docs/OWNER_ACTIONS.md 2.22); empty keeps every host as before |
| `NEXT_PUBLIC_DEBUG` | unset | verbose browser logs |
| `NEXT_OUTPUT` | container only | `standalone` (set by `frontend/Dockerfile`) |

### Python services

| Service | Variable | Default | What |
|---|---|---|---|
| transcription | `PORT` | `5002` | |
| transcription | `WHISPER_MODEL` | `small` (CPU image), `large-v3` (GPU image) | tiny / base / small / medium / large-v3 / large-v3-turbo |
| transcription | `WHISPER_DEVICE`, `WHISPER_COMPUTE_TYPE` | `cpu` / int8; `cuda` / float16 | |
| transcription | `WHISPER_BEAM_SIZE`, `WHISPER_VAD`, `WHISPER_CPU_THREADS`, `WHISPER_NUM_WORKERS` | 5, off, min(8, CPUs), 1 | `transcription-service/engines.py` |
| transcription | `BACKEND_URL`, `TRANSCRIPTION_WEBHOOK_SECRET` | `http://localhost:8000` | progress posts to the API |
| transcription | `HF_HOME` | `/models` | model cache (volume) |
| transcription | `ALLOWED_AUDIO_DIRS` | `/work/tmp` in production, the temp folder in development | folders `audio_path` may point into (`os.pathsep`-separated; realpath checked) |
| all three | `AI_SERVICE_SECRET` | (none) | must equal the backend's; work routes (`/transcribe`, `/translate`, `/generate`, `/clone`, `/preview`) answer 401 without `X-Cue-Service-Secret`; **required** (refuses to start) when `NODE_ENV` or `FLASK_ENV` is `production`; unset in local development = open |
| all three | `HOST` | `127.0.0.1` | local `python app.py` listens on this machine only; images run gunicorn on 0.0.0.0 inside their network and are never published (`-p 127.0.0.1:...` at most) |
| all three | `SENTRY_DSN`, `NODE_ENV` | | error reports; `NODE_ENV=production` is the default in the transcription images |
