# StreamOpus — Launch Readiness Plan

**Status:** Not ready to ship. Read this whole document before writing any code.

**Goal:** Get from "type-check passes" to "real users can record a session end-to-end without hitting a blocker."

**This is not aspirational.** Every item below was found by reading the actual code, not imagined.

---

## The honest baseline

What the user thinks is working: a polished, pixel-perfect, multi-feature creator platform ready for launch.

What is actually working today:
- Frontend type-checks. Backend type-checks. **That is not the same as the app working.**
- LiveKit-based session join is wired but has never been run in this session.
- Recording happy path is wired but has never been run in this session.
- LiveKit server is not running locally and there is no token endpoint validation.
- The 3 Python microservices (TTS, transcription, translation) have not been booted in this session.
- ~190 files modified and 50 untracked — all uncommitted. One bad edit = lost work.
- Zero end-to-end browser verification has happened since the restructure began.

What is known to be broken (not "might be" — known):

**Call-side issues (joining / staying in a session):**
1. Late joiner: state sync is partial. The socket layer delivers `existing-participants` so the UI knows who's in the room, but LiveKit-level video tracks are subscribed via LiveKit's own join flow. If LiveKit timing differs from socket timing, the participant list may show people without their video for a window of time.
2. LiveKit reconnect after network drop: tokens are short-lived. If the reconnect takes longer than the token TTL (default ~10 minutes but can be shorter), reconnect fails silently. There is no token refresh path.
3. Socket.io reconnect and LiveKit reconnect are independent. A network blip can cause socket to recover while LiveKit times out, or vice versa. The UI shows "reconnecting" based only on socket events. LiveKit's `ConnectionStateChanged` is wired but its quality monitoring (`onConnectionQualityChanged`) only updates a flag — no UI fallback when LiveKit fails but socket is fine.
4. Page refresh during a call: the user re-lands on the studio page, which calls `joinSession` again. LiveKit will issue a new participant identity, so the participant appears to leave + rejoin from other participants' POV. There's no "you were here, resume" path — `useSessionRejoin` exists in the codebase but its `RejoinModal` is not mounted anywhere.
5. Host crash / browser close: backend has `host-migration` logic but the frontend handler for it is unclear. If the host disappears, the session may keep running with no host, or guests may be ejected.
6. Mobile background / screen lock: not tested. Browsers aggressively suspend media tracks when the tab is backgrounded on mobile. Both call and recording will likely break.
7. Permission revocation mid-call: if a user goes to browser settings and revokes camera permission mid-call, LiveKit emits a track-ended event but no recovery UI exists.

**Recording-side issues:**
8. Late joiners during an active recording do not start recording on their side. Backend protocol exists (`query-recording-state` → `recording-state-sync`); frontend does not implement it.
9. LiveKit auto-reconnect replaces local tracks. The active `LocalRecorder` keeps pointing at the dead pre-reconnect stream. Recording stalls or corrupts.
10. Page refresh during recording = full loss. The single-blob recording model has no IndexedDB persistence.
11. Tab close mid-upload = orphaned R2 multipart parts and a lost recording. `stop()` does not wait for uploads to finish; no `beforeunload` guard.
12. The backend `createStudioRecording` REST controller still queries a `Chunk` collection that the new multipart upload path does not populate. Recordings may never link to projects via that path.
13. Per-participant blob timestamps come from local `Date.now()`. Server-side stitching offset will drift by however long the socket event takes to propagate.

What is unverified and could be broken:
- Auth flows (signup, signin, email verify, password reset, Google/GitHub OAuth) — all changed in the restructure.
- File uploads (audio/video/image/background) — REST migration not verified at runtime.
- AI voice generation, translation, transcription — depend on Python services none of us have started.
- Project / recording / track / transcript GraphQL queries — refactored, not exercised.
- Editor flow (timeline, tracks, exports).
- All ~80 components for visual polish, dark mode, responsive behavior, empty/error/loading states.

---

## Why "ship tomorrow" is not achievable

The work between current state and "real users won't hit a blocker" is realistically **1-2 weeks** of focused effort, including:

