# Load test, first run (2026-12-10)

Tracker item `prod-load-test`. The kit (`scripts/load/`, `docs/LOAD_AND_COST.md`) had been built but never run. This is its first run, on one single-node stack, with the cheap fixes it found made and measured again.

**Read the numbers as a floor, not a forecast.** The machine was a shared 10-core laptop running other agents' stacks at the same time (load average 7 to 66 during the runs; runs were paused when it went over 40). Mongo was the shared local `mongod` (own database), MinIO ran in a 2-CPU Docker VM. Production hardware with nothing else on it will do better; the shape of each curve (where it bends, what saturates first) is the useful part.

## 1. Setup

| Part | What ran |
|---|---|
| API | `node dist/server.js`, `PROCESS_ROLE=api`, one process (one core), `NODE_ENV=test` (no request log, no debug log), `TRUST_PROXY=1` |
| Worker | `node dist/worker.js`, `PROCESS_ROLE=worker`, `TIMED_LOOPS=true` |
| Mongo | the machine's mongod 6.0, database `cue-load-<id>`, dropped afterwards |
| Redis | a throwaway `redis-server` on its own port, `noeviction`, no persistence |
| Storage | MinIO (`pgsty/minio`) in Docker on its own port and bucket |
| LiveKit | `livekit-server` with its own config and ports (signalling only; no media is sent) |
| Speech | `scripts/load/stub-speech.mjs`: answers `/transcribe` after 3 s with a fixed transcript (`TRANSCRIBE_PROVIDER=local`) |
| Platforms | `SOCIAL_STUB=true` (the in-process fake of all six platforms), `YOUTUBE_DAILY_QUOTA` raised for the burst (see 4.5) |

Every simulated person sends its own address as `X-Forwarded-For` (`LOAD_SPOOF_IPS=1`, only meaningful with `TRUST_PROXY=1` on a test stack; a real load balancer overwrites it). That way the per-address limits count each person on their own, as in production, instead of tripping for the whole run at once. Accounts use `@load-test.example.com` addresses (see 6). Every account was deleted through `DELETE /api/auth/account`, then the database was dropped.

Scripts (all in `scripts/load/`, Node 22+, no new dependencies):

| Scenario | Script | New in this run |
|---|---|---|
| 1. API reads (Today, Library, Setups, Publish) | `screens.mjs` + `lib/seed.mjs` | yes |
| 2. Studio rooms: join, switch scenes, fire graphics | `studio-room.mjs` + `lib/studio.mjs` | yes |
| 3. Webinar: registration burst, chat with moderation, heartbeats | `webinar.mjs` | yes |
| 4. Upload pipeline | `uploads.mjs`, `jobs.mjs` (existing), `stub-speech.mjs` | stub new |
| 5. Publishing burst | `publish.mjs` + `lib/limits.mjs` | yes |

How to run each, with the exact settings used: the header comment of each script, and 7 below.

## 2. Bottlenecks, ranked

