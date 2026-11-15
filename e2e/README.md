# End-to-end tests

Real browsers against the running local stack: Chrome with fake camera and mic, and Safari (WebKit, Playwright's mock devices). They cover the guest join page, the green room, the studio panels, the teleprompter, toasts, recording a take with a guest, a guest refreshing mid-take, and a Safari guest.

## Run

1. Start the stack as in `STATE.md` → "How to run and test locally": Mongo, Redis, LiveKit (`livekit-server --dev`), backend (`cd backend && npm run dev`), frontend (`cd frontend && NODE_OPTIONS=--max-old-space-size=12288 npm run dev:https`). Recording tests upload to R2, so the backend needs the R2 keys in `.env`.
2. `npm run e2e` from the repo root (one file: `npm run e2e -- e2e/join.spec.ts`).

They use the throwaway test account and session (`E2E_EMAIL`, `E2E_PASSWORD`, `E2E_SESSION_ID`, `E2E_GUEST_LINK` override the defaults) and reset that session before each test. Never point them at a real account. Failures keep a trace and screenshot in `e2e/.results/` (`npx playwright show-trace <file>`).

The Safari test starts a TLS tunnel on port 7443 to the local LiveKit, because Safari blocks `ws://` from an https page (production uses `wss://`).

Not in CI yet: they need LiveKit and R2. `.github/workflows/ci.yml` runs types, lint, `scripts/run-checks.mjs` and the build on every push.
