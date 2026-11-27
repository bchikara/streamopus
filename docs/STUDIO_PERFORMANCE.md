# Studio performance audit (2026-11-25)

Tracker item `studio-performance` (P0, partial). Static audit of the studio
after the recent feature wave (polls and Q&A, shared teleprompter, presenter
and annotation, whiteboard, media playback, soundboard ducking, rehearsal and
attendee controls), on branch `perf/studio-audit` from `merge-prep`. Stream
health is not in `merge-prep` yet and was not audited.

Nothing here was measured in a browser (another agent owned the browser and
the dev servers). Every finding comes from reading the code; the recipe at the
end says how to confirm each one and what numbers to expect.

## Findings, ranked by impact

| # | Finding | Where | Status |
|---|---------|-------|--------|
| 1 | Every LiveKit event built a new `MediaStream` for every remote camera, screen and mic. "Started/stopped speaking" fires several times a second in a conversation, so each one re-rendered the whole studio, re-attached every tile's `<video>` (`srcObject` changed), restarted every remote `<audio>` element (pause, new source, play: a possible audible click), and tore down and rebuilt each tile's level meter including a new AudioContext. The stream renderer (`useStageRoom`, refreshed on `ActiveSpeakersChanged`) did the same to the program output's video and audio elements. | `lib/streaming/LiveKitManager.ts`, `lib/stage/useStageRoom.ts` | Fixed |
| 2 | Each guest sends a device report once a second; it lands in `stageStore`, and every `useStage()` caller re-rendered for it. HostView's own hooks (backstage, scenes, show, attendee, guest rules, studio mode, uploads) all called `useStage()`, so the host's whole studio re-rendered once a second per guest, idle or not. | `lib/studio/stageStore.ts` and 15 callers | Fixed |
| 3 | Recording clock in HostView state: `useHostSession` set `recordingDuration` every second and also called `useTakeClock()` (ticks every 500 ms), so the entire host and guest studio re-rendered about 3 times a second for the length of every take. | `hooks/useHostSession.ts` | Fixed |
| 4 | One AudioContext per meter and feature: each tile's level meter, the mic button meter, the mute nudge, the backstage report, the green room meter, the Go-live mic check, the soundboard, the clip player, the program ducker, the "stream dropped" chime, settings and setups meters, the clip editor's music bed, the meeting recorder's level gate and the take's waveform generator. A host with 4 guests had 8 or more live contexts, each with its own audio render thread; Safari limits how many may exist. | 16 files | Fixed (one shared context) |
| 5 | 60 fps loops that run when nothing needs them: the "talking while muted" nudge ran `requestAnimationFrame` for as long as the mic was muted (a backstage guest: the whole session); the backstage report ran one for every guest all session to compute a once-a-second peak; the green room meter ran one while open; the teleprompter lead read layout every frame while paused, and a follower glided every frame toward a still target. | `hooks/useMutedSpeech.ts`, `hooks/useBackstageStatusReport.ts`, `GreenRoom.tsx`, `prompter/usePrompterLink.ts` | Fixed |
| 6 | Whiteboard send timer ran at 20 Hz in every studio tab whether or not anyone drew. | `whiteboard/useWhiteboard.ts` | Fixed |
| 7 | The live-status poll (every 8 s; 1.5 s after a start or stop) set a new object each time even when nothing changed, re-rendering the studio. | `hooks/useLiveStatus.ts` | Fixed |
| 8 | Studio route chunk: the page imported the host, producer, guest and meeting studios statically, so a guest downloaded the whole control room, and the green room waited on all of it. Host-only dialogs and panels (whiteboard, show, polls and Q&A, settings, invite, Go live, producer Go live) were in the first load; the whiteboard PDF writer too. | `app/studio/[sessionId]/page.tsx`, `views/HostView.tsx`, `lib/stage/whiteboardRender.ts` | Fixed |
| 9 | HostView is one ~580-line component with about 25 hooks; any state change in any hook re-renders the stage, the grid, every panel and every dialog (none are memoized). While someone draws, the whiteboard doc and the annotation state change at 20 Hz and both live in HostView. | `views/HostView.tsx`, `whiteboard/useWhiteboard.ts`, `presenter/ProgramAnnotate.tsx` | Fixed (phase 2) |
| 10 | `ResilientStudioContext` is one context with about 45 fields, including the participants Map; a mute toggle or quality change re-renders every consumer, including one `ParticipantAudioControl` per person. | `contexts/ResilientStudioContext.tsx` | Fixed (phase 2) |
| 11 | `useLiveStatus` runs its own poller per caller: a guest runs two (GuestTopBar and useViewerFeed), a host talking privately runs two. Doubles the egress-list requests. | `hooks/useLiveStatus.ts` | Open |
| 12 | `ParticipantAudioControl` polls each participant's volume every 500 ms (the effect above it already applies changes) and adds a document click listener per participant. | `components/studio/ParticipantAudioControl.tsx` | Open (low) |
| 13 | Soundboard ducking and clip ducking each run their own `VoiceSidechain` (separate analysers on the same voices, two 20 ms timers) when both duck at once. | `lib/audio/voiceSidechain.ts` | Open (low) |
| 14 | The backstage strip re-renders once a second per guest (it is the one reader of device reports); its rows are not memoized. | `backstage/BackstageStrip.tsx` | Partly (phase 2: memoized, reads the store; rows not memoized) |

