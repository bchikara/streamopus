# End-to-end tests

Real browsers against the running local stack: Chrome with fake camera and mic, and Safari (WebKit, Playwright's mock devices). They cover the guest join page, the green room, the studio panels, the teleprompter, toasts, recording a take with a guest, a guest refreshing mid-take, and a Safari guest.

## Run

1. Start the stack as in `STATE.md` → "How to run and test locally": Mongo, Redis, LiveKit (`livekit-server --dev`), backend (`cd backend && npm run dev`), frontend (`cd frontend && NODE_OPTIONS=--max-old-space-size=12288 npm run dev:https`). Recording tests upload to R2, so the backend needs the R2 keys in `.env`.
   Start the backend with **`EMAIL_MODE=outbox`** (`cd backend && EMAIL_MODE=outbox npm run dev`, or `EMAIL_MODE=outbox` in `backend/.env`): every email is then written to `backend/.outbox/*.json` and nothing is sent. `invites.spec.ts` checks `/health/live` for `emailOutbox: true` and stops otherwise; its addresses are on `example.test`, which the backend never sends to.
2. `npm run e2e` from the repo root (one file: `npm run e2e -- e2e/join.spec.ts`).

They use the throwaway test account and session (`E2E_EMAIL`, `E2E_PASSWORD`, `E2E_SESSION_ID`, `E2E_GUEST_LINK` override the defaults) and reset that session before each test. Never point them at a real account. Failures keep a trace and screenshot in `e2e/.results/` (`npx playwright show-trace <file>`).

**Another stack on spare ports** (an isolated run beside the dev servers): every address the specs use comes from the environment. `E2E_BASE_URL`, `E2E_API_URL`, `E2E_LIVEKIT_WS`, `E2E_MONGO_URI` (a full `mongodb://host:port/db`, used by the specs' `mongosh` calls), `E2E_REDIS_HOST`/`E2E_REDIS_PORT`; the production web server takes `CUE_WEB_PORT` (`frontend/server.js`, default 3000).

**Rate limits in long runs:** a long run passes the API's limits (30 guest joins an hour per link, 60 heavy jobs an hour per account, sign-ups, sign-ins). With `E2E_RESET_RATE_LIMITS=1` the rate-limit counts (`rl:*` keys) in the Redis at `E2E_REDIS_HOST`/`E2E_REDIS_PORT` are deleted before each spec file (`support/test.ts`, `scripts/ci/rate-limits.cjs`). CI sets it for its own Redis service. Set it only for a Redis that belongs to the test stack, never the shared dev Redis.

The Safari test starts a TLS tunnel on port 7443 to the local LiveKit, because Safari blocks `ws://` from an https page (production uses `wss://`).

In CI (`.github/workflows/ci.yml`, see `docs/CI.md`): the stack is booted by `scripts/ci/e2e-stack.sh` (Mongo and Redis services, MinIO standing in for R2, LiveKit in dev mode, MediaMTX, the API with `EMAIL_MODE=outbox` and the production build of the web app over HTTPS) and seeded by `support/seed-ci.cjs`. `playwright.ci.config.ts` runs every Chrome spec in 4 shards with one retry; Safari/Firefox guests run on every push and do not block yet. Specs CI cannot run yet (transcription service, egress worker) are listed with their reason in `support/ci-specs.ts`.

`library.spec.ts` covers the Library flows (add a recording into a new show, rename, move, delete; the Transcript tab with named speakers; Plan & usage; the old show address); `latejoin.spec.ts` checks that a late guest's video really moves both ways.

`auth-cookie-domain.spec.ts` checks the sign-in cookie on one host (default) and, with `E2E_COOKIE_DOMAIN=cue.localhost`, across `app.cue.localhost` + `api.cue.localhost` (API with `COOKIE_DOMAIN=.cue.localhost`, a certificate for those names; Chrome resolves `*.localhost` itself). Setup in the spec's header and docs/security/COOKIE_DOMAIN_REVIEW.md.
