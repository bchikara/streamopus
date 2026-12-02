# CI

One workflow, `.github/workflows/ci.yml`. It runs on every push and pull request, every night at 02:30 UTC, and by hand (Actions > CI > Run workflow). A newer push to the same branch cancels the older run; the nightly run is never cancelled.

**Secrets: none.** Pull requests (forks included) run everything: storage is MinIO standing in for R2, LiveKit runs in dev mode with its public dev key, email goes to the outbox folder (`EMAIL_MODE=outbox`), and AI features show their "not set up" state because there is no `ANTHROPIC_API_KEY`. Every password and key in the workflow is a throwaway that only exists inside the run.

## Jobs

| Job | When | What | Blocks |
|---|---|---|---|
| Frontend (types, lint, build) | always | `tsc`, `eslint`, `next build` (with `NEXT_PUBLIC_API_URL=https://localhost:8000`); uploads `.next` (without its cache) as `next-build` for the jobs below | yes |
| Backend (types, lint) | always | `tsc`, `eslint` | yes |
| Checks | always | `node scripts/run-checks.mjs --services`: every `__checks__` file except the three R2 ones, the `db` ones against Mongo 7 and Redis 7 service containers | yes |
| API checks | always, after Frontend | the whole stack (below), then `run-checks.mjs --only=r2` (audio-only-take, edit-export, take-assembly against MinIO and the running API) and `npm run smoke -- --no-ai --no-stream` | yes |
| Browser tests (Chrome, shard n/4) | always, after Frontend | the whole stack, then the Chrome specs in 4 shards, one retry each | yes |
| Browser tests report | after the shards | merges the shards' blob reports into one HTML report (artifact `e2e-html-report`) | no |
| Browser tests (Safari + Firefox guests) | nightly and by hand | the `other-browsers` project: `safari.spec.ts`, `mobile.spec.ts`, `firefox.spec.ts` and the WebKit test in `join.spec.ts` | no (`continue-on-error`) |

### What the machines get

- `.github/actions/node-deps`: Node 24 and `node_modules` for the root, `frontend/` and `backend/`, restored from the cache keyed on the three `package-lock.json` files; `npm ci` only on a miss.
- `.github/actions/media-tools`: Ubuntu's ffmpeg (built with libass; ffprobe included), `fonts-inter` and `fonts-dejavu-core` for libass, `poppler-utils` (pdftoppm for slide decks, pdftotext for slide notes), and a venv with `opencv-python-headless` + `numpy` that is first on `PATH` and set as `SUBJECT_PYTHON` (YuNet auto-frame, Keep in frame, the QR decode check). It ends with `scripts/ci/check-tools.sh`, which fails the job if any of these is missing, so a check never passes in CI by skipping its real part.
- `.github/actions/e2e-stack`: media tools, mongosh 2.3.8, Playwright browsers (`~/.cache/ms-playwright` cached per lockfile: the headless shell the export renderer uses, plus WebKit/Firefox in the nightly job; Google Chrome itself installs from its .deb each run), the `next-build` artifact, then `scripts/ci/e2e-stack.sh up`.

### The stack (`scripts/ci/e2e-stack.sh up`)

Mongo and Redis come from the job's service containers. The script then:

1. writes `backend/.env` (development mode, HTTPS, MinIO, LiveKit `devkey`/`secret`, `EMAIL_MODE=outbox`, `URL_IMPORT_ALLOW_PRIVATE=1`, `REC_BACKUP_ENABLED=false`, `SUBJECT_PYTHON`) and `frontend/.env.local`;
2. starts MinIO (`minio/minio:RELEASE.2025-04-22T22-12-26Z`), LiveKit (`livekit/livekit-server:v1.12.0 --dev`) and MediaMTX (`bluenviron/mediamtx:1.9.3` with the repo's `mediamtx.yml`; `cue-rtmp` added to `/etc/hosts`);
3. makes the HTTPS certificate (`scripts/dev-cert.sh`), the `cue-e2e` bucket (`e2e/support/minio-bucket.cjs`) and the e2e account, its show, session (guest link `/join/lB1uvW_OJJRr`), the producer account and the "podcast" setup (`e2e/support/seed-ci.cjs`, the same data local e2e expects);
4. starts the API from source (`ts-node`, transpile only) and the web app's production build (`NODE_ENV=production node frontend/server.js`, HTTPS on 3000), and waits for both and for `emailOutbox: true` on `/health/live`.

Logs land in `$RUNNER_TEMP/cue-e2e` and are uploaded when a job fails.

### Browser tests in CI

`e2e/playwright.ci.config.ts` is the local config plus: one retry, `trace: retain-on-failure`, a blob report per shard, and two projects, `chrome` and `other-browsers`. Tests still run one at a time inside a shard (they share the test session); each shard has its own database.

Each shard starts from an empty database, but many editor specs need a two-person video take and a two-person audio-only take of the test account. So every shard first runs `recording.spec.ts` and `audio-only.spec.ts` (a failure there only warns; those files are also run and reported in their own shard), then `scripts/ci/e2e-takes.mjs` finds the takes and sets `E2E_VIDEO_TAKE` / `E2E_AUDIO_TAKE` for the specs that otherwise use ids from the owner's local database (editor-export, editor-export-options, editor-chapters-export).

Failures keep traces, screenshots and both server logs (artifact `e2e-results-<shard>`); open a trace with `npx playwright show-trace <file>`.

## Specs CI leaves out, and why

The list lives in `e2e/support/ci-specs.ts`; delete an entry when CI gains what it needs.

| Spec | Needs | Why |
|---|---|---|
| `meeting-mode.spec.ts` | transcription service | live transcript from Whisper on :5002; the guest's speech is made with macOS `say` |
| `editor-turn-drag.spec.ts` | transcription service | a recorded take transcribed by the service |
| `editor-text-edit.spec.ts` | transcription service | same |
| `editor-transcript.spec.ts` | transcription service | same |
| `transcript-helpers.spec.ts` | transcription service | same |
| `editor-captions.spec.ts` | transcription service | a take with a 200 to 400 word transcript |
| `editor-caption-files.spec.ts` | transcription service | a video take with a transcript |
| `stream-health.spec.ts` | egress worker | a real stream through LiveKit egress into MediaMTX |
| `backup-recording.spec.ts` | egress worker | the backup copy is recorded by LiveKit egress |
| `zz-audit-views.spec.ts` | (local only) | screenshot repro for UX audits |

Specs whose only Safari/Firefox part moves to the non-blocking job: `safari.spec.ts`, `mobile.spec.ts`, `firefox.spec.ts`, and the test "a guest can join without camera or mic" in `join.spec.ts`.

A single test can be left out without its file by ending its title with a tag: `@needs-transcription`, `@needs-egress`, `@needs-macos`, `@needs-tts` or `@needs-llm`.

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
| The CI stack itself | `scripts/ci/e2e-stack.sh up` / `down`, on a throwaway Linux machine or container with Docker, Mongo and Redis. It writes `backend/.env`, so outside CI it refuses to run when that file exists. Do not run it on the development Mac. |

## Changing CI

- New `__checks__` file: add it to `scripts/run-checks.mjs` (the script fails when one is missing). Needs Mongo/Redis: mark it `'db'` and connect through `backend/src/utils/__checks__/checkDb.ts` (`openCheckDb('<name>')` / `closeCheckDb()`: a database of the run's own on CHECK_MONGO_URI's server, default localhost:27017, dropped at the end; never the shared `opus-e2e`, where another run's recovery or sweep takes this run's rows); needs storage and the running API: `'r2'`. A new system tool: add it to the media-tools action and to `scripts/ci/check-tools.sh`.
- New spec: it runs in CI automatically. If it needs something CI does not have, add it to `e2e/support/ci-specs.ts` with the reason, or tag the test.
- Action versions are pinned to major tags (`actions/checkout@v4`, `setup-node@v4`, `cache@v4`, `upload-artifact@v4`, `download-artifact@v4`), as the repo always has; container images are pinned to exact versions.