Socket and LiveKit listeners: every `socket.on` / `room.on` in the studio has
a matching `off` in its effect cleanup (checked file by file; the files whose
counts differed register several handlers on one line). `useOverlayFeed` owns
its socket and closes it. No leak found.

## What was fixed

1. **Stable stream wrappers** (`lib/streaming/trackStream.ts`). `streamForTrack()`
   keeps one `MediaStream` per remote track (WeakMap), used by LiveKitManager
   and useStageRoom. LiveKitManager also skips `onParticipantUpdated` when
   nothing the studio shows changed (`sameParticipantView`: name, role, photo,
   the three streams, camera and mic state), so a speaking change no longer
   touches React state at all in the studio. The stream renderer still
   refreshes on speaking (its tiles show it), but with the same stream
   objects, so no element is re-attached.
2. **Stage store selectors**: `useStageState()` and `useStageUploads()` read
   only their slice; every caller that only needed the stage state moved to
   them. Only `BackstageStrip` still reads the device reports (`useStage()`).
3. **Clock in leaf components**: `useHostSession` returns `readRecordingMs()`
   (take clock, else own recorder, else the room's start time; the same order
   as before) instead of a ticking number. `useTickingValue()` in
   `takeControlStore.ts` re-renders only the component that shows the clock:
   the top bar's status line, the Stop button's `RecordClock`, the guest top
   bar. HostView no longer re-renders during a take.
4. **One AudioContext per page** (`lib/audio/sharedAudioContext.ts`):
   `holdAudioContext()` borrows it, `release()` gives it back after the
   caller disconnects its nodes; nobody closes it. With no holders for 3 s it
   is suspended, so an idle page runs no audio rendering. It resumes on the
   next press when the browser held it back. `playChime()` for one-shot sounds.
   Converted: soundboard, clip player, program ducker, live chime, settings
   meter, setups meter, clip-editor music bed, meeting level gate, waveform
   generator. Kept separate, marked `audio-context-ok`: PcmRecorder (needs its
   own 48 kHz sample rate), Test sound (setSinkId moves the whole context),
   the audio-clock probe (throwaway, has its own stand-in check).
5. **One level meter** (`lib/audio/levelMeter.ts`): `watchLevel(track, fn)`
   keeps one analyser per track and one timer (66 ms) for every meter on the
   page; the timer stops when nobody watches. Tile meters, the mic button,
   producer meters, the mute nudge, the backstage report, the green room and
   the Go-live mic check use it. Keyed on the track, so a new wrapper object
   never rebuilds a meter.
6. **Loops gated**: the mute nudge and backstage report now read the shared
   meter at ~15 Hz instead of 60 fps; the prompter lead reports every frame
   only while scrolling (every 200 ms while paused, still catching a hand
   scroll); a follower glides every frame only while the host's prompter
   moves or it is catching up; the whiteboard send timer runs only while
   changes are queued; "Hear yourself" clears its countdown on unmount.
7. **Fewer studio renders from polling**: `useLiveStatus` keeps the same
   object when a poll says nothing new, and memoizes what it returns.
8. **Bundle**: the studio page loads each seat's studio as its own chunk
   (`next/dynamic`), fetched while the person is in the green room so Enter
   does not wait. HostView's whiteboard, show, polls and Q&A, settings,
   invite and Go-live panels are separate chunks mounted on first open
   (`views/lazyPanels.tsx`) and preloaded 4 s after joining; their hooks stay
   in HostView, so nothing is missed while a panel has never been opened, and
   they stay mounted after the first open (exit animations and stream state
   unchanged). The PDF writer loads when someone downloads a PDF.

Guard: `frontend/lib/audio/__checks__/studio-perf.check.mjs` (in
`scripts/run-checks.mjs`) fails on a `new AudioContext(` outside the shared
helper without an `audio-context-ok: <why>` mark, and on a `setInterval` or
`requestAnimationFrame` in the studio (components/studio, components/stage,
app/studio, hooks, lib/stage) inside a `useEffect` that returns no cleanup,
or outside any effect without a `timer-ok: <why>` mark.