- Recording reliability fixes — ~6 hours actual coding, but no way to verify without running the full stack.
- Runtime smoke test of every flow — half a day if everything works first try, multi-day if it doesn't (likely).
- Bug discovery — there will be more issues than this document lists. There always are.
- UI polish pass — only the user can drive this; we can't see rendered output. Several days of clicking through and fixing.

Recommendation: delay launch, or do a soft-launch to 3-5 friendly users only. Email a real public user base on a broken app and they don't come back.

---

## Phased plan

Each phase has a clear exit gate. **Do not move to the next phase until the gate is met.** No skipping.

### Phase 0 — Stop the bleed (30 min)

Goal: don't lose the work that's been done.

- [ ] Commit the current working tree in 3-4 logical commits:
  1. Backend split (controllers + routes + socket handlers + env validation + rate limiting).
  2. LiveKit migration (frontend lib/streaming + ResilientStudioContext rewrite).
  3. GraphQL→REST migration (per API_DESIGN.md).
  4. Recording orchestrator + LiveKitManager wiring + simple-peer removal.
- [ ] Push to a branch named `restructure-wip` (NOT main).
- [ ] Tag the commit so we can roll back if needed.

**Exit gate:** `git status` is clean; branch pushed to remote.

---

### Phase 1 — Get it running locally (1-3 hours)

Goal: prove the app boots end-to-end. No features yet — just "the server starts, the frontend loads, login works."

- [ ] Start MongoDB, Redis, LiveKit (`docker run livekit/livekit-server --dev`), and the 3 Python services. Document the exact commands in `docs/local-dev.md`.
- [ ] Write `.env.example` for backend and `frontend/.env.local.example` listing every required variable (we already have `config/env.ts`; reflect it here).
- [ ] Start backend: `cd backend && npm run dev`. Confirm it boots without throwing. Hit `GET /health`, expect 200.
- [ ] Start frontend: `cd frontend && npm run dev`. Confirm it loads at https://192.168.1.2:3000.
- [ ] Test signup → email verify → signin flow. Either it works or we fix it before moving on.

**Exit gate:** a brand-new user can sign up, verify email, and sign in. Screenshot or short Loom recording captured by the user.

---

### Phase 2 — Recording happy path verified (2-4 hours)

Goal: one host, one guest, both record, both files appear in the project after stopping.

- [ ] Host creates a session from the dashboard.
- [ ] Guest joins via the invite link.
- [ ] Both video tiles render with audio.
- [ ] Host clicks Start Recording. Confirm in the browser console: no errors, `recordingOrchestrator` starts, `LocalRecorder` instances exist.
- [ ] Guest browser ALSO starts recording (this is wired but never tested). Confirm same.
- [ ] Wait 30 seconds. Host clicks Stop Recording.
- [ ] Confirm both blobs upload to R2 (check Network tab for multipart upload requests, check R2 bucket).
- [ ] Confirm two Recording rows appear in MongoDB linked to the project.
- [ ] Open the project in the dashboard. Both recordings should be visible and playable.

**Expect to find broken things in this phase.** Probably: missing `projectId` link, multipart upload auth issues (the worker uses HTTP-only cookie but the worker is a separate origin context), stitching offset bugs.

**Exit gate:** the happy path above works without manual workarounds. List of bugs found is added to "Known Issues" section below.

---

### Phase 3 — Call reliability (8-12 hours)

The call itself has to be rock-solid before recording reliability matters. A dropped video tile is more visible than a missing recording segment — users notice these immediately.

Each fix below maps to a known broken edge case. Test each in a real browser with throttling / airplane mode before moving on.

#### 3.1 LiveKit token refresh on long reconnect (~1 hour)

LiveKit tokens expire. If a guest is disconnected for longer than the token TTL (set by `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` issuer, default 6h but Room.connect uses it for reconnect grant too), reconnect fails.

- [ ] Backend: `POST /api/livekit/token` already exists. Add `POST /api/livekit/refresh-token` that returns a fresh token for the same identity + room. Reject if user not in the session.
- [ ] Frontend: in `LiveKitManager`, attach a listener for `RoomEvent.SignalReconnecting`. When fired and the room has been disconnected for >30s, fetch a fresh token and call `room.prepareConnection(wsUrl, token)` before reconnect.
- [ ] If reconnect fails after exponential backoff exhausts (LiveKit gives up at retry 15), show a modal: "Connection lost. [Rejoin] / [Leave session]".

