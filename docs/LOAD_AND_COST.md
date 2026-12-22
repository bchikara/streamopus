# Load and cost test kit

Tracker item `prod-load-test`. This is the kit for checking how Cue holds up under load and what an hour of use costs. It is built to run against a **staging stack**. First run (2026-12-10, one local single-node stack): results, fixes and the bottlenecks ranked in `docs/LOAD_TEST.md`. Every number below is still a **starting assumption** until staging runs replace it.

- Scripts: `scripts/load/` (Node 22+, no new dependencies: undici, socket.io-client and bull come from the root `node_modules`, and `mongodb` from `backend/node_modules`).
- Reports: `scripts/load/.results/<script>-<time>.json` and `.md`. Set `LOAD_OUT_DIR` to write them somewhere else. The folder is git-ignored.
- Checks: `scripts/load/__checks__/` cover the percentile and report math and the safety guard. They run with `npm run checks`.
- Types: `node_modules/.bin/tsc -p scripts/load/tsconfig.json` (checkJs, strict).

## Safety rules (enforced in code, `scripts/load/lib/guard.mjs`)

1. Nothing runs without `TARGET` (the API origin, e.g. `https://api.staging.example.net`).
2. Production hosts are always refused. The built-in list (`PRODUCTION_HOSTS`) has the product's domains, and `LOAD_PRODUCTION_HOSTS=a.com,b.com` adds more. **Add the real production domains to `PRODUCTION_HOSTS` as soon as they exist.**
3. Loopback (localhost, 127.x, ::1, 0.0.0.0, and so the dev servers on :3000/:8000) is refused unless `LOAD_ALLOW_LOCAL=1`. The local dev stack is shared with browser tests, so set it only for a stack started just for a load run.
4. Any other host must carry a test label (staging, stage, stg, test, load, qa, preview, dev, sandbox) or be named exactly in `LOAD_ALLOW_HOST`.
5. The same guard checks every other address a script touches: the LiveKit URL the token endpoint returns, `LOAD_REDIS_URL` and `LOAD_MONGO_URI`.
6. Uploads (`uploads.mjs`, `jobs.mjs`) refuse to start without `LOAD_TEST_BUCKET`. They read every presigned part link and stop (aborting the upload) if the link names any other bucket.
7. Test accounts use `@load-test.example.com` addresses (sign-up refuses `.invalid` and `.test`; example.com is reserved by RFC 2606 and has a null MX, so no mail can be delivered; run with `EMAIL_MODE=outbox` anyway). Every account a run creates is deleted at the end with `DELETE /api/auth/account`, which also deletes its shows, sessions, takes, transcripts and clips. Cleanup also runs when a script fails part way.

## Preparing staging

- `EMAIL_MODE=outbox` on the staging API, so sign-up emails are saved as files. Then either:
  - mount or copy the outbox folder where the scripts run and set `LOAD_VERIFY=outbox LOAD_OUTBOX_DIR=<path>`, or
  - set `LOAD_VERIFY=mongo LOAD_MONGO_URI=<staging uri>`, which marks only this run's addresses as verified, or
  - make verified test accounts once and pass them as `LOAD_USERS_FILE=users.json` (`[{"email","password"}]`). These are signed in only and never deleted.
- Sign-up allows **10 accounts an hour per address** (`signupLimiter`). The kit's default user counts stay at or under that. For more users, use `LOAD_USERS_FILE`, or on a test stack with `TRUST_PROXY=1` set `LOAD_SPOOF_IPS=1`: each simulated person then sends its own address as X-Forwarded-For, as real people arrive from their own (a real load balancer overwrites the header). `LOAD_AUTH_CONCURRENCY` sets how many sign-ups and sign-ins run at once.
- `TRUST_PROXY=1` behind the load balancer. Without it every request seems to come from the balancer, and the per-address limits trip for everyone at once.
- A dedicated R2 bucket for staging (`LOAD_TEST_BUCKET`), with the 8-day lifecycle rule for incomplete multipart uploads.
- On a Free plan with `USAGE_ENFORCE` on, storage caps can answer 402. Run uploads with the limit turned off, or with test accounts on a paid plan.
- The transcription service and the clip workers should run as they will in production (same machine sizes), or the job numbers mean nothing.
- Self-signed TLS on staging: `LOAD_INSECURE_TLS=1`.

## The scripts

Shared settings: `TARGET` (required), `LOAD_OUT_DIR`, `LOAD_INSECURE_TLS`, and the account settings above. Exit code 0 means every target passed, 1 means a target failed or the run broke, and 2 means the run was refused before any request went out.