## Phase 2 (2026-11-27): what moved

Branch from `merge-prep` plus the stream-health and breakout follow-up
branches. Static work again: tsc, eslint and the checks below, no browser.

**Studio context (finding 10).** `ResilientStudioContext.tsx` (562 lines, one
context of about 45 fields) is now three contexts and two stores
(`contexts/studioStores.ts`):

| Read | Hook | Re-renders when |
|---|---|---|
| Actions (join, leave, toggles, getRoom, switchDevice, volume, effects) | `useStudioActions()` | never: one object for the provider's life (`useStableActions` calls the latest function) |
| Local state (streams, my mic/camera/hand, recording, connection, device notice) | `useStudioState()` | any of those changes (memoized value) |
| One person | `useParticipant(id)` | that person's entry changes |
| Who is here | `useParticipantIds()` | a join or a leave |
| A derived value | `useParticipantsSelector(select, isEqual)` | the selected value changes |
| Everyone (old shape) | `useParticipants()` | anyone changes |
| One source's volume and mute | `useAudioSetting(sourceId)` | that source's setting changes |

The participants Map and the per-source volume map are `lib/studio/keyedStore.ts`
stores (listener per key, entries compared by reference; every writer copies
the map and replaces only the entry it changes, so the others keep their
objects). `useResilientStudio()` still returns the old shape for older callers
(it re-renders on anything, as before). The provider's LiveKit callbacks,
the volume and media-audio callbacks and the manager calls moved to
`contexts/studioProviderParts.ts`; the provider is 367 lines.

Moved to the narrow reads: `ParticipantAudioControl` (reads its own setting;
`ParticipantAudioControls` renders one memoized element per person from
`useParticipantIds` + `useParticipant`, used by the host, guest and meeting
rooms), `VideoTile` (memo with a field-by-field comparison; the grid passes
stable callbacks, a stable empty reactions list and a render function for the
backstage hover actions instead of a new element per tile), the backstage tile
actions (`GuestTileActions` reads its guest), `ParticipantsSidebar` (roster by
selector, each row `RemotePerson` reads its person; the `participants` prop is
gone), `BackstageStrip` (memoized, reads the store; no `participants` prop),
`MediaAudioReceiver`, `WhiteboardPanel`, the stream-health guest list, and the
callers that only needed actions or local state (device notice, flip camera,
settings, breakouts, playback, clip panel, media sidebar, role watcher, page).

**HostView (finding 9).** 598 lines with about 25 hooks became:

| File | What |
|---|---|
| `views/HostView.tsx` (192) | wiring: calls the hooks, picks loading / failed / the screen, memoizes the derived props |
| `views/useHostView.ts` | the hooks in three groups (core, controls, layout) |
| `views/HostStage.tsx` | memo: state line, notices, whiteboard, program (with marks) or grid, teleprompter; owns the annotation hook, reactions and the host's "talk is off the stream" poll |
| `views/HostPanels.tsx` | memo: the docked panels and the rail; owns `useInteract` and the panel toggle |
| `views/HostDialogs.tsx` | memo: modals, notices, shortcuts, talkback chip, cue cards, reconnect and error |
| `views/HostDock.tsx` | the control bar's wiring |
| `views/hostViewParts.tsx` | JoinFailed, EmptyStage, MODAL_EXIT_MS |

Fast-changing state no longer lives in HostView:
- whiteboard: `createBoardStore()` in `whiteboard/useWhiteboard.ts`; the socket
  sync runs in `<WhiteboardSync>` (renders nothing), `WhiteboardStage` and
  `WhiteboardPanel` call `useWhiteboard(handle)` themselves, and
  `BoardDocProvider` feeds `BoardContext` (the program's whiteboard layers).
  A stroke re-renders those, not the studio.
- program marks: `useAnnotationSource()` (`presenter/useAnnotations.ts`) keeps
  them in a store; only `ProgramAnnotateOverlay` and the tool bar's Keep switch
  read it.
- levels were already leaf (`watchLevel`); the prompter's position was already
  in refs (`viewRef`; `view` changes only on play/pause/speed/driver).

Also memoized: `ParticipantGrid`, `VideoTile`, `SceneRenderer`, `ProgramStage`
(tiles and screen built with `useMemo`), `useBackstage`'s result (and its
`swapSeats`, `setLook`, `endTalk`, `talk`), `useGuestRules`' `setRule` and
`askUnmute`, `ProgramAnnotateBar` and `ProgramAnnotateOverlay`.

