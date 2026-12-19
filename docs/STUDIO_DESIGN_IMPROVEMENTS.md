# Studio Design Improvements — the overlay/feedback layer

Design-quality backlog for the **live studio's transient-state UI**: the overlays, modals, banners, and meters that appear while something is happening (connecting, reconnecting, recording, uploading, failing). This is the layer the user called out as "not good at all."

Scope note: this doc is about the *feedback layer*, not the room layout. Room layout polish already landed (`616b5c014`). Everything here is grounded in the current code — file + line refs inline. Written 2026-07-26.

**Progress:** ✅ **shipped** — reconnect ladder (D-1 → D-5) · analyser (D-6 → D-8) · per-tile connection state (D-19) · join/loading skeleton (D-9) · z-index ladder (D-11) · duplicate/orphan overlay deletion (D-13) · native-dialog + emoji purge (D-15) · reduced-motion (D-16) · focus traps/a11y (D-17) · destructive-confirm redesign (part of D-18). tsc clean, eslint 0 errors throughout.

**✅ D-12 complete** — every overlay shell in the studio is on the shared primitives (`cue/Modal`, `Sheet`, `StatusPill`, `ConfirmDialog`, `overlay.ts`), so Esc, focus trap, focus restore, scroll lock, reduced motion and the z-index ladder are defined once. 14 files migrated. Three files still contain `fixed inset-0` and all three are correct: `CleanStudioSettingsPanel`'s internal dropdown catchers, `ErrorRecoveryModal` (already compliant), and `ReconnectingOverlay`'s deliberately non-dismissable terminal dialog.

**✅ D-14 complete** — and it was three bugs, not one. (1) `checkAllComplete` cleared `active` *before* emitting, so the final stats event was computed from an empty map (`completed:0`, `totalSize:0`) and the pill's `completed > 0` gate could never fire. (2) `onError` never re-checked for all-done, so a failure on the **last** outstanding track left the run permanently unsettled — pill stuck indefinitely. (3) `waitForUploads()` resolves on *settled* (uploaded **or** failed, per its own doc) but `stopRecording` treated it as success and cleared the crash marker unconditionally, destroying the only durable record that footage never reached R2. Failed uploads now get their own persistent `role="alert"` pill instead of the pill silently vanishing — a failure previously looked identical to a success. Verified by replaying the settle path against a harness mirroring the real class: 11 assertions pass, and reverting to the old ordering fails 4.

**✅ D-18 complete** — `UploadControls`, `StorageEstimate`, `RecordingQualitySelector` swept off `bg-[#2a2d45]` (cold blue-grey against warm-black surfaces — the actual source of the clash), `bg-[#1E1C1A]` (that IS `cue-raised`, just spelled as hex), a `#8b5cf6` purple toggle, and their traffic-light status colors.

**◐ D-10 — the high-stakes half is done, the rest is logged.** A motion audit found the D-12 migration wasn't fully landing: `cue/Modal` and `cue/Sheet` animate correctly, but `HostView` mounted **seven** of them behind a second `{showX && ...}` gate that unmounts the `AnimatePresence` before `exit` can run — so they faded in and hard-cut out. Fixed, plus the two largest hard cuts: `RecordingIndicator` (the top-center "am I recording?" pill — the most important state signal in the room) and `Teleprompter` (full-screen scrim). See `cc75614cf`.

**Two patterns worth knowing, since they'll recur:**
1. An outer `{flag && <Modal isOpen={flag}/>}` silently defeats the modal's own exit animation. Mount unconditionally; let `isOpen` drive it.
2. Clearing the *data* a modal renders (`setCurrentError(null)`) unmounts it just as effectively as the flag. Defer teardown past the exit duration (`MODAL_EXIT_MS`).

**Remaining D-10 (low stakes, in-panel, safe to batch):** hard cuts on `RecordingQualityIndicator`, `RecordingSettingsPanel`'s locked-settings banner, `LiveStreamPanel`'s error banner, `UploadQueuePanel` / `RecordingUploadSidebar` / `UploadControls` / `StorageEstimate` status rows, `SourceAudioControls`' CLIP↔Processing badge swap, several empty states (`AudioMixerPanel`, `MediaTrackList`, `ChatSidebar`), the `VideoTile`/`VideoPreview` camera-off↔live swap, the lobby name-validation message, and the loading→studio handoff at `app/studio/[sessionId]/page.tsx`. Also: `ChatSidebar`'s typing indicator is enter-only (no `exit`, not inside `AnimatePresence`), and `JoinRequestNotification`'s `if (requests.length === 0) return null` sits *above* its `AnimatePresence`, so dismissing the **last** request hard-cuts while any other animates out.

