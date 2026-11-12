# Studio Functional Gaps — what a working recording product has that this doesn't

Companion to `STUDIO_DESIGN_IMPROVEMENTS.md`. That doc covered how the studio *looks and feels* (done). This one covers what it **does**. Audited 2026-07-28 against the code, not the docs.

**The headline:** the studio's capture path works and its UI is now well-designed — which makes the remaining gaps more dangerous, not less, because the product *feels* more capable than it is. Several surfaces are complete-looking UI whose payload is discarded.

---

## S-1. Mid-recording reconnect destroys that participant's footage — CORRECTNESS, not a feature gap

The only item here that loses user data. Everything else is a missing feature.

`LocalRecorder.start()` runs MediaRecorder with **no timeslice** (`LocalRecorder.ts:166-167`, comment says so explicitly). Chunks accumulate in an in-memory array and the Blob is only assembled in `onstop`. Nothing is persisted while recording.

Two distinct failure modes:

1. **Stream goes inactive mid-recording** (LiveKit reconnect swaps the MediaStream). `handleStreamInactive()` (`LocalRecorder.ts:220-225`) calls `stop()`, which routes the partial blob through `onComplete` — and the orchestrator treats `onComplete` as the **final** segment and finalizes the recording on it. So a network blip **silently truncates** the recording at the blip. The recorder then keeps running against dead tracks.
2. **Tab crash / close mid-recording.** `collectedChunks` dies with the page. The *entire* recording is lost, not just a segment.

`LocalRecorder.replaceStream()` exists but deliberately **throws** (`:205-215`) — the comment correctly explains that stopping mid-recording would finalize early, so it refuses rather than corrupt. Nothing calls it, so the throw is a tripwire, not a live bug. But it means nothing replaces the stream on reconnect *at all*.

**What makes this worse than a plain limitation:** the reconnect overlays (D-1…D-5), per-tile connection state (D-19), and `query-recording-state` resync all make the product *feel* resilient. `query-recording-state` only helps if the JS context survived — it cannot resume a recorder that already stopped or a page that reloaded. `activeRecordingMarker` is a breadcrumb for the warning banner; it carries no media.

### S-1 progress

**Step 1 ✅ SHIPPED (`627c4ce67`) — truncation is now LOUD.** The defect remains, but it is no longer invisible, which was the dangerous part. `LocalRecorder` flags truncation *before* calling `stop()` (`onstop` reads the flag when handing off the blob), passes it through `onComplete`, and the orchestrator counts it in `UploadStats`. `RecordingSafetyOverlays` shows a distinct `cue-warn` pill — "Recording saved, but cut short" — and the plain success pill is gated on `truncated === 0`. `stopRecording` also keeps the crash marker on a truncated take, not just a failed upload. Guarded by `frontend/lib/recording/__checks__/truncation-signal.check.mjs`, which includes a wrong-order case so the load-bearing flag-before-stop sequence can't be silently regressed.

**Slices 2, 3, 3b BUILT 2026-11-10 (uncommitted, browser-unverified)** — segmented recorder, segment-aware uploads, take-complete endpoint, take-assembly queue + concat-demuxer stitcher, one Recording per session take. Details, checks and follow-ups in `STATE.md` under "S-1 slices 2 + 3 + 3b BUILT". Slice 1 (timeslice) was deliberately NOT needed for these slices and is deferred to slice 4, where it gets its own runtime proof.

**2026-11-11:** a code review of the uncommitted slices found 10 likely bugs (sync drift because gaps are not padded, lost takes when a new take starts during upload, "saved" shown before assembly finishes, one failed segment losing the whole take, and more). Full list in `STATE.md` → "S-1 review findings". Fix those before committing.

### S-1 fix path — plan reviewed, two of my earlier claims were WRONG