| # | Bottleneck | Measured | Status |
|---|---|---|---|
| 1 | **Every signed-in request scanned the whole `workspaces` collection.** `Workspace.findOne({ personalOf })` cannot use the partial unique index (`personalOf` with `$type: 'objectId'`), so the personal-workspace lookup on every request was a COLLSCAN: cost grows with the number of users, forever. | Mongo profiler: COLLSCAN on every request, docsExamined = number of workspaces (188 in the test DB; it would be every user in production). | **Fixed**: `personalOfFilter()` repeats the partial filter; IXSCAN, 1 document read. Guarded by `load-query-plans-db.check.ts`. |
| 2 | **One API process tops out near 550 to 650 calls a second** of the screen mix; past that, new connections time out. | c200 (200 people, 1 s think time): 537 calls/s, CPU 98%. c500: 573 to 641 calls/s, 3.5 to 5.7% connect timeouts (7.8 s). | Capacity limit, not a bug: scale out (8). |
| 3 | **Sign-in and sign-up hash passwords on the event loop** (`bcryptjs` cost 12, pure JavaScript). Each one takes about 250 to 300 ms of the API's only thread. | 185 sign-ins at 4 at a time: p50 1.19 s, p95 2.0 s, about 3.4 sign-ins a second per process. Every other request waits behind them. | **Fixed (round 2, 10)**: hashing runs in worker threads (`services/passwordHash.ts`, same bcryptjs, cost and hashes). Other requests during a burst: p95 2.2 s -> 44 ms. |
| 4 | **Transcription runs one take at a time per worker.** | 20 takes finished together: transcription queue wait p95 56.5 s for 3 s of work each (backlog 17). | **Fixed for hosted providers**: concurrency 4 when `TRANSCRIBE_PROVIDER` is hosted (the job waits on HTTP); local Whisper stays at 1 (one model, one machine). Not re-measured: the stub stands in for local Whisper. |
| 5 | **Moderation waited 5 s per Hide** (and every watch-page chat line kept a 5 s request open). The worker joins the Socket.IO Redis adapter to emit, so `serverSideEmit` waited for its answer, which never came, until the adapter's 5 s timeout. | Hide reaching viewers: p50 5,014 ms before, 42 ms after (500 viewers). | **Fixed**: the worker answers the stream-chat forwards at once (`answerForwardsAsBystander`). |
| 6 | **Unbounded `GET /api/projects`** (Today and Library): every take of every show and all their tracks, and two `filter` loops over all of them (shows x takes, takes x tracks in the Library). | c50 p95 52 ms -> 18 ms; c200 p95 358 ms -> 280 ms. | **Fixed**: newest 300 takes (as the Library), counts from an aggregate, grouping by map. Library: tracks grouped once. |
| 7 | **Today's "moments to review"** read and sorted every clip of the person in memory (`{userId}` index + SORT), as full Mongoose documents. | c200 p95 246 ms -> 126 ms. | **Fixed**: index `{userId, status, score, createdAt}` (no SORT stage) and `.lean()`. |
| 8 | **Studio signalling saturates at about 150 to 200 busy rooms per API process.** Each scene change re-reads the session, setup, brand and show state, emits to each socket, and makes an HTTP call to LiveKit (`mirrorStageToRoom`). | Scene change reaching all four people, p95: 10 rooms 13 ms, 50 rooms 8 ms, 100 rooms 19 ms, 150 rooms 70 ms, **200 rooms 2,090 ms**. (Every room switched scene every 4 s and toggled a graphic every 4 s: far busier than a real show.) | **Cheaper (round 2, 10)**: one broadcast per session at a time with changes folded in, parallel reads, lean setup, one LiveKit client, mirror only on change. Scale-out notes in 10. |
| 9 | **Publishing runs two posts at a time per worker.** | 1,000 posts due at once against the fake YouTube: all out 64 s after their time (52 s p50, most of it the 30 s status poll), backlog peak 994. Against the stub one turn takes milliseconds; a real upload takes seconds to minutes, so 1,000 real posts would take hours on one worker. | **Fixed (round 2, 10)**: `SOCIAL_PUBLISH_CONCURRENCY` (default 8), platform caps kept per upload (`publishSlots.ts`), TikTok daily cap counted. |
| 10 | **YouTube's daily quota allows about 6 uploads a day for all of Cue** (10,000 units, 1,600 per upload) until Google raises it. | Smoke run: 6 posts published, the other 14 waited for midnight Pacific with "YouTube's daily limit for Cue is used up". | Known owner action (OWNER_ACTIONS 1.3, raise `YOUTUBE_DAILY_QUOTA`). A launch blocker for YouTube publishing at any scale. |
| 11 | **Timed loops scanned whole collections**: invite reminders (sessions), backup-copy retention (recordings), export recovery (exports). | Profiler: COLLSCAN each pass (0.6 to 2.9 s on this machine). | **Fixed**: indexes `{status, date}` on sessions, sparse `backupCopy.pieces.deleteAfter` on recordings, `{status, createdAt}` on exports. |
| 12 | Upload part PUTs to MinIO: p50 16.8 s per 8 MiB part with 80 parts in flight (about 30 MB/s in total). | MinIO in a 2-CPU VM on a loaded laptop. | Environment, not the app (R2 is a different system). Re-measure against R2 on staging. |
| 13 | Rate-limit counters fail open for the first requests after a start (`Stream isn't writeable`: the limiter's Redis client is made lazily with the offline queue off). | 9 to 10 requests per boot passed unlimited. | **Fixed (round 2, 10)**: counted in memory until Redis answers; the server waits for it before listening. |

What held: no 5xx anywhere; nothing lost or posted twice (5); heartbeats, chat and registration fine at 500 viewers and 1,000 sign-ups a minute (3); take assembly and clip render well inside their targets (4).

## 3. Before and after the fixes

### Screens (scenario 1), one API process

185 accounts, each a "busy creator" (3 shows, 20 sessions, 40 takes, 160 tracks, 200 suggested clips, 40 published posts; 36,000 clips and 28,800 tracks in total), shared by N simulated people who open a random screen, wait 0.5 to 1.5 s, open the next. A screen is ready when its slowest call answers (the app fetches them in parallel).

| Screen (p50 / p95 / p99 ms) | c50 before | c50 after | c200 before | c200 after | c500 before | c500 after |
|---|---|---|---|---|---|---|
| Today (4 calls) | 18 / 50 / 89 | 8 / 19 / 27 | 157 / 392 / 827 | 69 / 290 / 489 | 937 / 7,781 / 11,979 (9.4% err) | 875 / 7,780 / 10,111 (6.2% err) |
| Library (2 calls) | 14 / 60 / 83 | 7 / 21 / 31 | 190 / 432 / 799 | 71 / 311 / 438 | 1,156 / 7,777 / 9,740 (5.7%) | 905 / 7,776 / 9,394 (3.4%) |
| Setups (3 calls) | 5 / 29 / 50 | 3 / 10 / 19 | 96 / 238 / 767 | 34 / 162 / 311 | 490 / 7,778 / 11,985 (6.8%) | 387 / 7,471 / 8,796 (3.6%) |
| Publish (5 calls) | 9 / 39 / 73 | 7 / 18 / 28 | 118 / 306 / 907 | 45 / 216 / 549 | 678 / 7,781 / 12,098 (11.9%) | 561 / 7,782 / 10,348 (7.1%) |
| All calls | 9 / 40 / 66 | 6 / 14 / 23 | 96 / 285 / 613 | 34 / 204 / 395 | 463 / 7,777 / 8,970 (5.7%) | 349 / 7,774 / 8,736 (3.5%) |
| Calls a second | 154 | 155 | 537 | 575 | 573 | 641 |
| API CPU (avg %) | 36 | 27 | 98 | 83 | 111 | 99 |

Errors at c500 are connection timeouts on the client (`ETIMEDOUT`, about 7.8 s): the single process is saturated and cannot accept connections fast enough. There were no 5xx. c200 opened about 165 screens a second; with real users (10 to 30 s between screens rather than 1 s) that is roughly 1,500 to 5,000 people active at once per process.

### Webinar (scenario 3)

| Step (p50 / p95 ms) | Before | After |
|---|---|---|
| 1,000 registrations in 60 s | 11 / 41 (0 errors) | 69 / 1,461 (0 errors; machine at load 30+ in this run) |
| 500 viewers connect (watch socket + hello) | 122 / 251 | |
| Heartbeat (500 viewers, every 30 s) | 7 / 159 | 19 / 232 |
| Presence ping | 8 / 123 | 18 / 150 |
| Chat line ack (25 lines/s) | 13 / 159 | 29 / 234 |
| Chat line reaching 20 observing viewers | 13 / 160 | 30 / 242 |
| **Host hides a line, reaching the viewers** | **5,014 / 5,136** | **42 / 804** |

A storm run (500 viewers each chatting every 4 s, 125 lines/s, 62,500 socket sends/s) passed 10 s for some deliveries; the run then stopped on a kit bug (fixed since). Treat about 50 lines a second per process as the comfortable ceiling for one big audience. The per-person chat limit (8 lines per 10 s) bounds each viewer, not the room.

### Publishing (scenario 5)

| Run | Result |
|---|---|
| 1,000 posts, 5 accounts, all due at the same second, API + worker split | 1,000 published, 0 lost, 0 failed, every post tried once (no double upload), no two posts with the same platform id. Last one out 64 s after its time; backlog peak 994 waiting, 2 active. |
| 200 posts with 20 transient platform failures (`LOAD_FAULT=transient:20`, `PROCESS_ROLE=all` so the fault reaches the publishing process, `SOCIAL_RETRY_SCALE=0.05`) | 200 published: 180 on the first try, 20 on the second (exactly the 20 failures), 0 lost, 0 doubled. |
| POST /api/social/posts | p50 225 ms, p95 1,027 ms while 16 at a time; 21 answers of 429 (heavyWorkLimiter, 60 an hour per person) before the counters were cleared. |

### Upload pipeline (scenario 4)

| Step (p50 / p95) | Measured |
|---|---|
| 40 uploads of 64 MB, 20 at a time, 4 parts each in flight | part PUT 16.8 s / 37.3 s (MinIO bound), part link 180 ms / 1.0 s, initiate 369 ms / 1.2 s |
| 20 takes completed at once: take assembly | 4.0 s / 6.0 s (backlog 8, one at a time) |
| transcription (3 s stub each) | job 35 s / 61 s; queue wait 29.6 s / 56.5 s (backlog 17, one at a time) |
| clip detection, clip render | wait 1 ms / 169 ms; render 2.0 s / 2.1 s |
| Worker CPU (ps) | average 6%, max 25%, RSS 125 MB |

## 4. Fixes made (this branch)

1. `models/Workspace.ts personalOfFilter`, used by `services/workspaceAccess.ts` (personal workspace, doc home), `services/activity.ts`, `services/workspaceCleanup.ts`.
2. Indexes: `Clip {userId, status, score, createdAt}`, `Session {status, date}`, `Recording {'backupCopy.pieces.deleteAfter'}` (sparse), `Export {status, createdAt}`. New check `services/__checks__/load-query-plans-db.check.ts` ('db') explains each hot query and fails on a COLLSCAN (or a SORT for the clips list).
3. `controllers/projectController.ts listProjects`: newest 300 takes, `recordingCount` from an aggregate, takes and tracks grouped by map. `controllers/libraryController.ts listLibrary`: tracks grouped by take once. `controllers/clipController.ts listClips`: `.lean()` (Clip has no toJSON transform; same JSON).
4. `socket/handlers/streamChatHandlers.ts answerForwardsAsBystander`, called by `worker.ts`.
5. `queues/transcriptionQueue.ts`: concurrency 4 for hosted providers, 1 for local Whisper.

Behaviour change to know: Today's take list (`GET /api/projects`) now carries at most the newest 300 takes across the workspace's shows (counts stay exact). A show whose takes are all older than the newest 300 shows its count with no takes listed on Today; the Library lists everything.

## 5. Limits people will hit

Measured or read from `middleware/rateLimit.ts` (per hour unless noted):

| Who | Limit | When they hit it |
|---|---|---|
| A creator scheduling posts | 300 calls/h per person (`postScheduleLimiter`, round 2; one call = one clip to any number of accounts). Retries and the Publisher run keep `heavyWorkLimiter` (60/h). | Was hit at the 61st post; see 10.4. |
| Webinar sign-ups from one office/NAT | 20/h per address per webinar (`registerLimiter`), 5/h per mailbox | A company registering a team from one network. |
| Guests by link | 30/h per link (`sessionEntryLimiter`), 300/h per address | A big panel re-joining after a network drop. |
| Watch page | per address+link: heartbeat 90, presence 60, page and replay 300 per 15 min; per address: 300 refused links and a 120,000-call flood ceiling per 15 min (round 2) | Was: about 50 viewers behind one NAT (`beatIpLimiter` 3,000 per 15 min, 4 calls a minute per viewer); now about 2,000. See 10.4. |
| Sign-in | 10/15 min per mailbox, 50/15 min per address | Fine for people; the CPU cost (3 above) bites first. |
| YouTube uploads | about 6 a day for the whole app until the quota is raised | First day of real publishing. |

The load scripts never loosen a limit in the API. They send each person's own address (`LOAD_SPOOF_IPS=1`, test stacks with `TRUST_PROXY=1` only), and `publish.mjs` can clear the counters in the test stack's own Redis between batches (`LOAD_RESET_LIMITS_REDIS`, guarded like `TARGET`; it reports every 429 first).

## 6. Kit fixes found by running it

- Sign-up refuses `.invalid` (and `.test`) addresses, so no account could ever be made: load accounts now use `@load-test.example.com` (RFC 2606; example.com has a null MX, RFC 7505, so even a sending API reaches nobody).
- `DELETE /api/auth/account` asks for the password (re-authentication); the kit sends it, so cleanup now works.
- `jobs.mjs` take uploads were refused (403): the session must belong to the show, which the app does with `PUT /api/sessions/:id {projectId}`; `makeSession` does the same.
- Network errors were reported as `TypeError`; the report now names the cause (`ETIMEDOUT`, `ECONNRESET`).

## 7. Commands used

```sh
# Stack (own ports): redis-server --port <p>; livekit-server --config <own yaml>; docker run pgsty/minio on <p>;
# node scripts/load/stub-speech.mjs; API: PROCESS_ROLE=api node dist/server.js; worker: node dist/worker.js
COMMON="TARGET=http://127.0.0.1:<api> LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo LOAD_MONGO_URI=mongodb://127.0.0.1:27017/<own db>"
$COMMON LOAD_USERS=185 LOAD_LEVELS=50,200,500 LOAD_LEVEL_SEC=30 LOAD_KEEP_USERS=1 node scripts/load/screens.mjs
$COMMON LOAD_ROOM_STEPS=10,25,50,100,150,200 LOAD_STEP_SEC=20 node scripts/load/studio-room.mjs
$COMMON LOAD_REGISTRATIONS=1000 LOAD_BURST_SEC=60 LOAD_VIEWERS=500 LOAD_CHAT_SEC=60 node scripts/load/webinar.mjs
$COMMON LOAD_TEST_BUCKET=<bucket> LOAD_USERS=4 LOAD_UPLOADS=40 LOAD_CONCURRENCY=20 LOAD_FILE_MB=64 node scripts/load/uploads.mjs
$COMMON LOAD_TEST_BUCKET=<bucket> LOAD_MEDIA_FILE=e2e/fixtures/short-clip.mp4 LOAD_REDIS_URL=redis://127.0.0.1:<redis> LOAD_TAKES=20 LOAD_CONCURRENCY=20 node scripts/load/jobs.mjs
$COMMON LOAD_REDIS_URL=redis://127.0.0.1:<redis> LOAD_RESET_LIMITS_REDIS=redis://127.0.0.1:<redis> LOAD_TEST_BUCKET=<bucket> \
  LOAD_S3_ENDPOINT=http://127.0.0.1:<minio> LOAD_S3_KEY=... LOAD_S3_SECRET=... LOAD_MEDIA_FILE=e2e/fixtures/short-clip.mp4 \
  LOAD_POSTS=1000 LOAD_ACCOUNTS=5 node scripts/load/publish.mjs
```

## 8. Recommended starting production size

**Cost figures are rough list-price ranges: owner to confirm with host.**

| Part | Start with | Why (from the numbers above) | Rough monthly cost (owner to confirm with host) |
|---|---|---|---|
| API | **2 instances, 1 vCPU / 1 GB each** (`PROCESS_ROLE=api`), sticky sessions | One process held about 575 calls/s at p95 about 200 ms after the fixes; two give headroom for sign-in bursts (3) and a rolling deploy. Add an instance per about 150 busy studios or when CPU stays over 70%. | $15 to $60 for both |
| Worker | **1 instance, 2 vCPU / 4 GB** (`PROCESS_ROLE=worker`, `TIMED_LOOPS=true`); a second with `TIMED_LOOPS=false` once `queues.*.oldestWaitingSec` alerts | Take assembly and transcription run one at a time per worker (4 for hosted speech now); publishing two at a time. CPU was low (6% average) because the media work is ffmpeg bursts. | $30 to $80 |
| MongoDB | **Atlas M10** (2 GB RAM, backups on), same region | The working set at launch is small; the hot paths are now index reads. M10 is the smallest tier with dedicated resources and continuous backup. Move to M20 when the WiredTiger cache passes 80%. | about $60 |
| Redis | **Managed, 250 MB to 1 GB, `noeviction`** | Queues, rate-limit counters, studio state, socket adapter. The load runs used a few MB. | $10 to $30 |
| LiveKit | **LiveKit Cloud** to start | Signalling joined 800 participants without error; media per node was not measured (no WebRTC in Node). Run `lk load-test` against the chosen plan before a big event. | usage-based (participant-minutes) |
| Speech | Hosted (Deepgram or AssemblyAI) | Avoids the one-at-a-time GPU queue; concurrency 4 per worker. | usage-based |

## 9. Not covered, next

- Media through LiveKit (`lk load-test`), real R2 throughput, real platform APIs (all stubbed), real Whisper times, the browser's own upload path while recording.
- Re-run on staging with production-sized machines and nothing else on them, then replace the assumptions in `docs/LOAD_AND_COST.md`.
- Re-measure the studio after the open ideas in 2.8, and transcription with a hosted provider.

## 10. Second round: the open bottlenecks (2026-12-10, later the same day)

Same kind of isolated stack (own Mongo database, throwaway Redis, own LiveKit and MinIO, `NODE_ENV=test`, `TRUST_PROXY=1`, `SOCIAL_STUB=true`), one API process, the old build and the new build run in turns against it. **The machine was busier than in round 1** (load average 18 to 48, other agents' stacks and builds; runs paused above 40), so latencies drift between runs by several times. Each comparison below is a before/after pair run back to back; where the noise was too large, a single-process bench without network load is given instead.

### 10.1 Sign-in no longer blocks the API

`bcryptjs` cost 12 now runs in a pool of worker threads (`services/passwordHash.ts`: up to 4, one core left for the event loop; same library, cost and `$2b$` hashes, so every stored hash still signs in; no new dependency). Native `bcrypt` was not used: it is not installed, the workspace shares one `node_modules`, and it needs a native build on every platform. The two-step sign-in work (TOTP) only meets this at `comparePassword`, whose signature is unchanged.

`scripts/load/signin.mjs` (new): N people open `GET /api/auth/me` in a loop for 20 s (quiet), then the same plus 8 sign-ins in flight at once (burst).

| Run (20 people + 8 sign-ins at once) | Other requests p50 / p95 | Other requests a second | Sign-ins a second |
|---|---|---|---|
| Before (bcryptjs on the event loop) | 1,480 / 2,233 ms | 13.7 (quiet: 1,649) | 1.2 |
| After (worker threads) | 13 / 44 ms | 1,131 (quiet: 1,584) | 3.9 |
| Before, second pair (machine at load 21) | 654 / 2,133 ms | 22.5 | 2.6 |
| After, second pair (load 32) | 59 / 269 ms | 202 | 2.3 |
| Before, 1 other person | 696 / 1,534 ms | 1.4 | 3.2 |
| After, 1 other person | 1.7 / 9 ms | 258 | 6.1 |

Read: a burst of sign-ins no longer stalls everybody else (p95 of other requests 2.2 s -> 44 ms, throughput kept at 70% instead of falling to 1%). The sign-in rate itself is CPU: about 250 ms of one core per sign-in, so a process does about 4 a second per free core (6.1 measured on this shared machine). Bursts beyond that queue in the pool without blocking the API; the per-mailbox and per-address sign-in limits are unchanged. Check: `services/__checks__/password-hash.check.ts` (old hashes, `$2a$`, wrong password, the event loop never blocked over 100 ms during 8 compares).

### 10.2 Settings split

`config/env.ts` (597 lines) now only spreads ten area modules in `config/envGroups/` (core, tokens, web, storage, media, email, social, signIn, ai, admin; `mode.ts` loads `.env` first and gives `NODE_ENV`/`IS_PROD`). Callers still `import { env } from '../config/env'`. The value lines moved unchanged, so the required-variable checks and the `!IS_PROD &&` / `IS_PROD ? 1 :` guards on the test switches (SOCIAL_STUB, BILLING_STUB, URL_IMPORT_ALLOW_PRIVATE, WEBHOOK_*, SOCIAL_RETRY_SCALE) are as before. `scripts/deploy/env-doc.mjs` reads the spreads in order: its table was byte-for-byte the same before the one new setting (`SOCIAL_PUBLISH_CONCURRENCY`) was added.

### 10.3 Publishing concurrency

`SOCIAL_PUBLISH_CONCURRENCY` (default 8) is the number of turns one worker runs at once. The platforms' own limits are kept per upload, across every worker, by `services/social/publishSlots.ts` (Redis leases renewed while the upload runs):
- one upload per connected account at a time, so the count-then-post caps (YouTube's project quota, Instagram's 50 and Facebook's 30 a day, TikTok's daily cap, TikTok's per-token rate) never race when the queue runs more at once;
- at most `PlatformAdapter.maxParallelUploads` per platform (default 16; YouTube 8, because its one project quota is checked before an upload and charged when it starts);
- TikTok direct posts: 15 per account per 24 h counted from Cue's own posts (`tiktokQuota.ts`, OWNER-CONFIRM the number); the post waits for room instead of hitting `spam_risk_too_many_posts`. Inbox drafts are not counted.

A turn that finds no slot comes back in 3 to 6 s; status checks are never held. Redis down: uploads go ahead as before.

| 400 posts due at the same second, 20 accounts, API + worker | Before (2 at a time) | After (8 at a time) |
|---|---|---|
| Published / lost / tried twice | 400 / 0 / 0 | 400 / 0 / 0 |
| Out after their time, p50 / p95 | 29.4 / 35.0 s | 17.0 / 21.4 s |
| Throughput, first to last published | 26.5 posts/s | 48.1 posts/s |
| Active at once (peak) | 2 | 8 |

Against the stub a turn takes milliseconds and most of the lag is the 15 s + 30 s status checks, so the real gain is larger: with real uploads of a minute each, one worker now moves 8 a minute instead of 2. Check: `services/__checks__/scale-fixes-db.check.ts`.

### 10.4 Rate limits

**From the first request.** Before: a fresh API passed **20 of 20** wrong-password sign-ins on one mailbox (limit 10). After: 10 x 401, 10 x 429 on the first burst. `middleware/rateLimitStore.ts` counts in a per-process window while its Redis is not connected (start-up and outages, instead of letting everything through; those hits still count once Redis answers), and `server.ts` waits up to 5 s for that Redis before it listens. No limiter was renamed or moved; the new ones (`middleware/scaleLimits.ts`) have named stores.

**Scheduling posts.** 60 an hour (shared with retries, transcripts, the Publisher run) was hit by a creator scheduling a week of clips in one sitting. `POST /api/social/posts` now has its own limit: 300 calls an hour per person. One call is already one clip to any number of accounts (`targets`), so bulk scheduling across platforms counts once. Why 300: a creator with 3 shows a week, 5 clips each, posting one by one is 15 to 45 calls; 300 leaves room for an agency scheduling for several shows while still stopping a script. Each call is a few database writes and a delayed job; the expensive part (uploads) is governed by 10.3 and the platforms' caps. Retries and the Publisher run keep the 60-an-hour heavy limit.

**Webinar viewers behind one address.** The per-address ceiling for heartbeats and presence pings (3,000 per 15 min, 4 calls a minute per viewer) blocked an office or campus past about 50 viewers. Now the counting limits are per address **and link** (heartbeat 90, presence 60, page/replay 300 per 15 min, so a viewer has about 3 times what the page sends), the per-address ceiling is a flood guard sized for about 2,000 viewers (120,000 per 15 min), and guessing links is stopped by counting only refused links per address (`watchMissLimiter`: 300 answers of 400/404/410 per 15 min). Watch links are HMAC tokens, so guessing was never practical; the miss limit keeps it that way at any audience size.

| 100 viewers behind one address, heartbeat and presence every second (compresses 15 minutes of a big audience into 30 s) | Before | After |
|---|---|---|
| Heartbeats refused (429) | 1,007 of 2,534 (40%) | 0 of 2,606 |
| Presence pings refused (429) | 1,061 of 2,534 (42%) | 0 of 2,606 |

`scripts/load/webinar.mjs` gained `LOAD_OFFICE_IPS` (viewers share that many addresses after signing up).

### 10.5 Studio signalling

Where the time goes per stage change (profile and reading of `services/stageState.ts`): about 12 Mongo and Redis reads in a row (session, setup with every scene, brand, stream run, poll, chat and board on air, talks, talkback, consent, next scene), a full stage copy to the control room (7.6 KB for a 6-scene setup of 8 layers) and a projection per guest socket, a new LiveKit client and a signed token per call to mirror the room metadata, then the overlay and presenter sends one after the other. When a host and a producer act at once, each change repeated all of it.

Cheap wins made:
- one broadcast per session at a time; changes made while one runs share one follow-up broadcast that starts after it and reads the newest state (nothing is lost, bursts cost one extra broadcast instead of one each);
- the independent reads run in parallel; the setup is read as plain objects (also in `scene:set`);
- one `RoomServiceClient` for the process, and the room metadata is written only when the on-air view changed (a talkback, hand or consent change no longer calls LiveKit);
- the four sends of a broadcast go out together; `studioStore` shares one wait for Redis among concurrent callers.

Single-process bench (`readStageState` + sends against the test Mongo, Redis and LiveKit, 300 scene switches, no other load; two runs each, old and new build in turns):

| Per scene switch | Before | After |
|---|---|---|
| CPU | 4.4 to 5.9 ms | 4.7 to 5.2 ms |
| Wall time | 9.2 to 14.8 ms | 7.3 to 10.3 ms |
| 10 changes to one session at once: CPU | 19.7 to 23.6 ms | 3.0 to 4.9 ms |
| 10 changes to one session at once: wall | 18.6 to 34.4 ms | 4.8 to 14.2 ms |

So a lone scene switch costs about the same CPU (its reads still dominate), it answers sooner, and concurrent changes to one show cost about a fifth. The `studio-room` script at 150 rooms gave p95 between 65 ms and 6.3 s for the **old** build and 0.1 to 1.9 s for the new one across eight runs on this machine (a last pair at load 30: old 115 ms at 150 rooms and 62 ms at 200; new 96 ms and 491 ms): the shared machine's load, not the build, decided those numbers, so no capacity change is claimed from them. Re-run `studio-room.mjs` on a quiet staging box (round 1's 150-to-200-room bend is the number to beat).

**Scaling out** (what holds today):
- The Socket.IO Redis adapter is in place (`services/socketService.ts`), so rooms span API instances; put the instances behind a load balancer with sticky sessions (Socket.IO's polling handshake needs them) and add one per about 150 busy studios.
- Every `io.in(room).fetchSockets()` (about a dozen call sites, two per stage broadcast) asks Redis how many servers there are and, with more than one, waits for each to answer. The worker joins the same adapter to emit (`initializeEmitter`), so even one API instance waits on the worker for every stage broadcast. Next step: have the worker publish through `@socket.io/redis-emitter` (emit only, never counted as a server; not installed yet), and replace the per-guest projection loop with per-person rooms so a broadcast needs no `fetchSockets`.
- Payload: the control room gets every scene of the setup on each change; sending only the changed scene (or a version number the client fetches against) is the next saving for large setups.

### 10.6 Commands

```sh
# One API (old build in backend/.perf-before, new in backend/dist), stack env as in 1, ports of your own:
TARGET=http://127.0.0.1:<api> LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo LOAD_MONGO_URI=mongodb://127.0.0.1:27017/<db> \
  LOAD_RESET_LIMITS_REDIS=redis://127.0.0.1:<redis> LOAD_USERS=60 LOAD_AUTH_CONCURRENCY=4 LOAD_BYSTANDERS=20 \
  LOAD_SIGNIN_CONCURRENCY=8 LOAD_PHASE_SEC=20 node scripts/load/signin.mjs
... LOAD_ROOM_STEPS=150 LOAD_STEP_SEC=20 node scripts/load/studio-room.mjs
... LOAD_REGISTRATIONS=100 LOAD_BURST_SEC=10 LOAD_VIEWERS=100 LOAD_OFFICE_IPS=1 LOAD_BEAT_MS=1000 LOAD_CHAT_SEC=30 node scripts/load/webinar.mjs
... (API + worker, YOUTUBE_DAILY_QUOTA raised) LOAD_POSTS=400 LOAD_ACCOUNTS=20 LOAD_LEAD_SEC=60 node scripts/load/publish.mjs
```