**Every shipped surface names its reference product in a header comment** (`design-inspiration` skill, mandatory before any UI work) so the reasoning survives and nobody "simplifies" a pattern back into a modal.

---

## The diagnosis (why it feels like a POC)

The room itself was polished, but the **things that appear on top of it** were never designed as a system. Three structural causes, in order of impact:

**1. There is no shared overlay primitive in the studio.** `components/cue/Modal.tsx` exists and is good — Esc-to-close, backdrop click, Framer Motion enter/exit, `Panel` surface, `font-display` title, a11y-labelled close button. **21 studio overlays ignore it** and hand-roll `fixed inset-0` instead:

```
components/studio/ReconnectingOverlay.tsx        components/studio/modals/EndSessionModal.tsx
components/studio/RejoinModal.tsx                components/studio/modals/ErrorRecoveryModal.tsx
components/studio/PermissionModal.tsx            components/studio/modals/InvitePeopleModal.tsx
components/studio/VisualEffectsModal.tsx         components/studio/modals/LiveStreamPanel.tsx
components/studio/ChatSidebar.tsx                components/studio/modals/AddSourceModal.tsx
components/studio/ParticipantsSidebar.tsx        components/studio/modals/AllSettingsModal.tsx
components/studio/canvas/AnnouncementModal.tsx   components/studio/modals/RecordingSettingsModal.tsx
components/studio/sidebars/{Brand,Media,Text}Sidebar.tsx
components/studio/modals/{Clean,Enhanced,}StudioSettingsPanel.tsx
components/studio/modals/RecordingAnalyticsModal.tsx
```

Consequence: every overlay has its own z-index, own backdrop opacity, own radius, own padding, own (or missing) enter animation, own (or missing) Esc handling. They cannot look like one product because nothing makes them.

**2. Status color is off-system.** `cue-danger` / `cue-warn` / `cue-success` / `cue-info` are real, wired Tailwind tokens (`tailwind.config.ts:94-98`) tuned for the warm-dark theme. The studio largely ignores them and uses stock Tailwind, which is cold-blue-grey-based and clashes with the `#0B0A0A` warm-black surfaces:

| File | Line | Issue |
|---|---|---|
| `ReconnectionBanner.tsx` | 29, 41, 48 | `bg-yellow-500`, `bg-orange-500`, `bg-red-500` — full-bleed saturated bars |
| `AudioMeter.tsx` | 17-19 | `bg-red-500` / `bg-yellow-500` / `bg-green-500` — stock traffic-light |
| `StorageEstimate.tsx` | 180-210 | red/yellow-500 |
| `UploadControls.tsx` | 90, 182, 273, 288 | yellow/red-500 tints |
| `RecordingIndicator.tsx` | 50, 60-61 | yellow-600, red-500 |
| `ParticipantList.tsx` | 74 | yellow-500 dot |
| `AudioMixerPanel.tsx` | 280 | red-500 |
| `ReconnectingOverlay.tsx` | 86 | `bg-red-500` — in a file that otherwise correctly uses `cue-danger` |

**3. Dead purple is still in the audio components.** The `opus-purple` retheme swept the studio but missed `components/audio/`:
`SimpleAudioWaveform.tsx:17` (`rgba(168,85,247,0.6)`), `StaticWaveform.tsx:23-24`, `AudioWaveform.tsx:21` + `:120` (`bg-purple-500/30`). Purple is from an abandoned theme and appears nowhere else.

---

## P0 — the reconnecting experience (what the user flagged)

### D-1. ✅ THREE reconnect UIs, two of which fire simultaneously — CRITICAL, and it's the actual complaint