**Test:** Join session, open DevTools → Network → Offline. Wait 60 seconds. Restore network. Connection should recover within 10 seconds with all video tiles back.

#### 3.2 Unified connection state (~1.5 hours)

Socket.io and LiveKit reconnects are tracked independently. UI conflates them.

- [ ] In `ResilientStudioContext`, introduce a derived `effectiveConnectionState`: `disconnected` if either socket or LiveKit is down, `reconnecting` if either is reconnecting, `connected` only when both are up.
- [ ] `ReconnectionBanner` should show whichever is down, not just socket.
- [ ] When LiveKit-only fails (socket fine, video gone), show "Reconnecting media…" instead of generic "Reconnecting…".
- [ ] When both fail, show "Reconnecting to studio…" with a manual "Rejoin" button after 30 seconds.

**Test:** Throttle LiveKit's UDP ports (7882) only via OS firewall. Socket stays up. Banner should say "Reconnecting media."

#### 3.3 Page refresh during a call (~2 hours)

User refreshes the page; they expect to rejoin where they were, with the same participant identity from the room's POV.

- [ ] Persist `{ sessionId, userId, userName, role, joinedAt }` in `sessionStorage` (NOT localStorage — sessionStorage clears when tab closes) under key `opus:active-call`.
- [ ] On `useHostSession` mount, before calling `joinSession`, check `sessionStorage`. If active call data exists and `joinedAt` is within the last hour AND the URL `sessionId` matches, skip the setup page and directly rejoin.
- [ ] Pass a stable `participantIdentity` to `LiveKitManager.join({ ..., participantIdentity })` — derive it from `userId + sessionId` so refresh = same identity. Other participants see no leave + rejoin churn.
- [ ] Clear sessionStorage entry on explicit `leaveSession`.

**Test:** Join session as host. Refresh page. Should land back in studio within 3 seconds. Guest's browser should NOT show "host left and rejoined" toast.

#### 3.4 Host disconnect / migration (~2 hours)

If the host's browser dies or they leave without ending the session, what happens?

- [ ] Define the contract: option A — session ends for everyone. Option B — host role migrates to next-most-senior producer/guest. Pick one. **Recommend A for v1** (simpler, no surprises) and document.
- [ ] Backend: on `participant-disconnected` for a host (after a grace period of ~30s to allow refresh), if option A, emit `session-ended` to all and update DB. If option B, pick a new host and emit `host-migrated`.
- [ ] Frontend: handle both events. On `session-ended`, show a modal: "The host ended the session." with redirect to dashboard. On `host-migrated`, update local `role` if it's now this user.
- [ ] Confirm `socket/handlers/participantHandlers.ts` actually has the disconnect-grace-period logic; today it likely just emits `participant-left` immediately.

**Test:** Two browsers — host and guest. Host closes the tab. Guest's UI should show session ended modal within 30s.

#### 3.5 Permission revocation / track-ended recovery (~1 hour)

User goes to browser settings, blocks camera, returns to call.

- [ ] In `LiveKitManager`, listen for `TrackEvent.Muted` and `TrackEvent.Ended` on local tracks.
- [ ] When camera or mic track ends unexpectedly, surface it to the context via a new callback `onLocalTrackEnded(streamType)`.
- [ ] `ResilientStudioContext` shows a toast: "Camera access was revoked. [Re-enable]". On click, attempt `manager.toggleCamera(true)` which will re-request permission.
- [ ] Update `isCameraOn` / `isMicOn` to reflect actual track state, not the user's last button click.

**Test:** Join call. Open browser site permissions, set Camera = Block. Tab should immediately show the revocation toast.

#### 3.6 Mobile background suspension (~2 hours)

iOS Safari and Android Chrome aggressively suspend media in background tabs. Calls drop.

