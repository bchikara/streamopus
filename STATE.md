# STATE — where we are, what's next

Living continuity doc. **Read this after `CLAUDE.md`.** Update it whenever you finish meaningful work, change direction, or make a decision the next session shouldn't re-litigate. Keep it short and current — prune stale items.

_Last updated: 2026-07-10_

---

## Current focus

Design + user-journey quality pass. Locked the cue/lime system (kill the 12 preview forks + orphan tokens), mapped the full journey (`docs/USER_JOURNEY.md`), and built two verification loops: route-wiring (`journey-auditor`) and feature-flow simplicity/correctness (`flow-auditor` + `/flow-simplicity`). Fixed the 4 journey blockers. See artifacts: design+journey map, product map (links in memory/CLAUDE.md).

## Done this session (2026-07-11)

- Scaffolding: `CLAUDE.md` (+frontend/backend), `STATE.md`, `ONBOARDING.md`, skills (`scope-check`, `verify-recording-flow`, `studio-ui`, `local-boot`, `ship-state`, `journey-map`, `flow-simplicity`), agents (`studio-reviewer`, `scope-auditor`, `recording-debugger`, `clip-engine-architect`, `journey-auditor`, `flow-auditor`), hooks (`.claude/settings.json`: lint-on-edit, any-warn, SessionStart).
- `docs/USER_JOURNEY.md` — 5-stage spine + verified flow-problem table.
- **4 journey blockers FIXED** (tsc+eslint clean): dashboard Overview dead `href="#"` CTAs → real routes; removed bare `/editor` 404 link from create screen; deduped `/login`→`/signin` (middleware + 6 call sites + `/login` now a redirect page); `/verify-email` now exits to `/dashboard/projects`.

## Flow audit done (flow-auditor, 2026-07-11) — FIXED vs OPEN

FIXED + committed (`e94ef7b54`, tsc+eslint clean both sides):
- MC-1 (was CRITICAL — record-now threw, product couldn't record): studio page rehydrates `projectIdForSession` from the fetched session; backend finalize fails loudly instead of orphaning under a random ObjectId.
- MC-4/MC-5: record-now now single `createQuickSession()` (creates+bidirectionally links session↔studio); also fixed a leftover `/studio/setup/` route.
- MC-7: schedule "Go to project" now uses `session.projectId` (was session id → 404).

FIXED + committed since:
- MC-2 (`fc23f89c9`): in-room `LiveStreamPanel` now seeds from the session's chosen platforms (host adds keys, doesn't re-pick); guards keyless enable; retired `#FF6600` → cue-lime. Caveat: `streamDestinations` stores platform names only (no keys), so keys are still entered once — full zero-setup needs the mock connect-account OAuth.
- MC-8 (`9964cef80`): signed-in invitees enter with their real role via "Continue as <name>" (authenticated studio route); anonymous guest path preserved.

OPEN (from the audit — next up):
- [ ] MC-6 (Med): non-atomic 3-write session create; link step "non-fatal" → a session can end up with unset projectId. (Robustness; MC-1 backend fallback + finalize-fails-loudly already mitigate the data-loss.)
- [ ] Overview Record → opens a 2nd Record screen (`projects/new`) instead of recording directly (medium friction). Consider wiring Overview Record straight to handleRecordNow.
- [ ] Streaming connect-account OAuth is mock (blocks true zero-setup streaming) — feature, not a fix.

## Hygiene follow-ups (repo-wide, do as a sweep not piecemeal)

- [ ] Queue layer reads `process.env.REDIS_HOST/PORT` directly (`finalizeRecordingQueue.ts:15`, `chunkUploadQueue.ts:7`, likely others) instead of `import { env }`. Consistent across queues, so fix all at once, not one file.

## UX & product backlog

Two-persona audit (user + UX designer) → prioritized in `docs/UX_IMPROVEMENT_BACKLOG.md`. Re-run anytime with `/ux-audit`.