Corrections, verified in code (don't re-derive these):

1. **R2 keys do NOT collide.** I claimed `recording.worker.js:48`'s `participantId_streamType_recordingId` filename would make segments overwrite each other. It wouldn't — `r2Service.ts:80` ignores that filename for keying and uses `uploads/{fileType}/{fileType}_{uuid}.{ext}`. Keys are already unique. What actually collides is `fileName`, which becomes `Recording.name` and `Track.sourceName`, so N segments produce N *identically named* Recordings. **The problem is grouping and identity, not key collision.** (A deterministic key is still worth doing — a uuid key is un-idempotent under retry — but that's quality, not correctness.)
2. **`recordingClientId` already exists and is already indexed** (`MultipartUpload.ts:14,48`), threaded through `InitiateUploadParams` and the GraphQL input, written on every recording upload, and read by nothing. That is the grouping key the whole design needs, already plumbed end to end.
3. The single bug site is **`multipartUploadResolvers.ts:78`** — `finalizeMultipartUpload` unconditionally calls `createRecordingFromUpload`, so every segment finalize mints a Recording. That one call becomes conditional.

**Slices, smallest first** (full plan reviewed 2026-08-05):
- **Slice 1 — timeslice only.** `mediaRecorder.start(5000)`. Believed to be zero behaviour change: `onstop` already concatenates chunks, and concatenating in order should yield a byte-identical WebM. **ATTEMPTED AND DELIBERATELY REVERTED 2026-08-06 — do not re-apply without runtime proof.** The reasoning is sound but unproven, and this line executes on *every* recording, so a wrong assumption corrupts all captures rather than failing loudly. I could not verify it locally: `playwright` isn't a dependency here, and driving system Chrome headlessly via CDP with `--use-fake-device-for-media-stream` recorded **0 chunks** (fake device yields no frames in that config), so the harness proved nothing either way.
  **To actually verify:** run the real app (`npm run dev:https`), record ~15s through the studio with a real camera, download the resulting blob from R2 and `ffprobe` it — expect duration ≈ wall clock, one video + one audio stream, plays to the end, and byte size within a few percent of a pre-change recording of the same length. Check Chrome *and* Safari; the concat-is-identical property is browser behaviour, not spec.
- **Slice 2 — segment lifecycle, frontend only.** `flushSegment`/`buildRecorder`, a `closingSegment: 'rotate' | 'final'` discriminator (this is what makes `replaceStream` safe — a rotation flushes a *non-final* segment so the orchestrator won't finalize), and **two** callbacks: `onSegment` plus an authoritative `onRecordingEnd` that fires exactly once. `isFinal` alone is a race, since segments upload out of order.
- **Slice 3 — backend one-Recording-per-take. This is the slice that fixes the truncation.** New `RecordingSegment` model; unique index on `Recording.tempRecordingId` (reuse it — it already means exactly this; adding `recordingClientId` alongside would create two fields with one meaning); **atomic `findOneAndUpdate` upsert** for `ensureRecording`, because camera and screen segments finalize in parallel and find-then-create just narrows the window; `$addToSet` for `Project.recordings`.
- **Slice 3b — real ffmpeg concat.** Must use the **demuxer** (`-f concat -safe 0 -i list.txt -c copy`), *not* the `concat:` protocol at `ffmpegService.ts:49` — that works for MPEG-TS and silently produces a first-segment-only file for WebM. Highest-risk trap in this work.
- **Slice 4 — IndexedDB. This is the only slice that changes the crash story.**

**Be honest about scope:** slices 1–3b fix truncation (failure mode 1). They give **almost no** crash survival — with no reconnects there is exactly one segment, entirely in memory until `stop()`, so a tab crash is still total loss. Only slice 4 addresses that, and even then loss is bounded by one timeslice rather than zero.

Completeness detection must use a **client-declared expected count plus a contiguity check**, not the stability-polling heuristic in `finalizeRecordingQueue.ts:57-90` — that loop is wrong in both directions (a slow upload looks complete; a fast retry looks incomplete) and its retry cap produces exactly the truncated output we're fixing. Never stitch across a gap: a gapped stitch looks fine and is silently wrong.

Unlocks once done: in-room device switching (S-5), real pause/resume (S-2), overlay burn-in (S-3).

---

## S-2. `pauseRecording` / `resumeRecording` flip a label while tape keeps rolling

`RecordingContext.tsx:227-233`:
```ts
const pauseRecording = useCallback(() => { setRecordingState(RecordingState.PAUSED); }, []);
const resumeRecording = useCallback(() => { setRecordingState(RecordingState.RECORDING); }, []);
```
Neither touches the orchestrator or the MediaRecorder. `LocalRecorder.pause()/resume()` are **real** (`:187-197`) and the state machine declares the transitions — they're just never called.

Nothing in the studio calls these today and there's no pause button, so it isn't user-visible *yet*. But it is a loaded gun: the next person to add a pause button gets a UI that says PAUSED while still recording. There's also no `pause-recording` socket event, so a pause wouldn't propagate to guests.

**Fix:** either wire it through the orchestrator (needs S-1's segment model to represent the gap) or delete the stubs and the state-machine transitions. **Deleting is the honest short-term move** — a function that lies is worse than one that's absent.

---

## S-3. Brand and text overlays: full pickers whose payload is thrown away

`HostView.tsx:431-432`:
```tsx
<BrandSidebar ... onAddElement={() => setShowBrandSidebar(false)} />
<TextSidebar  ... onAddElement={() => setShowTextSidebar(false)} />
```
`BrandSidebar` (logo / sticker / watermark) and `TextSidebar` (text / title / subtitle / lower-third) are complete UIs — tabbed, styled, and now migrated onto `cue/Sheet`. The user picks an element, clicks Add, the sheet closes, and **nothing happens**. No room state, no broadcast, no compositing. Backend has no overlay model or handler.

The recording pipeline can't carry overlays either: the only canvas work in `lib/recording/` is `DualQualityCapture.ts:80-134`, a pure full-frame downscale with no overlay draw step, and neither `Recording` nor `Track` has a field to store overlay state for post-render.

**This is the most misleading surface in the studio** — same class as the "Review 3" button that had no `onClick`. Options, cheapest first: (a) label the sheets "coming soon" and disable Add; (b) render overlays in the room only (local composite, honest that they're not in the export); (c) burn into the recording (needs a compositing step, which pairs naturally with S-1's segment pipeline).

---

## S-4. No keyboard shortcuts at all

Zero studio bindings. Exhaustive grep for `keydown|KeyboardEvent|hotkey` finds only Esc-to-close on two modals, Enter-to-send in chat, Enter-to-join in the lobby, and two any-keydown AudioContext unlock gestures. Mic and camera are click-only (`StudioControlBar.tsx:118-132`).

Missing: **M** (mute), **V** (camera), push-to-talk, leave, and a `?` cheatsheet. Every competitor has these; a host mid-interview reaching for the mouse to mute is a real usability failure, and Maya's persona list already asked for it (`UX_IMPROVEMENT_BACKLOG.md` D-13).

**Cheapest meaningful win in this doc** — pure frontend, no backend, no data risk. ~2-3h including the cheatsheet.

---

## S-5. No in-room device switching

`DeviceSelector` has exactly one consumer: the lobby (`lobby/page.tsx:388-390`). In the room, `StudioControlBar.tsx:134-162` offers a **speaker-only** menu (output routing via `setSinkId`). No camera or mic *input* picker.

`MediaSettingsContext` holds `selectedCamera`/`selectedMicrophone`, but `ResilientStudioContext` never reads them for a switch and `LiveKitManager` never calls `switchActiveDevice` (zero hits). In-room toggles are enable/disable only.

Blocked on S-1: even with a picker, the switch couldn't survive into the recording because `replaceStream` throws.

---

## S-6. Host has no control over guests

- **Mute a guest:** backend handler exists with a host role check (`mediaStateHandlers.ts:6-16`, emits `host-mute-request`). **No frontend emitter, and no listener for `host-mute-request`** — so even if something emitted it, the guest would ignore it. Orphaned both ends.
- **Remove/kick:** doesn't exist anywhere. The only involuntary removal is the disconnect timeout.
- `ParticipantsSidebar` is strictly view-only — name, role, read-only mic/cam icons. No per-row actions.
- `Participant.permissions` (`canShareScreen`, `canChat`, `canUnmuteSelf`, `canEnableVideo`) is written at approval time and **never read or enforced anywhere**.

A host who can't mute a guest with a barking dog has no recourse. Backend is half-built, so this is cheaper than it looks.

---

## S-7. Live layout switching: complete code on both sides that never meets

- `DynamicLayoutRenderer.tsx` — full implementation reading `lib/layoutConfig.ts`, positioning tiles. **Zero importers.**
- `modals/LayoutPanel.tsx` — has an `onSelectLayout` prop. **Zero importers.**
- Backend `update-layout` handler with host role check exists (`mediaStateHandlers.ts:18-26`) and broadcasts `layout-changed`. **Nothing emits it; nothing listens.**
- `HostView.tsx:323` renders `ParticipantGrid` unconditionally. There is no `currentLayout` state in the codebase.

Two orphaned halves. Wiring them is mostly plumbing — the hard parts are already written.

---

## S-8. `lobbyWaitingRoom` toggle controls nothing

Admission itself is **real**: request → host-routed → approve/reject with role checks (`participantHandlers.ts:34-122`), with working UI in `ParticipantsSidebar.tsx:79-110`.

But the *setting* is inert. `lobbyWaitingRoom` lives only in dashboard settings (`settings/types.ts:11`, default `false`), is never sent to the backend, and is never consulted by any join path. `Session.waitingRoomEnabled` exists in the schema and is **never read** — grep finds only the two schema lines. Gating is unconditional and hardcoded, so flipping the toggle changes nothing. Same dishonest-control class as P0-1b.

Also: the pending-request queue is in-memory (`sharedState.ts`), so a backend restart drops all pending requests.

---

## S-9. Smaller gaps

- **Multiple simultaneous screen shares** — single `localScreenStream` slot, single `isScreenSharing` boolean. Screen-share *audio* is genuinely REAL (`LiveKitManager.ts:220-224`) and reaches the recording as its own track.
- **Countdown / pre-roll before record** — missing entirely. Record fires immediately.
- **Separate-track vs composite choice** — always per-participant tracks; no chooser. (Arguably correct for this product.)
- **`chat-delete-message`** — backend handler built, no frontend affordance.
- **`additional-source-*`** — backend handlers fully built and unused; the UI items honestly say "Coming soon".
- **Dead components:** `WaitingRoom.tsx` and `JoinRequestNotification.tsx` have zero importers (the working admission UI lives in `ParticipantsSidebar`). `WaitingRoom` also ships `Session: {id.slice(0,8)}` debug text.

---

## Recommended order

| # | Item | Why here | Size |
|---|---|---|---|
| 1 | **S-2 delete the lying pause stubs** | Minutes, removes a loaded gun before someone wires a button to it | XS |
| 2 | **S-4 keyboard shortcuts + `?` overlay** | Cheapest real user win; frontend-only, no data risk | S–M |
| 3 | **S-3 make overlays honest** | Most misleading surface; option (a) is an afternoon | S |
| 4 | **S-6 host mute + remove** | Backend half-built; real hosting need | M |
| 5 | **S-1 multi-segment recording** | The only data-loss defect, and it unblocks S-5, real S-2, and overlay burn-in | L (6-10h) |
| 6 | **S-7 layouts**, **S-8 waiting-room wiring**, S-9 cleanup | Plumbing two-sided code that already exists | M |

**If shipping to real users matters most, S-1 jumps to the top** — it's the difference between "lost my recording" and everything else on this list, and it's the one gap the polished reconnect UI actively disguises.

_Audited 2026-07-28. Every claim above carries a file:line — verify before acting, code moves._
