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
| 3 | **Sign-in and sign-up hash passwords on the event loop** (`bcryptjs` cost 12, pure JavaScript). Each one takes about 250 to 300 ms of the API's only thread. | 185 sign-ins at 4 at a time: p50 1.19 s, p95 2.0 s, about 3.4 sign-ins a second per process. Every other request waits behind them. | **Open.** Move to native `bcrypt` (libuv threadpool) or `argon2` with rehash on sign-in; or a separate auth process. Not a cheap change (new native dependency, migration). |
| 4 | **Transcription runs one take at a time per worker.** | 20 takes finished together: transcription queue wait p95 56.5 s for 3 s of work each (backlog 17). | **Fixed for hosted providers**: concurrency 4 when `TRANSCRIBE_PROVIDER` is hosted (the job waits on HTTP); local Whisper stays at 1 (one model, one machine). Not re-measured: the stub stands in for local Whisper. |
| 5 | **Moderation waited 5 s per Hide** (and every watch-page chat line kept a 5 s request open). The worker joins the Socket.IO Redis adapter to emit, so `serverSideEmit` waited for its answer, which never came, until the adapter's 5 s timeout. | Hide reaching viewers: p50 5,014 ms before, 42 ms after (500 viewers). | **Fixed**: the worker answers the stream-chat forwards at once (`answerForwardsAsBystander`). |
| 6 | **Unbounded `GET /api/projects`** (Today and Library): every take of every show and all their tracks, and two `filter` loops over all of them (shows x takes, takes x tracks in the Library). | c50 p95 52 ms -> 18 ms; c200 p95 358 ms -> 280 ms. | **Fixed**: newest 300 takes (as the Library), counts from an aggregate, grouping by map. Library: tracks grouped once. |
| 7 | **Today's "moments to review"** read and sorted every clip of the person in memory (`{userId}` index + SORT), as full Mongoose documents. | c200 p95 246 ms -> 126 ms. | **Fixed**: index `{userId, status, score, createdAt}` (no SORT stage) and `.lean()`. |
| 8 | **Studio signalling saturates at about 150 to 200 busy rooms per API process.** Each scene change re-reads the session, setup, brand and show state, emits to each socket, and makes an HTTP call to LiveKit (`mirrorStageToRoom`). | Scene change reaching all four people, p95: 10 rooms 13 ms, 50 rooms 8 ms, 100 rooms 19 ms, 150 rooms 70 ms, **200 rooms 2,090 ms**. (Every room switched scene every 4 s and toggled a graphic every 4 s: far busier than a real show.) | **Open.** Ideas with the numbers: cache `readStageState` parts per session for a second, reuse one `RoomServiceClient`, skip the LiveKit mirror when nothing on air changed. |
| 9 | **Publishing runs two posts at a time per worker.** | 1,000 posts due at once against the fake YouTube: all out 64 s after their time (52 s p50, most of it the 30 s status poll), backlog peak 994. Against the stub one turn takes milliseconds; a real upload takes seconds to minutes, so 1,000 real posts would take hours on one worker. | **Open** (`config/env.ts` is at its 599-line limit, so no new setting was added). Raise `socialPublishQueue` concurrency or add workers before a large creator base schedules into the same minute. |
| 10 | **YouTube's daily quota allows about 6 uploads a day for all of Cue** (10,000 units, 1,600 per upload) until Google raises it. | Smoke run: 6 posts published, the other 14 waited for midnight Pacific with "YouTube's daily limit for Cue is used up". | Known owner action (OWNER_ACTIONS 1.3, raise `YOUTUBE_DAILY_QUOTA`). A launch blocker for YouTube publishing at any scale. |
| 11 | **Timed loops scanned whole collections**: invite reminders (sessions), backup-copy retention (recordings), export recovery (exports). | Profiler: COLLSCAN each pass (0.6 to 2.9 s on this machine). | **Fixed**: indexes `{status, date}` on sessions, sparse `backupCopy.pieces.deleteAfter` on recordings, `{status, createdAt}` on exports. |
| 12 | Upload part PUTs to MinIO: p50 16.8 s per 8 MiB part with 80 parts in flight (about 30 MB/s in total). | MinIO in a 2-CPU VM on a loaded laptop. | Environment, not the app (R2 is a different system). Re-measure against R2 on staging. |
| 13 | Rate-limit counters fail open for the first requests after a start (`Stream isn't writeable`: the limiter's Redis client is made lazily with the offline queue off). | 9 to 10 requests per boot passed unlimited. | Open, minor. Connect the limiter's client at start-up. |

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
| A creator scheduling posts | 60 heavy actions/h per person (`heavyWorkLimiter`: posts, retries, publisher run, transcript start) | Scheduling a week of clips in one sitting (the load run hit it at the 61st post). Consider a separate, higher limit for post creation. |
| Webinar sign-ups from one office/NAT | 20/h per address per webinar (`registerLimiter`), 5/h per mailbox | A company registering a team from one network. |
| Guests by link | 30/h per link (`sessionEntryLimiter`), 300/h per address | A big panel re-joining after a network drop. |
| Watch page | heartbeat 90/15 min per address+link, 3,000/15 min per address; presence 60/15 min | A campus or company watching from one NAT past roughly 50 viewers: `beatIpLimiter` (3,000 per 15 min) is shared by the heartbeat and the presence ping, 4 calls a minute per viewer. Raise it or key it by registrant. |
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