- **P0-1 ✅ SHIPPED** (`14b19b411` + settings follow-up, verified by ux-audit): dashboard is honest — real Overview (name/sessions/studios/skeleton/activation checklist, Maya killed), demo confined to labeled `/preview/dashboard`, Grow PreviewBanner, Hosting/Subscription dead CTAs → honest pills + real links, `#` links removed.
- **P0-2 ✅ SHIPPED** (`7f3ddb6d0`, code-verified): recording safety UX — crash marker + interrupted-recording banner + post-stop "Saving — N%" upload pill, app-wide via RecordingProvider. beforeunload/waitForUploads already existed. Remaining piece → P1: cross-participant upload visibility (socket relay).
- **P0-3 ✅ HAPPY PATH VERIFIED** (2026-07-20): full record→upload→persist path exercised at runtime (first time since the restructure) via headless Playwright (fake cam/mic), full stack over HTTPS (`npm run dev:https` — plain `npm run dev` is http and breaks all API calls since `.env.local` hardcodes `https://localhost:8000`). Two real bugs found + fixed to get here:
  - **Blocker KI-14 (FIXED):** socket.io handshake auth was cookie-order-dependent — frontend set a client-readable `accessToken` cookie with the SAME name as the backend's httpOnly one; `socketService.ts` matched the first `accessToken=` in the header (non-deterministic → wrong token → `Authentication required`). Socket never connects → `useHostSession` autoJoin (gated on `isConnected`) never runs → studio hangs silently on "Joining…". Fix: frontend passes `auth:{token}` in `io()` + reconnects on `auth-token-changed` (`SocketContext.tsx`); backend prefers `handshake.auth.token` over cookie (`socketService.ts`).
  - **Blocker KI-15 (FIXED):** LiveKit `--dev` advertised its **internal Docker IP `172.23.0.2`** as the ICE candidate, unreachable from the host browser → `could not establish pc connection` → the "Reconnecting — Attempt N of 10" popup the user saw. Fix in `docker-compose.dev.yml`: `--node-ip 127.0.0.1` + pin RTC UDP to the single mapped port 7882. **This was the user-reported "session won't start / attempting popup" — now resolved.**
  - **VERIFIED end-to-end:** signin → quick-session → lobby → Go live → room → autoJoin → LiveKit media connects (no popup) → Start Recording → Stop → upload → Mongo shows Recording `status:ready`, `duration:15.0`, **`sessionId` SET** (the old create-without-sessionId bug is NOT present on this multipart path), Track docs `status:ready` with **real R2 keys** (video track = 1.48 MB `.webm` in `uploads/video/`). Blob genuinely lands in Cloudflare R2.
  - **Two loose ends (not blockers):** (1) UI "Saving your recording" pill never flips to "Recording saved" even though the upload + processing cascade complete server-side — the client completion signal (`uploadStats.completed`/worker `onComplete` → pill) doesn't fire. Cosmetic but confusing. (2) transient `Authentication required` socket error on the very first mount attempt, auto-recovers same-second.
  - Test user: `e2e-host@test.local` / `TestPass123` (emailVerified flipped in Mongo). NOTE: local Mongo is a **native `mongod` on :27017 with real data**, not the Docker `opus-mongo` container (native wins the port).
- **Next: P0-1b** settings persistence. Optional P0-3 polish: fix the "Recording saved" pill completion signal (loose end 1 above).

## Kill-list (design consistency)

DONE:
- [x] Studio fully rethemed to cue/lime (`89b0ca56a`): 49 components swept off opus-purple/gold/orange → cue tokens. Connect-screen PermissionModal too (`earlier`). tsc + studio eslint clean.

STILL TO DO:
- [ ] Delete orphan tokens (`--opus-*`, `--ck-flame` orange) from globals.css (now that studio no longer references them — verify nothing else does first). NOTE: `opus-purple/gold/dark` weren't even in tailwind config, so those classes were rendering as nothing.
- [ ] Guard/remove `preview/*`, `/style`, `canvas-poc`; delete dead `Sidebar.tsx`; add Schedule to `DashboardShell` nav; merge `/about-us`; fix `/careers` + `#demo`.
- [ ] Retheme the 3 excluded studio files (DeviceSelector/VideoPreview/VisualEffectsModal) once their in-progress redesign work is settled.

## Not committed yet

- Large pre-existing redesign + video-FX work (landing `redesign/`, `preview/*`, `lobby/`, `lib/video/`, mediapipe, Lottie) — still uncommitted, left for a separate pass. `.claude/` skills+agents are gitignored (personal); decide if they should be team-shared.

## Branch state

- On `redesign-foundation`. **Large uncommitted work in progress** — commit before risky edits.
  - Modified: studio components (DeviceSelector, VideoPreview, VisualEffectsModal), ResilientStudioContext, LiveKitManager, several dashboard pages.
  - New (untracked): landing-page redesign (`components/redesign/`, `app/preview/*` — 12 theme explorations), studio `lobby/`, real-time video FX (`lib/video/ChromaKeyProcessor.ts` + MediaPipe assets), Lottie animations, `grow` reworked.
  - `app/studio/setup/[sessionId]` deleted (replaced by `lobby/`).

## What's real vs. mocked (the honest map)

See `CLAUDE.md` → "Honest build state". Short version: **capture + storage + basic AI = built; the AI clip/social distribution engine = mock UI.** That engine is the product and the biggest open build.

## Next steps (unordered — pick by priority)

- [ ] Decide launch strategy: verify + ship the studio (per `LAUNCH_READINESS.md`), or build the AI engine first. These compete for effort.
- [ ] Consolidate the 12 landing-page theme explorations (`app/preview/*`) into one direction.
- [ ] Commit the uncommitted redesign + video-FX work in logical chunks (Phase 0 of LAUNCH_READINESS — not yet done for this batch).
- [ ] The AI engine has no backend: Clipper (moment detection + scoring), Publisher (posting APIs), Engager. All UI-only today.

## Open decisions (don't re-litigate silently — update here)

- **Naming:** Project→"Studio", Session→"Recording" in UI copy only. DB stays Project/Session. (Decided 2026-06-11.)
- **Accent:** LIME `#C7F000`, not orange. Final. (Decided 2026-06-10.)
- **Recording model:** single-blob; page refresh = data loss, accepted for now. Chunked-survival deferred. (Decided 2026-05-18.)
- **WebRTC:** LiveKit only; simple-peer deleted. (Decided 2026-05-18.)

## Known latent bugs (from restructure, unfixed)

- `chunkUploadController` enqueues `tempRecordingId` but consumer reads `recordingId` → `undefined` at runtime.
- `createRecordingFromUpload` sets `projectId` but not `sessionId` on the Recording.
- Stale REST `POST /api/recordings` (chunk-based) unused by new multipart flow but still present.

## Runbooks

- Local dev boot: `docs/local-dev.md` (Docker: Mongo + Redis + LiveKit; 3 Python services; backend; frontend).
- Launch plan + 13 known reliability issues: `LAUNCH_READINESS.md`.
