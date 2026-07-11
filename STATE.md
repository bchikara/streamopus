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

## Next steps

- [ ] Review `flow-auditor` results (running now) — feature-flow simplicity/correctness for create/live/schedule/join + session-vs-project model.
- [ ] Execute remaining kill-list: delete orphan tokens (`--opus-*`, `--ck-flame`) from globals.css; guard/remove `preview/*`, `/style`, `canvas-poc`; delete dead `Sidebar.tsx`; add Schedule to `DashboardShell` nav; merge `/about-us`; fix `/careers` + `#demo`.
- [ ] Commit scaffolding + blocker fixes (in progress this session).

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