- [ ] Listen to `document.visibilitychange`. When tab hides, log to backend via socket so other participants see "[User] minimized the call" instead of "disconnected".
- [ ] On visibility return, force a LiveKit reconnect if `room.state !== 'connected'`.
- [ ] For audio-only continuation: investigate using `navigator.mediaSession` to keep mic alive in background. iOS Safari requires a foregrounded tab for any media — known limitation. Document it.
- [ ] At minimum, show a banner on mobile: "Keep this tab open during the session — backgrounding may drop your call."

**Test:** Join on mobile. Switch to another app for 30s. Return. Either connection recovers or banner explains the limitation clearly.

**Exit gate:** all 6 scenarios above tested in browser. Bugs found go into "Known issues" with a fix plan.

---

### Phase 4 — Recording reliability (6-10 hours)

Only start this once Phase 3 is passing. Each fix below maps to a known broken edge case.

#### 4.1 Late join sync (~1.5 hours)

When a guest joins a session where `recordingActive = true`, they should immediately start recording from their join point.

- [ ] In `ResilientStudioContext.joinSession`, after LiveKit connect succeeds, emit `query-recording-state` to the socket.
- [ ] Add a `recording-state-sync` socket listener that, if `recordingInProgress === true`, starts the orchestrator using the existing `recordingId` and `recommendedQuality` from the server.
- [ ] Pass `participantJoinTime` (server-issued) into the upload metadata so the backend knows where this participant's blob fits on the global timeline.

**Test:** Host starts recording. New tab opens, guest joins 20 seconds in. Both blobs upload. Backend stitching should place the guest at the 20-second mark, not at 0.

#### 4.2 Reconnection stream replacement (~2 hours)

LiveKit auto-reconnects on network blip. New `MediaStream` arrives; old recorder is recording dead tracks.

- [ ] Add `LocalRecorder.replaceStream(newStream): Promise<void>` that:
  1. Calls `mediaRecorder.requestData()` and awaits the resulting `dataavailable` event (captures partial blob).
  2. Calls `mediaRecorder.stop()` and awaits `stopResolve`.
  3. Hands the partial blob to `onComplete` (it gets uploaded as a segment).
  4. Constructs a new `MediaRecorder` on the new stream and starts it.
- [ ] In `RecordingOrchestrator`, subscribe to `LiveKitManager.onLocalStreamsReady` *after* the initial recording starts. When a new stream arrives, call `recorder.replaceStream(stream)` per stream type.
- [ ] Backend stitching: each recording will now produce **multiple blobs** (one per reconnect segment). `createRecordingFromUpload` needs to handle this — either append to the existing Recording's tracks, or stitch them via FFmpeg.

**Test:** Start recording. Toggle airplane mode for 5 seconds. Turn it back on. Stop recording. Final video should be continuous with at most a brief silent gap at the reconnect point.

#### 4.3 Wait for uploads on stop + beforeunload guard (~1 hour)

Tab close mid-upload currently orphans R2 parts. `stop()` returns before uploads finish.

- [ ] `RecordingOrchestrator.stop()` should resolve only when all workers have emitted `COMPLETE` or `ERROR`. Add a `waitForUploads()` method.
- [ ] Register a `beforeunload` listener in `RecordingProvider` while `isRecording === true` OR any worker is still uploading. Show standard browser confirmation.
- [ ] In `useHostSession`, show a modal: "Uploads in progress — please don't close this tab" until `recordingOrchestrator.getStats()` shows zero `uploading`.

**Test:** Record 10 seconds, click Stop, immediately try to close the tab. Browser should warn. Wait for upload completion modal to clear before closing.

#### 4.4 Persistent recording ID + refresh recovery (~2 hours, weakest fix)

Page refresh during recording = full data loss with the single-blob model. Pure survival requires going back to a chunked-to-IndexedDB model. We're not doing that now. Instead, fail gracefully and warn loudly.

- [ ] On `startRecording`, write `{ recordingId, projectId, sessionId, startTime, participantId }` to `localStorage` under key `opus:active-recording`.
- [ ] On `RecordingProvider` mount, check that key. If present and `startTime` is within the last 6 hours, show a banner: "We detected an interrupted recording from [time]. The audio/video from before the interruption could not be recovered. You can resume recording from this point on."
- [ ] Clear the key on `stopRecording` success.