| Script | What it does | Main settings (defaults) |
|---|---|---|
| `api-read.mjs` | Signed-in reads per account: Library, session page (`/api/library/:key`), transcript, clips list, notifications. Each account gets its own show and session first. `LOAD_SEED_FILE` (a real file up to 10 MB) is added to each show so the transcript and clips reads load real rows. | `LOAD_USERS` 10, `LOAD_CONCURRENCY` 50, `LOAD_RPS` 200, `LOAD_RAMP_SEC` 30, `LOAD_DURATION_SEC` 300 |
| `studio-join.mjs` | N rooms x M people. One host account owns every room, and the rest join through the guest link (`/api/sessions/join/:token/enter`) like real guests. For each person it measures the LiveKit token (`/api/livekit/token`), the studio socket join (`join-studio` to `existing-participants`), and the LiveKit signalling join (`/rtc` WebSocket to the first answer). Then the host moves a guest on and off stage, and the script times how long it takes until every socket in the room has `stage-state`. Everyone holds, then leaves. | `LOAD_ROOMS` 10, `LOAD_PEOPLE` 4, `LOAD_RAMP_SEC` 20, `LOAD_HOLD_SEC` 30, `LOAD_STAGE_FLIPS` 5, `LOAD_LIVEKIT_SIGNAL` 1 |
| `uploads.mjs` | Multipart upload throughput through `/api/uploads/multipart`: initiate, part link, PUT 8 MiB parts to storage, record each part, finalize. The script generates the files. By default they are random bytes, which finalize refuses by content, and the API deletes the stored object at once. `LOAD_MEDIA_FILE` sends a real file instead. Reports MB/s per upload and in total. | `LOAD_TEST_BUCKET` (required), `LOAD_USERS` 2, `LOAD_UPLOADS` 10, `LOAD_CONCURRENCY` 5, `LOAD_PART_CONCURRENCY` 4, `LOAD_FILE_MB` 64 |
| `jobs.mjs` | K synthetic takes, each uploaded as segment 0 of a take's camera stream and completed the way the studio does it. The script times take assembly, transcription, and clip detection plus rendering of the first clip, each from the API start until ready. With `LOAD_REDIS_URL` it reads queue wait and processing time from Bull's own job records (read-only). With `LOAD_WORKER_PIDS`, run on the worker host, it samples worker CPU and memory with `ps`. | `LOAD_TEST_BUCKET` and `LOAD_MEDIA_FILE` (required, a short real recording with speech, up to 8 MiB), `LOAD_TAKES` 10, `LOAD_CONCURRENCY` 5, `LOAD_JOB_TIMEOUT_SEC` 900, `LOAD_CLIPS` 1 |
| `screens.mjs` | Today, Library, Setups and Publish opened like the app opens them (their calls in parallel) by N people with think time, at rising levels (`LOAD_LEVELS`). Each account gets a "busy creator" of rows first (`lib/seed.mjs`, straight into the test database by `LOAD_MONGO_URI`). `LOAD_KEEP_USERS=1` keeps the accounts for an after-run (`LOAD_USERS_FILE`, `LOAD_SEED=0`). | `LOAD_USERS` 50, `LOAD_LEVELS` 50,200,500, `LOAD_LEVEL_SEC` 30, `LOAD_THINK_MS` 1000 |
| `studio-room.mjs` | Rooms of four (host, producer by the producer link, two guests) join; then the host switches scenes and the producer puts a poll on and off air in every room, timed until all four sockets saw it. Rooms are added in steps until the scene lag passes `LOAD_LAG_MS` at p95. | `LOAD_ROOM_STEPS` 10,25,50, `LOAD_STEP_SEC` 30, `LOAD_ACTION_MS` 2000, `LOAD_LAG_MS` 250 |
| `coedit.mjs` | N signed-in editors in one edit (team, take and transcript seeded in the test database): everyone moves playheads, cuts their own stretch and saves every few seconds (409s merged with the editor's own `lib/edit/merge.ts` and saved again), one fixes a word now and then, one drops and rejoins; then the stored edit must hold every saved cut. Reports save conflicts and merges, fan-out of presence / `edit:saved` / `edit:words` (p50/p95, one clock), delivery, errors, API and Mongo CPU and memory (`LOAD_PIDS`). Results: `docs/COEDIT_LOAD.md`. | `LOAD_EDITOR_STEPS` 5,10,20,50, `LOAD_STEP_SEC` 30, `LOAD_PRESENCE_MS` 250, `LOAD_SAVE_MS` 3000, `LOAD_WORD_MS` 5000, `LOAD_RECONNECT_MS` 10000 |
| `webinar.mjs` | A registration burst, then viewers on the watch socket with heartbeats and presence pings every 30 s, chat lines timed until observers see them, and the host hiding every n-th line. | `LOAD_REGISTRATIONS` 1000, `LOAD_BURST_SEC` 60, `LOAD_VIEWERS` 500, `LOAD_CHAT_SEC` 60, `LOAD_CHAT_EVERY_MS` 20000 |
| `publish.mjs` | N posts due at the same second on the fake platforms (`SOCIAL_STUB`): lag after the due time, throughput, backlog, tries per post, nothing lost or doubled. `LOAD_FAULT=transient:N` for retries. `LOAD_RESET_LIMITS_REDIS` clears the test Redis's rate-limit counters between batches (`lib/limits.mjs`, guarded like `TARGET`). | `LOAD_POSTS` 1000, `LOAD_ACCOUNTS` 5, `LOAD_LEAD_SEC` 90, plus `LOAD_TEST_BUCKET`, `LOAD_S3_*`, `LOAD_MEDIA_FILE` |
| `stub-speech.mjs` | Not a test: a stand-in for the local transcription service (fixed transcript after `LOAD_STUB_DELAY_MS`), loopback only. | `LOAD_STUB_PORT` 15571, `LOAD_STUB_DELAY_MS` 3000 |
| `public.mjs` | Signed-out surfaces pushed past their limits: review link, overlay feed, podcast feed, webinar watch page and heartbeat, certificate verify. The script checks that 429 appears, that nothing answers 5xx, and that `/health/live` still answers afterwards. Real links (`LOAD_REVIEW_TOKEN`, `LOAD_OVERLAY_TOKEN`, `LOAD_PODCAST_SLUG`, `LOAD_WATCH_TOKEN`, `LOAD_CERT_CODE`) make the reads realistic. Without them it uses random ones, and the limiters still engage because they run before the lookup. It creates no accounts. | `LOAD_CONCURRENCY` 10, `LOAD_OVERSHOOT_PCT` 30, `LOAD_UNLIMITED_COUNT` 300 |

Example:

```sh
TARGET=https://api.staging.example.net LOAD_VERIFY=outbox LOAD_OUTBOX_DIR=/mnt/staging-outbox \
LOAD_SEED_FILE=./fixtures/talk-30s.mp4 LOAD_USERS=10 LOAD_RPS=200 LOAD_DURATION_SEC=600 \
node scripts/load/api-read.mjs
```

Suggested order on a fresh staging stack: `public` (no accounts, quick), then `api-read` at 50, 100 and 200 rps, then `studio-join` at 10, 25 and 50 rooms, then `uploads`, then `jobs`. Run one script at a time, and watch the dashboards below during each run.

### What the kit cannot do (yet)

- **Audio and video in LiveKit.** `livekit-client` needs a browser WebRTC stack, and no Node WebRTC package is installed, so `studio-join` stops at signalling. Measure media load per LiveKit node with the LiveKit CLI's synthetic publishers, against the staging LiveKit with its API key and secret:
  `lk load-test --url wss://lk.staging... --api-key ... --api-secret ... --room load --video-publishers 4 --subscribers 4 --duration 5m`. Run it for 50 rooms in parallel, or one room per process, to test the "50 studios x 4 people per node" assumption.
- **The browser's own upload path while recording** (`lib/upload/streamingSegment.ts`). `jobs.mjs` uploads a finished segment in one go.
- **Clips depend on detection finding something.** A short or silent `LOAD_MEDIA_FILE` gives no clips, and the render step is then reported as `no-clips`.
- **Worker CPU** is only sampled on the host running the script. Elsewhere, read it from container or host metrics.

## What to watch during a run

| Where | Metric | Worry when |
|---|---|---|
| API (each instance) | CPU, memory (RSS), event loop lag (Sentry or `perf_hooks.monitorEventLoopDelay`), open sockets | CPU > 70% sustained, loop lag p99 > 100 ms, RSS climbing without falling back |
| Mongo | opcounters, active connections, `db.currentOp()` long ops, slow query log (`profile 1, slowms 100`), WiredTiger cache dirty/used %, query targeting (scanned/returned) | slow queries on Library, session or clips reads; scanned/returned > 100 (a missing index); cache used > 80% |
| Redis | `INFO`: used_memory, instantaneous_ops_per_sec, connected_clients, blocked_clients, evicted_keys; `LATENCY DOCTOR` | evictions (queues and rate limits must never be evicted: `maxmemory-policy noeviction`), latency > 5 ms |
| Bull queues | waiting/active per queue (Bull Board `/admin/queues`, or `jobs.mjs` backlogPeak), failed count | waiting keeps rising during the run, any failure |
| LiveKit | Prometheus: `livekit_room_total`, `livekit_participant_total`, `livekit_packet_loss`, `livekit_jitter`, node CPU, bytes in/out, `livekit_nack_total` | node CPU > 80%, packet loss > 2%, joins refused |
| Egress / workers | CPU per ffmpeg process, temp disk free, job time per media minute | jobs slower than real time for assembly, temp disk < 20% |
| R2 | request counts (class A/B), 5xx/429 from storage in the API logs | any storage 503 SlowDown |

## Pass/fail targets (starting assumptions)

These are first guesses based on what comparable products feel like. They are not measured yet. Each script encodes them in its `TARGETS` list. Change them in both places once staging gives real numbers.

| Area | Target | Script / label |
|---|---|---|
| API reads | p95 < 300 ms and < 1% errors at 200 rps across the mix | `api-read`: every `read.*`, `read.all` reaches 90% of the asked rate |
| Studio join | whole join (token + socket + LiveKit signalling) p95 < 3 s; token p95 < 300 ms; socket join p95 < 1 s | `studio-join`: `join.total`, `join.token`, `join.socket` |
| Stage change | reaches everyone in the room within 500 ms at p95 | `studio-join`: `stage.fanout` |
| LiveKit capacity | 50 concurrent studios x 4 people (all publishing 720p) per LiveKit node, packet loss < 2%, CPU < 80% | `lk load-test` (above) |
| Uploads | each 8 MiB part stored within 2 s at p95; < 1% failed parts | `uploads`: `upload.part-put` |
| Take assembly | ready within 60 s of complete at p95 (1-minute take) | `jobs`: `job.take-assembly` |
| Transcription | ready within 120 s at p95 (1-minute take); queue wait p95 < 30 s | `jobs`: `job.transcription`, `queue.transcription.wait` |
| Clip render | ready within 90 s at p95 | `jobs`: `job.clip-render` |
| Public surfaces | the limit engages (429), never 5xx, p95 < 300 ms, the API healthy afterwards | `public` |

Found while building: `/api/pod/:slug/feed.xml` and the episode files have **no rate limiter**. Podcast apps poll feeds often, so put a CDN cache in front (or add a generous limiter) before launch. `public.mjs` checks the feed's latency only.

## Cost model

Formula per hour of each kind of use. **Every price is a placeholder `P_*` for the owner to fill in** from the real provider invoices or price pages. **Every usage figure marked (A) is an assumption** taken from the code's defaults or a typical value, and should be replaced by what the load runs and the first real users show.

### Usage assumptions

| Symbol | Meaning | Assumed value | Source |
|---|---|---|---|
| n | people in a studio | 4 (A) | target studio size |
| b_rec | local recording bitrate per person, 1080p VP9 + 192 kbps audio | 5.2 Mbps (A) | `frontend/lib/recording/qualityBudget.ts` (H.264 is about 1.4x) |
| b_pub | what each person sends to LiveKit (simulcast layers) | 2.5 Mbps (A) | 720p top layer plus lower layers |
| b_sub | what each person receives per other person | 1.2 Mbps (A) | adaptive stream at tile size |
| b_bak | server backup copy per person (720p participant egress) | 2.5 Mbps (A) | `services/backupCopy/` |
| b_out | stream to each destination (1080p RTMP) | 6 Mbps (A) | platform recommendations |
| d | stream destinations per live show | 2 (A) | |
| GB(b) | GB per hour at bitrate b Mbps | b x 0.45 | b x 3600 / 8 / 1000 |
| RTF_tx | transcription compute time per audio time | 0.15 on GPU, 1.0 on CPU (A) | measure with `jobs.mjs` |
| cpu_asm | CPU-seconds to assemble one media hour (stitch, no re-encode) | 120 (A) | measure with `jobs.mjs` + `LOAD_WORKER_PIDS` |
| cpu_clip | CPU-seconds to render one 60 s clip in 3 shapes | 180 (A) | measure with `jobs.mjs` |
| k | clips rendered per recorded hour | 3 (A) | detection proposes about 10 per recording, and people keep a few |
| keep | months recordings stay stored on average | 6 (A) | retention policy, `docs/legal/DATA_RETENTION.md` |
| tok_h | LLM tokens per recorded hour (titles, chapters, summaries) | 30k in / 3k out (A) | about 9k spoken words an hour, summarised, `services/llm/` |

### Prices to fill in

| Symbol | Price of | Unit |
|---|---|---|
| P_lk_min | LiveKit participant-minute (Cloud), or 0 if self-hosted | $/participant-minute |
| P_lk_node | LiveKit node (self-hosted VM) | $/hour |
| P_bw | outbound bandwidth from the SFU / egress hosts | $/GB |
| P_egress_min | LiveKit egress minute (Cloud), or the CPU cost below if self-hosted | $/minute |
| P_vcpu | worker vCPU (ffmpeg, egress, Whisper on CPU) | $/vCPU-hour |
| P_gpu | Whisper GPU instance | $/GPU-hour |
| P_r2_store | R2 storage | $/GB-month |
| P_r2_A | R2 class A operations (PUT, multipart part) | $/million |
| P_r2_B | R2 class B operations (GET) | $/million |
| P_r2_egress | R2 egress (R2 currently advertises none; confirm) | $/GB |
| P_llm_in, P_llm_out | LLM tokens (the estimates live in `backend/src/services/llm/pricing.ts`; use the provider's current page) | $/million tokens |
| P_mongo, P_redis | managed Mongo and Redis | $/month (fixed, spread over hours) |

### Cost per hour of use

**Recording (one studio, n people, one hour):**

```
live call    = n x 60 x P_lk_min                                    (LiveKit Cloud)
             or  P_lk_node / S + n(n-1) x GB(b_sub) x P_bw          (self-hosted, S = studios per node, assumption 50)
upload ops   = n x ceil(GB(b_rec) x 1000 / 8.39) / 1e6 x P_r2_A      (8 MiB parts)
storage      = n x GB(b_rec) x keep x P_r2_store
backup copy  = n x 60 x P_egress_min + n x GB(b_bak) x (7/30) x P_r2_store   (kept 7 days)
assembly     = n x cpu_asm / 3600 x P_vcpu
```

With the assumptions above, one 4-person hour is: SFU egress 4 x 3 x 1.2 x 0.45 = 6.5 GB; recordings 4 x 2.34 = 9.4 GB stored; about 1,120 part uploads; backup copies 4 x 1.1 = 4.5 GB for 7 days.

**Streaming (one live show, one hour, d destinations):**

```
composite    = 60 x P_egress_min        (or ~2 vCPU x P_vcpu self-hosted, assumption)
outbound     = d x GB(b_out) x P_bw     (2 destinations: 5.4 GB)
```

**Transcription (one audio hour):**

```
self-hosted  = RTF_tx x (P_gpu or P_vcpu x cores used)
API          = 60 x P_tx_min             (if a hosted speech API is chosen; add P_tx_min)
```

**Clip render (per recorded hour):** `k x cpu_clip / 3600 x P_vcpu`, plus storage of k x 3 shapes (about 30 MB each, (A)) x keep x P_r2_store.

**Viewing, downloads, review links (per viewer-hour):** `GB(bitrate watched) x P_r2_egress`, plus `requests / 1e6 x P_r2_B`. The review player fetches signed links (1 h), so it is mostly one GET per media file.

**AI writing (per recorded hour):** `tok_in / 1e6 x P_llm_in + tok_out / 1e6 x P_llm_out`, capped per plan by `aiWritingUsd` in `backend/src/config/plans.ts`.

**Fixed:** `(P_mongo + P_redis + API instances + LiveKit base nodes) / hours used per month`.

### Filling it in

1. Run `jobs.mjs` with `LOAD_WORKER_PIDS` on the worker host, using a 1-minute and a 10-minute `LOAD_MEDIA_FILE`. Scale the CPU-seconds to an hour to replace `cpu_asm`, `cpu_clip` and `RTF_tx`.
2. Run `lk load-test` at 10, 25 and 50 rooms of 4 people to find `S` (studios per node before CPU > 80% or loss > 2%) and the real `b_sub`.
3. Read real recording sizes from staging takes: `Track.size` divided by duration gives `b_rec`.
4. Put the prices in a sheet with these formulas, and compare the cost per creator-month (hours recorded x the per-hour total) with the plan prices ($29 to $99).
