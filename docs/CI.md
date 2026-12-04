# CI

One workflow, `.github/workflows/ci.yml`. It runs on every push and pull request, every night at 02:30 UTC, and by hand (Actions > CI > Run workflow). A newer push to the same branch cancels the older run; the nightly run is never cancelled. A pull request from a branch of this repository does not run a second time: its push run tests the same commit and its checks show on the pull request (the pull_request run's jobs are skipped); pull requests from forks run in full.

**Secrets: none.** Pull requests (forks included) run everything: storage is MinIO standing in for R2, LiveKit runs in dev mode with its public dev key, email goes to the outbox folder (`EMAIL_MODE=outbox`), and AI features show their "not set up" state because there is no `ANTHROPIC_API_KEY`. Every password and key in the workflow is a throwaway that only exists inside the run.

## Jobs

| Job | When | What | Blocks |
|---|---|---|---|
| Frontend (types, lint, build) | always | `tsc`, `eslint`, `next build` (with `NEXT_PUBLIC_API_URL=https://localhost:8000`); uploads `.next` (without its cache) as `next-build` for the jobs below | yes |
| Backend (types, lint) | always | `tsc`, `eslint` | yes |
| Checks | always | `node scripts/run-checks.mjs --services`: every `__checks__` file except the three R2 ones, the `db` ones against Mongo 7 and Redis 7 service containers | yes |
| API checks | always, after Frontend | the whole stack (below), then `run-checks.mjs --only=r2` (audio-only-take, edit-export, take-assembly against MinIO and the running API; take-assembly starts its own `redis-server` so the API's worker never takes its jobs) and `npm run smoke -- --no-ai --no-stream` | yes |
| Browser tests (Chrome, shard n/4) | always, after Frontend | the whole stack, then the Chrome specs in 4 shards, one retry each | yes |
| Browser tests report | after the shards | merges the shards' blob reports into one HTML report (artifact `e2e-html-report`) | no |
| Browser tests (Safari + Firefox guests) | always, after Frontend | the `other-browsers` project: `safari.spec.ts`, `mobile.spec.ts`, `firefox.spec.ts` and the WebKit test in `join.spec.ts` | no (`continue-on-error`) |

### What the machines get

- `.github/actions/node-deps`: Node 24 and `node_modules` for the root, `frontend/` and `backend/`, restored from the cache keyed on the three `package-lock.json` files; `npm ci` only on a miss.
- `.github/actions/media-tools`: Ubuntu's ffmpeg (built with libass; ffprobe included), `fonts-inter` and `fonts-dejavu-core` for libass, `poppler-utils` (pdftoppm for slide decks, pdftotext for slide notes), the `redis-server` binary (installed, not started: the 'db' checks and take-assembly start their own), ImageMagick 6 (`convert`, with PDF writing allowed in its policy; `e2e/support/sceneMedia.ts` uses `magick` where it exists, as on the Macs), and a venv with `opencv-python-headless` + `numpy` that is first on `PATH` and set as `SUBJECT_PYTHON` (YuNet auto-frame, Keep in frame, the QR decode check). It ends with `scripts/ci/check-tools.sh`, which fails the job if any of these is missing, so a check never passes in CI by skipping its real part.
- `.github/actions/e2e-stack`: media tools, mongosh 2.3.8, Playwright browsers (`~/.cache/ms-playwright` cached per lockfile: the headless shell the export renderer uses, plus WebKit/Firefox for the Safari + Firefox job; Google Chrome itself installs from its .deb each run), the `next-build` artifact, then `scripts/ci/e2e-stack.sh up`.

### The stack (`scripts/ci/e2e-stack.sh up`)

Mongo and Redis come from the job's service containers. The script then:

1. writes `backend/.env` (development mode, HTTPS, MinIO, LiveKit `devkey`/`secret`, `EMAIL_MODE=outbox`, `URL_IMPORT_ALLOW_PRIVATE=1`, `REC_BACKUP_ENABLED=false`, `AUDIENCE_RTMP_URL`/`AUDIENCE_HLS_URL` on the local MediaMTX under `studio_audience` (a path `mediamtx.yml` accepts; the webinar watch page's view-only audience is on, `e2e/webinar-audience.spec.ts` skips without it), `SUBJECT_PYTHON`) and `frontend/.env.local`;
2. starts MinIO (`pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, pinned by digest; see below), LiveKit (`livekit/livekit-server:v1.12.0 --dev`) and MediaMTX (`bluenviron/mediamtx:1.9.3` with the repo's `mediamtx.yml`; `cue-rtmp` added to `/etc/hosts`);
3. makes the HTTPS certificate (`scripts/dev-cert.sh`), the `cue-e2e` bucket (`e2e/support/minio-bucket.cjs`) and the e2e account, its show, session (guest link `/join/lB1uvW_OJJRr`), the producer account and the "podcast" setup (`e2e/support/seed-ci.cjs`, the same data local e2e expects);
4. starts the API from source (`ts-node`, transpile only) and the web app's production build (`NODE_ENV=production node frontend/server.js`, HTTPS on 3000), and waits for both and for `emailOutbox: true` on `/health/live`.

Logs land in `$RUNNER_TEMP/cue-e2e` and are uploaded when a job fails (with `include-hidden-files: true`: upload-artifact@v4 leaves out `e2e/.results` and `e2e/.blob-report` otherwise).

**Memory.** The runners of this private repository have 2 CPUs and 7 GB. When a job takes all of it, the runner itself is killed and the log only says "The runner has received a shutdown signal" (exit 143). The checks and browser-test steps run `scripts/ci/watch-resources.sh` in the background, which prints load, memory, disk and the biggest processes every 10-20 s, so the last lines before such an end show what grew. (2026-12-02: Ubuntu's ffmpeg 6.1 ended showfreqs with a timestamp far past the sound and `fps` repeated frames up to it, 6.7 GB for a 6 s audiogram; `utils/audiogram.ts` now trims the bars to the cut.)

**The S3 image.** MinIO no longer publishes images: `minio/minio` on Docker Hub answers "pull access denied" and `quay.io/minio/minio` has no manifests (checked 2026-12-01). CI uses `pgsty/minio`, the maintained community build of the same server (Docker Hub, 6M+ pulls, last release 2026-08-04), pinned to the multi-arch index digest `sha256:b6bfe723...02372` in `scripts/ci/e2e-stack.sh`. Checked on it: presigned multipart upload parts with a CORS preflight from the web app's origin (ETag exposed to the browser), complete, presigned ranged GET (206), and the recording/editor specs that upload through it. If it ever stops pulling, SeaweedFS (`chrislusf/seaweedfs`, `weed server -s3`) is the fallback that has also run the publish/account specs; it rejects the AWS SDK's default CRC32 checksum on presigned uploads, so set `AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED` in the API's environment in `e2e-stack.sh` (never in app code; R2 accepts either), and check the same four things on it.

### Browser tests in CI

`e2e/playwright.ci.config.ts` is the local config plus: one retry, `trace: retain-on-failure`, a blob report per shard, and two projects, `chrome` and `other-browsers`. Tests still run one at a time inside a shard (they share the test session); each shard has its own database.

Each shard starts from an empty database, but many editor specs need a two-person video take and a two-person audio-only take of the test account. So every shard first runs `recording.spec.ts` and `audio-only.spec.ts` (a failure there only warns; those files are also run and reported in their own shard), then `scripts/ci/e2e-takes.mjs` finds the takes and sets `E2E_VIDEO_TAKE` / `E2E_AUDIO_TAKE` for the specs that otherwise use ids from the owner's local database (editor-export, editor-export-options, editor-chapters-export).

**Transcript.** CI has no transcription service, so `e2e-takes.mjs --transcript` writes a transcript to that video take (about 240 timed words in two speakers' turns, three pauses, the shape speech-to-text stores). `editor-turn-drag`, `editor-text-edit`, `transcript-helpers`, `editor-captions` and `editor-caption-files` run on it. `--transcript` writes only to a take with no transcript and is meant for CI's empty database; never pass it against a database with real takes.

**Rate limits.** A shard runs dozens of studio specs on one guest link and one account, more than the API's limits allow in an hour (30 guest joins per link `rl:l9`, joins per connection `rl:l10`, 60 heavy jobs per account `rl:l11`, sign-ups `rl:l5`, sign-ins and token renewals). The limits are not loosened. Instead the e2e job sets `E2E_RESET_RATE_LIMITS=1`, and `e2e/support/test.ts` deletes every `rl:*` key in the job's own Redis service once before each spec file (`scripts/ci/rate-limits.cjs`; checked by `scripts/ci/__checks__/rate-limit-reset.check.mjs`). Without the flag nothing is deleted, so local runs against the shared dev Redis are untouched.

Failures keep traces, screenshots and both server logs (artifact `e2e-results-<shard>`); open a trace with `npx playwright show-trace <file>`.

## Specs CI leaves out, and why

The list lives in `e2e/support/ci-specs.ts`; delete an entry when CI gains what it needs.

| Spec | Needs | Why |
|---|---|---|
| `meeting-mode.spec.ts` | transcription service | live transcript from Whisper on :5002; the guest's speech is made with macOS `say` |
| `editor-transcript.spec.ts` | real speech | its silence clean-up measures pauses in the take's sound; CI takes carry Chrome's fake-mic tone, which has none (it passes everything before that step on the seeded transcript) |
| `stream-health.spec.ts` | egress worker | a real stream through LiveKit egress into MediaMTX |
| `backup-recording.spec.ts` | egress worker | the backup copy is recorded by LiveKit egress |
| `zz-audit-views.spec.ts` | (local only) | screenshot repro for UX audits |

Specs whose only Safari/Firefox part moves to the non-blocking job (it runs on every push so CI shows whether Playwright WebKit passes on Linux; it crashes in the green room on the owner's Mac; make it blocking once it is green): `safari.spec.ts`, `mobile.spec.ts`, `firefox.spec.ts`, and the test "a guest can join without camera or mic" in `join.spec.ts`.

A single test can be left out without its file by ending its title with a tag: `@needs-transcription`, `@needs-egress`, `@needs-macos`, `@needs-tts`, `@needs-llm` or `@needs-gpu`. Tagged today: `camera-effects`' blur test (`@needs-gpu`: the blur runs MediaPipe with the GPU delegate; on the 2-CPU runner without a GPU it runs on software WebGL and starves the whole page, a click took 128-229 s and the test ran out of 10 minutes twice in run 47008595550; a GPU or larger runner would bring it back; worth knowing for the product too: on a machine without GPU acceleration the studio becomes unusable with blur on). (`@needs-macos` has no test today. `editor-picture` carried it until 2026-12-04: the preview's colour filter assumed the curve macOS Chrome applies when it draws HD H.264 video, BT.709 to sRGB, stored 128 drawn as 139, while Linux Chrome draws the file's own values, so on CI the white-balanced preview was off by that curve, spread 11, limit 10, run 46999696576. The editor now measures the curve in the browser per codec, `frontend/lib/edit/videoTurn.ts`: each tile's source is classed H.264, VP9 or VP8 by its first bytes, and WebGPU's importExternalTexture reads that codec's bundled grey-bar clip, `public/media/video-turn-probe.mp4`, `-vp9.webm`, `-vp8.webm`, through the display colour path while a canvas reads the file's values. macOS Chrome 158 turns H.264 and VP9, both decoded by VideoToolbox, and shows VP8 as stored. Where WebGPU is missing, as on the CI runner, it assumes macOS's curve for H.264 and VP9 on a Mac and none otherwise. `editor-picture` also checks a VP9 and a VP8 WebM camera. The specs take preview screenshots back to the file's values with the curve the page used, `e2e/support/editor.ts unturnTable`. Checked passing in macOS Chrome 158 and Linux Chromium 156, arm64 Debian in docker.)

**Tests that skip themselves in CI** (they run, and report "skipped" with the reason): the "real speech" tests in `editor-clean-sound`, `editor-studio-sound` and `editor-sound-repair` (need macOS `say`); the click-track test in `editor-sounds` (needs `SOUND_TAKE`); `library-metadata`'s "not set up" test runs, its AI path does not (no key). Specs that merely mention transcripts write them straight to the database and do run.

**Not covered by CI yet:** anything that needs the transcription, translation or TTS services, the LiveKit egress worker (going live, test streams, backup copies, `stream-health`), a real LLM key, real R2 (MinIO stands in), and real devices or real Safari/iPhone.

## Run the same locally

| CI step | Locally |
|---|---|
| Types and lint | `cd frontend && npx tsc --noEmit -p . && npx eslint .`, same in `backend/` |
| Checks | `node scripts/run-checks.mjs` (no services), `--services` (Mongo + Redis up), `--only=db`, `--only=r2` (needs the dev API on :8000 and storage keys in `backend/.env`) |
| Tools | `bash scripts/ci/check-tools.sh` lists what this machine has; `CUE_TOOLS_OPTIONAL=python,poppler` reports those without failing |
| Browser tests, as CI selects them | with the local stack up (`e2e/README.md`): `npx playwright test -c e2e/playwright.ci.config.ts --project=chrome` (add `--shard=1/4` to run one shard, `--list` to see what runs) |
| Safari / Firefox guests | `npx playwright test -c e2e/playwright.ci.config.ts --project=other-browsers` |
| Smoke test | `npm run smoke -- --no-ai --no-stream` |
| The CI stack on spare ports, beside the dev servers (macOS too) | Mongo (`mongod --port N --dbpath <tmp>`), a throwaway `redis-server --port <random>`, the S3 image on another port, `livekit-server --config` with its own ports, the API with the `backend/.env` values of `e2e-stack.sh` passed as environment (ports changed), `next build` with `NEXT_PUBLIC_API_URL` set to that API, `CUE_WEB_PORT=<port> node frontend/server.js`; then the specs with `E2E_BASE_URL`, `E2E_API_URL`, `E2E_LIVEKIT_WS`, `E2E_MONGO_URI`, `E2E_REDIS_PORT`, `E2E_RESET_RATE_LIMITS=1` (only for that throwaway Redis) |
| The CI stack itself | `scripts/ci/e2e-stack.sh up` / `down`, on a throwaway Linux machine or container with Docker, Mongo and Redis. It writes `backend/.env`, so outside CI it refuses to run when that file exists. Do not run it on the development Mac. |

## Changing CI

- New `__checks__` file: add it to `scripts/run-checks.mjs` (the script fails when one is missing). Needs Mongo/Redis: mark it `'db'` and connect through `backend/src/utils/__checks__/checkDb.ts` (`openCheckDb('<name>')` / `closeCheckDb()`: a database of the run's own on CHECK_MONGO_URI's server, default localhost:27017, dropped at the end; never the shared `opus-e2e`, where another run's recovery or sweep takes this run's rows); needs storage and the running API: `'r2'`. A new system tool: add it to the media-tools action and to `scripts/ci/check-tools.sh`.
- New spec: it runs in CI automatically. If it needs something CI does not have, add it to `e2e/support/ci-specs.ts` with the reason, or tag the test.
- Action versions are pinned to major tags (`actions/checkout@v4`, `setup-node@v4`, `cache@v4`, `upload-artifact@v4`, `download-artifact@v4`), as the repo always has; container images are pinned to exact versions.