1. `ReconnectingOverlay` — mounted `components/studio/views/HostView.tsx:462`
2. `ReconnectionBanner` — mounted `app/studio/[sessionId]/ResilientSessionWrapper.tsx:25`
3. A **third, dead** lime bar inline at `HostView.tsx:295-300` — dead twice over: `style={{ display: 'none' }}` *and* gated on the inverted condition `!session.isReconnecting`.

Since `GuestView` and `ProducerView` both just render `<HostView>`, this hits **every role**.

(1) and (2) read different state sources (`HostView`'s `isReconnecting`/`reconnectAttempt` vs. `useConnectionMonitor()`), so during a real reconnect the user gets a **saturated yellow bar pinned to the top of the screen** *and* **a full-screen black-90% modal with an 80px spinner ring and a progress bar** — two visual languages describing one event, with two attempt counters that can disagree.

The yellow banner is the ugliest object in the product: `bg-yellow-500 text-white` full-bleed, `shadow-lg`, a bare CSS-border spinner, and **an emoji** (`⚠️`, line 42) which violates the no-emoji standard outright. Zero `cue-*` tokens in the entire file.

**Fix:** delete `ReconnectionBanner.tsx` + unmount from `ResilientSessionWrapper`; delete the dead `HostView.tsx:295-300` block; make `ReconnectingOverlay` the single connection-state surface.

Related orphan: `components/studio/RejoinModal.tsx` has **no consumer** and carries emoji status strings (`'🟢 Active'`, `'🟡 Waiting'`, lines 120-121). Delete or wire it.

### D-2. ✅ Reconnecting should not be a full-screen blocking modal

Even alone, the overlay is wrong in kind. `bg-black/90` + a centered card **hides the room** — the user loses sight of their guests and the recording indicator at the exact moment they're anxious about them. It reads as a fatal error, but a reconnect at attempt 1 of 10 is routine and usually resolves in under two seconds.

Compare Meet/Zoom/Riverside: a **compact, non-blocking pill** near the top, room still visible, escalating to something heavier only on actual failure.

**Fix — escalation ladder, not one modal:**
1. **Attempts 1-2 (~first 3s):** nothing, or a subtle lime pulse on the existing `ConnectionIndicator`. Most reconnects resolve here; showing a modal for them is what makes the app feel fragile.
2. **Attempts 3+:** compact pill, top-center, `bg-cue-overlay/95 backdrop-blur border border-cue-warn/30`, small inline spinner + "Reconnecting…". Non-blocking, room visible, `pointer-events-none` except a "Leave" affordance.
3. **Terminal failure only:** the full-screen treatment — and *that* is where "Connection Failed", the troubleshooting tips, and Reload/Leave belong. This state already exists in the overlay (`isLastAttempt`, lines 51-59, 132-145) and is decent; it's just currently reached through a modal that was already blocking the view for 10 attempts.

### D-3. ✅ Kill the attempt counter as primary text

"Attempt 4 of 10" + a percentage progress bar (`ReconnectingOverlay.tsx:76-91`) exposes retry-loop internals as if they were progress. The bar **fills up as things get worse** — at 100% you have failed, which is the inverse of what a progress bar means everywhere else. It also implies a 10-attempt wait is expected.

**Fix:** drop the bar and the percentage. Lead with plain state ("Reconnecting…"), demote the count to a `text-cue-faint` sub-line that only appears after attempt 3.

### D-4. ✅ `reason` is hardcoded and redundant

`HostView.tsx:466` passes `reason="Connection lost. Attempting to reconnect..."` — which restates the title and description already on the card. It renders as a third box of the same sentence.

**Fix:** pass the real cause when known (network offline vs. server drop vs. ICE failure — `LiveKitManager` has this), otherwise omit. Never restate the title.

### D-5. ✅ No animation on enter/exit

The overlay is a bare `if (!isVisible) return null` (line 39) — it **snaps** in and out. A full-screen black layer appearing instantly on a frame boundary is the single biggest "this is a POC" tell. `cue/Modal.tsx:30-45` already has the correct spring (`[0.23, 1, 0.32, 1]`, 0.25s).

Also: the hand-rolled `setInterval` dot animation (lines 26-37) re-renders the whole overlay twice a second to animate three periods of text.

**Fix:** adopt `AnimatePresence`; delete the dots interval.

---

## P0 — the analyser / audio-meter layer (called out: "tones more things on that analyser")

### D-6. ✅ `SimpleAudioWaveform` draws fake data on failure — a lying meter

`SimpleAudioWaveform.tsx:114-127`: when the audio graph fails to initialize, the `catch` block draws **`Math.random()` bars**. A mic meter that shows fake activity when it is broken is the worst possible failure mode for a recording product — it actively tells the user their audio is fine when the analyser is dead. Same trust class as the P0-1 fake-dashboard-data problem, and it's inside the one component whose entire job is to prove the mic works.

**Fix:** on failure render an explicit dead/empty state (flat baseline + "Can't read audio levels") and log. Never synthesize signal.

### D-7. Three unreconciled audio-visualization components, none on-system

`components/audio/SimpleAudioWaveform.tsx`, `AudioWaveform.tsx`, `StaticWaveform.tsx` — all purple-defaulted, all separately implemented, plus `components/studio/AudioMeter.tsx` (stock traffic-light segments) and a **fourth**, better implementation inline in the lobby (`app/studio/[sessionId]/lobby/page.tsx:31-78` — `MicBars` + a proper smoothed `getByteTimeDomainData` analyser with `smoothingTimeConstant`, min-height at rest, cleanup on stream change).

The lobby one is the good one. It should be the only one.

**Fix:** extract the lobby's analyser hook + `MicBars` into a shared `components/cue/AudioLevel.tsx` (variants: `bars` | `meter` | `waveform`), retheme to lime with `cue-warn`/`cue-danger` only for genuine clip/peak, and delete the other three once call sites move.

### D-8. ✅ Meter has no peak/clip semantics

`AudioMeter.tsx:15-20` colors segments by *position in the bar*, not by actual signal — so the red segments are red whenever the level is high enough to reach them, regardless of whether the input is truly clipping. There's no peak-hold, no clip latch. For a product whose value proposition is audio quality, the meter should tell the user "you are clipping, back off the gain" and hold that indication long enough to be seen.

**Fix:** true dBFS mapping, peak-hold indicator, clip latch (~1.5s) in `cue-danger`, normal range in `cue-lime`.

---

## P0 — per-tile connection state ✅ SHIPPED (Discord / FaceTime)

### D-19. ✅ Camera-tile reconnect: in-place, not room-level

**References → pattern:** Discord (state lives on the affected avatar/tile, never over the whole call → one bad link never reads as "the call is broken") · FaceTime (freeze the last good frame and merely *dim* it — the frozen frame **is** the signal; calm, no error chrome) · Meet (escalate with duration — a sub-second blip gets no UI, because flashing chrome on every renegotiation is what makes a call feel unstable).

**What was wrong:** `VideoTile` had two overlays that each covered the tile with `bg-cue-bg/95` / `bg-black/70 backdrop-blur` — throwing away the most informative pixels on screen (the frozen frame) and reading as a crash. Both hard-cut in. Neither had a resolved state. Line 85 also shipped `'No stream - check console (F12)'` to users.

**Built** — `components/studio/TileConnectionState.tsx`, the ladder:
`connected` (nothing) → `weak` (corner badge only; never dim a working stream) → `connecting`/`reconnecting` (dim to `bg-cue-bg/45` + frozen frame visible + compact `cue-warn` pill, only after **1.5s**) → `restored` ("Back", `cue-success`, ~1.2s — and only if a drop was actually shown, so silent blips produce no pointless flash) → `lost` (`cue-danger` pill naming the person).

Deliberately absent: attempt counters, error codes, progress bars, and anything red for a routine reconnect. The reference + reasoning is in the file's header comment so it survives a future "simplification".

**Bug found and fixed while wiring it** — `ResilientStudioContext.tsx:279` discarded the participant id (`_pid`) and wrote **every** participant's quality into the single room-level `connectionQuality`. One guest's poor link therefore reported as *the host's own* connection quality. Now per-participant quality lands on the participant (new `connectionQuality` field on `StudioParticipant`, forwarded through `ParticipantGrid` → `VideoTile`), and only the local user's quality drives the room indicator.

Division of labour, now clean: `TileConnectionState` = *someone else* dropped; `ReconnectingOverlay` (D-1…D-5) = *you* dropped. No overlap.

---

## P0 — the join/loading moment (every user waits on this; it is the least-designed screen)

### D-9. ✅ Six copy-pasted bare spinners, and one says "Determining your role…"

The entire join path is un-designed hard-cut spinners:

| Location | Copy |
|---|---|
| `HostView.tsx:242-252` | "Joining studio…" — bare `Loader2`, no motion, no progress, no skeleton |
| `app/studio/[sessionId]/page.tsx:139-172` | **three** near-identical `border-4 border-cue-lime border-t-transparent animate-spin` divs: "Loading studio…", "Redirecting to login…", **"Determining your role…"** |
| `lobby/page.tsx:265-274` | "Preparing the green room…" — same pattern, but good brand voice |

"Determining your role…" is developer-facing language shipped to end users. And this is the moment where the KI-14 socket hang used to strand people on "Joining…" forever — the one screen that most needs to communicate progress has the least design in it.

**Fix:** one `<StudioLoading label>` component with the lobby's copy voice, a real skeleton of the room it's loading into (not a spinner), Framer fade-in, and a slow-path escalation ("still connecting…" after ~5s) so a stall is legible instead of silent.

**SHIPPED** — `components/studio/StudioLoading.tsx`. **References → pattern:** Linear (skeleton of the layout you're entering, never a centered spinner — the eye knows where content lands, so perceived wait drops) · Loom (the destination's chrome arrives before the media, so joining reads as the room *assembling*) · Vercel (a long step escalates into an explanatory line — a stall the user can't see is what erodes trust, and this route hung silently forever on the KI-14 socket bug).

Two variants because a mismatched skeleton is worse than none: `room` (navbar + 2-tile grid + control bar silhouette) and `lobby` (preview beside the join panel, mirroring the real 2-column grid; no control-bar skeleton, since claiming one there would be a false promise). Staggered pulse so the page breathes as one surface. `slowHint` after 6s. All five studio spinners replaced; **"Determining your role…" deleted** (the effect always falls through to `'guest'`, so it was an unreachable branch anyway). Left alone deliberately: `app/join/[token]/page.tsx:79` — a small inline spinner inside an already-rendered branded card, which is correct.

### D-11 detail — the ladder that shipped

`app/globals.css` now declares one ladder by **role**: `--z-panel:50` · `--z-ambient:60` (reconnect pill) · `--z-assurance:70` (upload/save pills) · `--z-dialog:80` · `--z-toast:90` (above dialogs, so an action taken in a modal can still confirm) · `--z-delight:100` · `--z-blocker:110` (reserved).

Two genuine collisions fixed, not just renumbered:
1. `ToastContext` (`zIndex:9999`) and `RecordingSafetyOverlays` (`z-[70]`) both pinned to `bottom-4 right-4` — they physically overlapped. **Toasts moved to bottom-center** (the bottom-right corner belongs to recording assurance) with the slide direction corrected from `x:100` to `y`, plus `role="region"`/`aria-live`.
2. `FloatingEmoji` used `zIndex: 9999 + index` while being `position:absolute` inside a tile — meaningless inflation in a local stacking context; now `10 + index`.

`AnnouncementModal` (`z-[200]`) and `cue/Modal` (`z-50`) both moved onto `--z-dialog`.

### D-10. Motion is inconsistent by surface, not by intent — and it's backwards

The lobby, `ToastContext`, `PermissionModal`, `VisualEffectsModal`, and `RecordingSafetyOverlays` all use Framer Motion properly. **Every connection / error / loading surface hard-cuts:** `ReconnectingOverlay`, `ErrorRecoveryModal`, `ConnectionIndicator` tooltip, `AnnouncementModal`, all six spinners above.

The exact moments where the user is anxious are the ones with no polish. That inversion *is* the "feels like a POC" feeling — fix the anxious surfaces first.

### D-11. ✅ z-index collision at 9999

`ReconnectingOverlay` uses `z-[9999]` (line 45) and `ToastContext.tsx:117` uses an inline `style={{ zIndex: 9999 }}` — so a toast and the reconnect overlay are undefined-order siblings. Meanwhile `cue/Modal` is `z-50`, `ReconnectionBanner` `z-50`, `AnnouncementModal` `z-[200]`. All arbitrary. Needs one declared ladder (see D-12).

---

## P1 — the rest of the transient-state layer

### D-12. ✅ Consolidate every studio overlay onto `cue/Modal` + declare the z-index ladder

**Primitives built** (`components/cue/`, all exported from `index.ts`):
- `overlay.ts` — `useOverlayBehavior` (Esc, focus trap, focus restore, scroll lock) + `useOverlayMotion` (reduced-motion-aware variants) + `CUE_EASE`. **This is what closes D-16 and D-17 for every consumer at once** — the previous state was that exactly 1 of 19 overlays had Esc, and *zero* had a focus trap or `aria-modal`, so an open dialog wasn't really modal for keyboard/SR users.
- `Modal.tsx` — upgraded to use the above; gained `description` (wired to `aria-describedby`) and `role="alertdialog"` for destructive/error cases.
- `Sheet.tsx` — edge-anchored panel. **Non-modal by default on purpose:** these are *reference* surfaces (chat, participants, brand/media/text) you keep working behind, and trapping focus in a chat panel would strand keyboard users away from the call controls. `modal` opt-in for the rare blocking sheet.
- `StatusPill.tsx` — the non-blocking transient, extracted after the same pill was hand-written three times (reconnect, per-tile state, recording assurance).
- `ConfirmDialog.tsx` — `useConfirm()`, a designed replacement for `window.confirm` with confirm-like ergonomics (`if (await confirm({...}))`) so call sites stay one-liners.

**Migrated so far:** `ParticipantsSidebar` → `Sheet` (also dropped a `bg-black/30` backdrop that dimmed the room just to read a participant list, and replaced an inline SVG close with a labelled lucide button) · `EndSessionModal` → `Modal` · `ReconnectingOverlay`'s pill → `StatusPill`.

**Audit findings for the remaining work** (from a full sweep of every `fixed inset-0` under `components/studio/`):
- **Split is 6 easy Modal swaps / 7 Sheet swaps / 3 genuine leaves.**
- Live sheets to migrate: `ChatSidebar` (742 lines), `Brand/Media/TextSidebar`, `LiveStreamPanel`, `CleanStudioSettingsPanel`.
- Live modals to migrate: `PermissionModal`, `VisualEffectsModal`, `InvitePeopleModal`, `RecordingSettingsModal`, `RecordingAnalyticsModal`. (`ErrorRecoveryModal` is already compliant — low priority.)
- **`CleanStudioSettingsPanel` is the one tricky migration:** it nests three `fixed inset-0 z-40` click-catchers for custom dropdowns *inside* its own `z-50` panel. Swapping the shell to `Sheet` requires re-basing those above the Sheet's panel z, or converting them to a popover primitive — otherwise the dropdowns become unclickable.
- **Leave hand-rolled, with reasons:** `AllSettingsModal` (`max-w-5xl h-[85vh]` split nav+content — `Modal`'s `Panel p-6` + title row fight it; token-ize its z-index instead), `ReconnectingOverlay`'s terminal dialog (must NOT be dismissable — Esc/backdrop/close would drop the user into a dead room), `ErrorRecoveryModal` (already has motion, Esc, aria, labelled close).
- **Three live modals can't be dismissed at all** — `RecordingSettingsModal:94` and `RecordingAnalyticsModal:161` put scrim styling on the flex container with no `onClick`, and had no Esc either, so the only exit is the footer/X. Migration fixes both paths for free.
- **`--z-sheet` is worth adding**: sheets consistently layer a `z-40` scrim under a `z-50` panel, a pairing the current ladder has no rung for.

### Original note
Migrate the 21 hand-rolled overlays. Where `cue/Modal` isn't the right shape, add two siblings to the same file so all three share tokens, motion, and z-index:
- `Modal` — centered dialog (exists)
- `Sheet` — the right-side sidebars (Chat, Participants, Brand, Media, Text)
- `StatusPill` — non-blocking top-center transient (reconnecting, saving, uploading) — this is what D-2 needs

Then define **one z-index ladder** in `globals.css` and delete every arbitrary `z-[9999]` / inline `zIndex` (see D-11).

### D-13. ✅ Delete the duplicate settings panels
`CleanStudioSettingsPanel`, `EnhancedStudioSettingsPanel`, `StudioSettingsPanel`, `AllSettingsModal` — four overlapping surfaces; the sweep found the two `*SettingsPanel` variants appear **orphaned** while `CleanStudioSettingsPanel` is the mounted one. "Clean" and "Enhanced" as names are the smell. Verify mounts from `HostView.tsx:424-500`, delete the rest.

### D-14. ✅ "Recording saved" pill never confirms
Known loose end from P0-3 (`STATE.md:49`): the upload completes server-side but the pill stays "Saving your recording — N%". The user is left believing the save may have failed. Wire the completion signal (`uploadStats.completed` / worker `onComplete`) and add a settled "Recorded safely" state that dismisses itself. Note `RecordingSafetyOverlays.tsx` is otherwise the **best** transient surface in the studio (`aria-live`, `role="status"`, per-state accents) — use it as the reference for D-2's pill.

### D-15. ✅ Emoji-as-icon, native dialogs, stray debug text
- `ErrorRecoveryModal.tsx` — `💡` (64), `📋` (109), `✓` (123); also has no motion at all.
- `RejoinModal.tsx` — `🟢`/`🟡` (120-121).
- `ReconnectionBanner.tsx` — `⚠️` (42).
- `WaitingRoom.tsx:111-113` ships `Session: {sessionId.slice(0,8)}...` to users — debug artifact. (Also unmounted; left in place because a `lobbyWaitingRoom` setting exists in `app/dashboard/settings/`, so wiring it is a product call.)
- `EndSessionModal.tsx:71` has an unescaped `You're`.

Replace with lucide icons; delete debug strings.

**Still open** (found during the D-15 sweep, deliberately not fixed in this pass):
- `components/studio/canvas/FrameManager.tsx:256` — `💡` emoji.
- `components/studio/sidebars/MediaSidebar.tsx:140,249` — `⚠️` emoji **inside raw `window.alert()` calls**. A native browser alert in the middle of a live studio is the most POC-looking interruption possible, and it blocks the JS thread during a stream. The app already has `ToastContext` and `cue/Modal` — route these through one of them. Worth its own item.

### D-16. ✅ `prefers-reduced-motion` unhandled in the studio
Framer Motion is everywhere and this pass adds more. `cue/Modal`'s doc comment claims reduced-motion safety but the code never checks the query. Ties to backlog item F-20. Also audit always-on loops: `JoinRequestNotification.tsx:39` has a permanent `animate-pulse` gradient sweep that will feel nagging.

### D-17. ✅ Focus traps and a11y on overlays
Hand-rolled overlays have no focus trap, no `role="dialog"`, no `aria-modal`, and mostly no labelled close button. `ToastContext` has no `aria-live` region. Solved once, for free, by D-12.

### D-18. Retheme the deferred + drifted files
`DeviceSelector`, `VideoPreview`, `VisualEffectsModal` — deferred in `STATE.md:61`. The sweep reports `DeviceSelector` and `VisualEffectsModal` are actually already good (tokenized, animated); re-verify before spending time. The real drift is `EndSessionModal.tsx` (every red is raw Tailwind: `bg-red-600/10`, `text-red-400/300/200`, `bg-red-600 hover:bg-red-700`, plus `text-white` and `rounded-lg` instead of `text-cue-text`/`rounded-cue`).

---

## Suggested order

| Step | Items | Why first | Size |
|---|---|---|---|
| 1 | **D-1 → D-5** | The reported complaint. Delete the yellow banner + the dead third bar, rebuild reconnect as a non-blocking escalation ladder. Self-contained, immediately visible. | S–M |
| 2 | **D-6, D-7, D-8** | The analyser. D-6 is a trust bug, not just design — fake `Math.random()` signal in a mic meter. | M |
| 3 | **D-9, D-10, D-11** | The join/loading moment + the motion inversion. Highest-traffic screen in the product. | M |
| 4 | **D-12** (D-16, D-17 ride along) | The primitive. Prevents the inconsistency from returning and pays off every later overlay. | M–L |
| 5 | **D-13 → D-15, D-18** | Cleanup, dead-code deletion, and the P0-3 loose end. | M |

Steps 1–3 are what the user actually asked for. Step 4 is what stops it regressing.

Status-color normalization (cause 2) and purple removal (cause 3) are mechanical — sweep them inside whichever step touches each file rather than as a separate pass.

**Reference surfaces** (match these, don't reinvent): `app/studio/[sessionId]/lobby/page.tsx` (best audio UI + copy voice), `components/studio/RecordingSafetyOverlays.tsx` (best transient/pill), `components/cue/Modal.tsx` (motion + a11y baseline), `components/studio/PermissionModal.tsx` and `VisualEffectsModal.tsx` (best modals).

---

## Recording notice for everyone (2026-12-18, owner: "like Teams does")

- **Reference: Microsoft Teams** (banner "Recording has started. By attending this meeting, you agree to being included." with a privacy link, stays until closed, shown to late joiners, red indicator, "X started recording" in the chat); **Google Meet** for the short "Recording stopped". **Rejected: Zoom's blocking consent dialog** (stops the call for a routine event).
- One banner (`components/studio/notice/RecordingNotice.tsx`, words per role and place in `lib/studio/recordingNotice.ts`): host, producer, guest on stage, guest backstage, meeting attendee, view-only audience. Driven by the server's state (recording-started / recording-state-sync / recording-stopped, the meeting room's `recording`, the watch page's `audience:recording`), so arrivals and reloads see it. Waits its turn behind the consent prompt and the meeting's join card. Red indicator stays in the top bar (backstage now reads "Recording on stage · you're not recorded"); the waiting room says "This meeting is being recorded".
- The chat line is saved by the server (`backend/src/services/recordingAnnounce.ts`, ChatMessage type `system`), so it is in the history for late joiners.

## Just a call (2026-12-18, tracker mtg-plain-call, docs/proposals/mtg-plain-call.md)

- **References: Google Meet** "Take notes for me", **Zoom** AI Companion summary and **Teams** "Record and transcribe automatically": all off by default, the switch beside the meeting (schedule form, the call's top bar), only hosts turn it on, and everyone is told when it starts. **Rejected: Zoom's accept-or-leave consent dialog** (blocks the call for a routine event).
- Home's meeting key has "Just a call / With notes" (remembered per device); the command menu has "Start a call" and "Start a meeting with notes"; booking has "Notes: Off / On". In a plain call there is no chip, no join card, no Transcript/Assistant tab and no "Transcribed" switch; the host and producers get "Turn on notes" in the top bar (no confirm: not destructive). Turning it on opens the existing join card for everyone, shows the chip and writes "<name> turned on notes" in the chat.

## Live code and 3D sources (2026-12-19, tracker live-presentation-misc)

- **References:** Carbon / ray.so code cards (one calm panel, language, theme, size, line focus that dims the rest), **VS Code Live Share "follow"** and **Figma spotlight** (one person drives, everyone sees exactly that view), **Sketchfab / Google model-viewer** (drag to orbit, scroll to zoom, a turntable that resumes from where you let go), **StreamYard / Riverside** slide controls (presentation controls live on the stage, not in a side panel). OBS has neither source: creators screen-share an editor or a 3D viewer, which a guest cannot follow and a stream renders as a blurry window.
- Adopted: pills at the stage's bottom left open a docked, non-modal desk (the program stays visible); "Live for everyone" status, red text only when a change was refused or lost; pointing at lines lifts them (lime bar and tint) and dims the rest; the stream follows the presenter's camera with a glide, auto-rotate anchored in server time. **Rejected:** a full-screen code editor modal (hides the program while typing), per-viewer orbit (the stream and guests would disagree), showing load errors on air (only the studio says it).

---

## Standards this pass must not break

- No `any`; **no emoji** (D-1/D-15 currently violate this); `logger` not `console`; files ≤600 lines, functions ≤60.
- `cue-*` tokens only. Lime `#C7F000` accent. No stock `bg-red-500`-class colors, no purple.
- Lint-clean + tsc-clean both sides before commit.

_Companion to `docs/UX_IMPROVEMENT_BACKLOG.md` (product/UX) — this doc is the visual/interaction layer of the studio specifically. Mark items ✅ here as they ship and log in `SESSION_LOG.md`._
