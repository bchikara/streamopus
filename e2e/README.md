# End-to-end tests

Real browsers against the running local stack: Chrome with fake camera and mic, and Safari (WebKit, Playwright's mock devices). They cover the guest join page, the green room, the studio panels, the teleprompter, toasts, recording a take with a guest, a guest refreshing mid-take, and a Safari guest.

## Run

1. Start the stack as in `STATE.md` → "How to run and test locally": Mongo, Redis, LiveKit (`livekit-server --dev`), backend (`cd backend && npm run dev`), frontend (`cd frontend && NODE_OPTIONS=--max-old-space-size=12288 npm run dev:https`). Recording tests upload to R2, so the backend needs the R2 keys in `.env`.
   Start the backend with **`EMAIL_MODE=outbox`** (`cd backend && EMAIL_MODE=outbox npm run dev`, or `EMAIL_MODE=outbox` in `backend/.env`): every email is then written to `backend/.outbox/*.json` and nothing is sent. `invites.spec.ts` checks `/health/live` for `emailOutbox: true` and stops otherwise; its addresses are on `example.test`, which the backend never sends to.
2. `npm run e2e` from the repo root (one file: `npm run e2e -- e2e/join.spec.ts`).

They use the throwaway test account and session (`E2E_EMAIL`, `E2E_PASSWORD`, `E2E_SESSION_ID`, `E2E_GUEST_LINK` override the defaults) and reset that session before each test. Never point them at a real account. Failures keep a trace and screenshot in `e2e/.results/` (`npx playwright show-trace <file>`).

The Safari test starts a TLS tunnel on port 7443 to the local LiveKit, because Safari blocks `ws://` from an https page (production uses `wss://`).

In CI (`.github/workflows/ci.yml`, job "Browser tests (Chrome)"): Mongo and Redis services, MinIO standing in for R2 (`support/minio-bucket.cjs` makes the bucket), LiveKit in dev mode, both servers over HTTPS with the repo's dev certificate, and `support/seed-ci.cjs` to create the test account, session (guest link `/join/lB1uvW_OJJRr`) and the "podcast" setup on the empty database. The Chrome files run there; Safari and phone tests stay local. On failure the job keeps `e2e/.results` and both server logs.

`library.spec.ts` covers the Library flows (add a recording into a new show, rename, move, delete; the Transcript tab with named speakers; Plan & usage; the old show address); `latejoin.spec.ts` checks that a late guest's video really moves both ways.