What still re-renders HostView: anything in `useHostSession` (it reads
`useResilientStudio()`, so a participant change still renders HostView and
the hooks that take the participants Map: backstage, cue cards, producer seat,
prompter, uploads). The memoized parts then skip what did not change: on a
guest's mute only that guest's tile, audio element and People row render
again, plus the small containers (grid, strip). `HostPanels` and
`HostDialogs` receive some hook results that are new objects each render
(cue cards, scene sources, show, studio mode), so they skip less often than
`HostStage`; making those hooks return memoized objects is the next step.

Guard: `frontend/lib/studio/__checks__/participants-store.check.mjs` (in
`scripts/run-checks.mjs`): the store tells only the changed id's subscribers
(and the key list only on join/leave), and HostView.tsx and
ResilientStudioContext.tsx stay under 400 lines.

Things to watch in the browser: actions are now stable wrappers, so an effect
that re-ran because `joinSession`/`switchRoom` changed identity no longer does
(the ones checked also depend on the state that changed); the whiteboard and
annotation sockets start when the studio screen mounts (after join), not
before; `ParticipantAudioControls` groups each person's camera and screen
audio elements together (order in the DOM only).

## What remains (plan, biggest first)

1. Take `participants` out of `useHostSession`'s return and let the hooks that
   need everyone (backstage, cue cards, producer seat, prompter) read
   selectors, so a mute does not render HostView at all; return memoized
   objects from `useCueCards`, `useSceneSources`, `useStudioShow`.
2. **One live-status poller per page (finding 11)**: a module store started by
   the first subscriber, shared by every `useLiveStatus` caller.
3. **Small ones**: drop the 500 ms volume poll in `ParticipantAudioControl`
   (verify first that no browser resets element volume on its own) and use
   one document click listener for all of them; share one `VoiceSidechain`
   per page between the soundboard and clip ducking; memo backstage rows.
4. **Measure in a production build** with the recipe below, before and after
   1 and 2, and write the numbers here. The 2026-11-14 build measured studio
   first load at 425 kB (LiveKit 121 kB).

## Measurement recipe (manual)

Use a production build, not `next dev` (dev React is several times slower and
double-invokes effects): `next build && next start -p 3100` from a worktree
(see STATE.md `studio-performance`). Chrome, a host tab and two guest tabs (or
other browser profiles), cameras on, nobody else using the machine.

**Idle CPU (Chrome Performance monitor)**
1. Host tab: DevTools > More tools > Performance monitor. Show CPU usage,
   JS heap size, DOM nodes, Layouts/sec, Style recalcs/sec.
2. Sit idle 60 s: nobody speaking, no panel open, not recording.
3. Then 60 s with one guest talking, then 60 s recording with one guest talking.

**Timers, frames, long tasks (Performance panel)**
1. Performance panel, CPU 4x slowdown off, record 10 s idle.
2. Bottom-up, group by Activity: count `Timer Fired` and
   `Animation Frame Fired`; Main track: any task over 50 ms.
3. WebAudio panel (More tools > WebAudio): count AudioContexts and their
   state.

**Re-renders (React Profiler)**
1. Production profiling build: `next build --profile`, then React DevTools >
   Profiler > settings: "Record why each component rendered while profiling",
   and "Highlight updates when components render".
2. Record 10 s idle, then 10 s while a guest talks, then 10 s while recording.
3. Count commits in which `HostView` (or `GuestStudio` on a guest tab)
   rendered; open the flamegraph of one commit and read "Why did this render?".

**Targets**

| Measure | Idle | One person talking | Recording, one talking |
|---|---|---|---|
| Host tab CPU (Performance monitor, Apple M1 class) | under 5% | under 10% | under 15% |
| HostView / GuestStudio commits per second | 0 (only on events: join, mute, chat) | 0 from speaking | 0 from the clock |
| Leaf commits per second | 0 | at most 15 per visible meter (TileLevel, VoiceAvatar, mic button) | plus 2 for the status line and 2 for the Stop button clock |
| AudioContexts (WebAudio panel) | 1, suspended when nothing meters | 1, running | 1, plus 1 during a lossless (WAV) take |
| `Timer Fired` per second | under 20 | under 40 | under 45 |
| `Animation Frame Fired` per second | 0 with the prompter closed | 0 | 0 |
| Long tasks over 50 ms | none | none | none |
| `<video>` re-attaches when someone starts or stops talking (Elements panel: `srcObject` unchanged; no flash) | n/a | none | none |

Before this branch the expected readings were, from the code: HostView about
1 commit per second per guest idle, several per second while anyone talks,
about 3 more per second while recording; 1 + (people with a meter) + 3 or more
AudioContexts; 60 `Animation Frame Fired` per second per muted mic and per
guest tab. If a reading is far from its target, the "Why did this render"
column names the hook to look at.