**Test:** Start recording. Hard-refresh browser. Banner appears. Recording does not auto-resume — user explicitly clicks Resume or Discard.

This is a known limitation, not a fix. Document it. Riverside-class survival requires the chunked model.

#### 4.5 Backend Recording linkage (~1 hour)

`createStudioRecording` REST controller queries an unused `Chunk` collection. The new flow creates Recordings via `createRecordingFromUpload` which is GraphQL-only.

- [ ] Verify `createRecordingFromUpload` properly links the Recording to the right Project and sets `sessionId` (looking at the code: `projectId` is read from `upload.projectId` but `sessionId` is not set on the Recording).
- [ ] Delete or repurpose `POST /api/recordings` if nothing calls it. If something does, fix it.
- [ ] Add `sessionId` to the `MultipartUpload` model and pass it through `initiateMultipartUpload` from the worker, so `createRecordingFromUpload` can populate `Recording.sessionId`.

**Test:** After Phase 2 completes successfully, confirm the MongoDB Recording document has the correct `projectId` AND `sessionId`.

**Exit gate:** all of 4.1–4.5 are tested in browser. Known limitations are documented in this file under "Known Issues."

---

### Phase 5 — Smoke test every feature (1 day)

For each feature below, click through it manually in a browser and write the result.

**Auth:**
- [ ] Signup with new email → verification email arrives → click link → signed in.
- [ ] Sign in with existing account.
- [ ] Forgot password → reset email arrives → reset → sign in with new password.
- [ ] Google OAuth flow.
- [ ] GitHub OAuth flow.
- [ ] Sign out clears session.
- [ ] Delete account works.

**Project & Recording:**
- [ ] Create new project.
- [ ] Open project, see empty state.
- [ ] After Phase 2/3, recordings appear here.
- [ ] Play back a recording.
- [ ] Delete a recording.
- [ ] Move a recording between projects.
- [ ] Generate transcript (requires transcription service).
- [ ] Translate audio track (requires translation service).
- [ ] Generate AI voice (requires TTS service).

**Session lifecycle:**
- [ ] Create scheduled session.
- [ ] Edit session details.
- [ ] Delete session.
- [ ] Send invite. Invitee receives email with link.
- [ ] Invitee clicks link, lands on setup page.
- [ ] Device selection (camera/mic preview) works.
- [ ] Join session.
- [ ] Approve/reject join requests (host).
- [ ] Raise hand, send reaction, screen share, mute participant.

**File upload:**
- [ ] Upload audio file to project.
- [ ] Upload video file to project.
- [ ] Upload image file to project.
- [ ] Upload custom background.

**Editor (probably broken — flag for later):**
- [ ] Open timeline editor.
- [ ] Tracks load with waveforms.
- [ ] Trim, split, delete clips.
- [ ] Export.

Track each result: ✅ works / ⚠️ minor issue / ❌ broken. Items marked ❌ need fixing before launch.

**Exit gate:** every Auth, Project & Recording, Session lifecycle, and File upload item is ✅ or has a documented fix plan. Editor may slip to post-launch.

---

### Phase 6 — UI polish (only you can drive this, multi-day)

I cannot see rendered output. You go through every page and:

- [ ] Verify spacing, alignment, padding match the design.
- [ ] Confirm the brand color (`#FF6600`) is applied consistently to buttons and accents.
- [ ] Background `#0A0A0A`, text white, per global CLAUDE.md preference.
- [ ] Every loading state has a spinner or skeleton.
- [ ] Every empty state has a message and CTA.
- [ ] Every error state shows a usable message, not a stack trace.
- [ ] Mobile viewport (375px) — every page renders without horizontal scroll.
- [ ] Tablet viewport (768px) — layouts adapt.
- [ ] Keyboard accessibility — tab through critical flows.

You screenshot or list problems; I fix them in batches.

**Exit gate:** you say "I'm not embarrassed to send this link to a stranger."

---

### Phase 7 — Soft launch (3-5 friendly users)

Send to people who know it's beta. Watch their sessions (with permission, via session recording tools you trust). Fix what breaks in real-time.

**Exit gate:** 3 consecutive sessions with no critical bugs reported.

---

### Phase 8 — Public launch

Only after Phase 7 passes. Tell the public users.

---

## Known issues (update as we go)

Track every bug found here. Don't keep them in your head.

| ID | Severity | Description | Status |
|----|----------|-------------|--------|
| KI-14 | Blocker | Socket.io handshake auth was cookie-order-dependent: frontend set a client-readable `accessToken` cookie (`AuthContext.tsx`) with the SAME name as the backend's httpOnly `accessToken`; `socketService.ts` matched the *first* `accessToken=` in the header, non-deterministically picking the wrong one → `Authentication required` → socket never connects → `useHostSession` autoJoin gated on `isConnected` never runs → studio hangs silently on "Joining…" with no user-facing error. | **FIXED** (2026-07-20): frontend now passes `auth: { token }` explicitly in the `io()` handshake (`SocketContext.tsx`); backend prefers `handshake.auth.token` over the cookie (`socketService.ts`). Verified via headless E2E: signaling + LiveKit join now succeed. |
| KI-15 | Blocker | LiveKit `--dev` advertised its internal Docker network IP (`172.23.0.2`) as the ICE candidate address; the host browser can't route to it, so the WebRTC peer connection never establishes (`could not establish pc connection`). Signaling over `localhost:7880` works, media doesn't. User-visible symptom: session won't start, full-screen "Reconnecting — Attempting to restore your connection / Attempt N of 10" popup. | **FIXED** (2026-07-20): `docker-compose.dev.yml` livekit now runs `--node-ip 127.0.0.1` and pins RTC UDP to the single mapped port 7882. Verified via E2E: media connects, no popup, recording starts, blob (1.48 MB .webm) lands in R2, Recording+Track docs `status:ready`. |
| KI-16 | Minor | After a recording uploads, the "Saving your recording" pill (`RecordingSafetyOverlays.tsx`) never transitions to "Recording saved" even though the upload + server-side processing cascade complete (Recording `status:ready`, blob in R2). The client-side completion signal (`uploadStats.completed` / upload worker `onComplete` → pill) isn't reaching the UI. | Open. Cosmetic but confusing — user can't tell the recording is safely saved. |

Severity:
- **Blocker:** users cannot use the app
- **Major:** core feature broken or wrong
- **Minor:** annoying but not blocking
- **Polish:** visual or UX nit

---

## Estimates summary

| Phase | Realistic time | Best case | Worst case |
|-------|---------------|-----------|------------|
| 0 — Commit | 30 min | 15 min | 1 hr |
| 1 — Local boot | 2 hr | 1 hr | half day |
| 2 — Happy path | 3 hr | 1 hr | full day |
| 3 — Call reliability | 10 hr | 8 hr | 2 days |
| 4 — Recording reliability | 8 hr | 6 hr | 2 days |
| 5 — Smoke test | 1 day | half day | 3 days |
| 6 — UI polish | 3 days | 1 day | 1 week |
| 7 — Soft launch | 3 days | 1 day | 1 week |
| 8 — Public launch | — | — | — |

**Total realistic: 2–2.5 weeks of focused work.** Anyone telling you faster is lying.

---

## Decision log

Use this section to record what was decided and why, so future sessions don't re-litigate.

- **2026-05-18:** Decision to keep single-blob recording model for now and accept refresh = data loss. Chunked model survival was deferred until Phase 8+. Why: chunked model is multi-day work and we need to get to a working happy path first.
- **2026-05-18:** Simple-peer deleted, LiveKit is the only WebRTC runtime. Why: two parallel systems was unmaintainable and simple-peer path was never reachable in practice.
- **2026-05-18:** GraphQL kept for project/transcript/recording-fragment queries; everything else moved to REST per API_DESIGN.md. Why: GraphQL is right for nested reads, wrong for CRUD and uploads.

---

## How to use this document

1. Don't work multiple phases in parallel. The exit gate of one is the foundation of the next.
2. When a bug is found, log it in "Known issues" immediately — even if you're going to fix it in the next 30 seconds.
3. Update "Decision log" when you choose between options. Future sessions read this.
4. If we discover a problem this doc didn't anticipate, add it to the relevant phase before fixing it. Future you will thank present you.
