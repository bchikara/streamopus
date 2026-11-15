# STATE — where we are, what's next

Living continuity doc. **Read this after `CLAUDE.md`.** Update it whenever you finish meaningful work, change direction, or make a decision the next session shouldn't re-litigate. Keep it short and current — prune stale items.

_Last updated: 2026-11-15 (Bookings, Go live from home, phone guests, e2e suite; next = security; see START HERE)_

---

## START HERE (handoff updated 2026-11-12, end of day; owner resumes on the weekend)

**Weekend pick-up, in order:**
1. Owner reviews the studio (green room → studio → Scenes, Go live, Settings, Sounds, chat). Fix what they flag first; they send screenshots. Build, do not ask design-option questions (memory: cue-build-dont-ask-design).
2. ~~`setup-sources-verify`~~ DONE 2026-11-14: every source recorded through the local stream; picture and sound correct, hidden and muted sources silent (-91 dB); fixed scrollbars in custom widgets and browser sources (`4fd49d309`). Not covered: desktop audio (human pick; Mac Chrome has none) and Streamlabs/StreamElements links (owner's account). Test script pattern: duplicate a setup by API, write scenes with the host's real device ids, set `Session.live`, go live to `rtmp://cue-rtmp:1935/live`, record `rtmp://localhost:19350/live/<key>`, measure sound with ffmpeg `volumedetect` and a 1 kHz bandpass; delete the copy and the R2 assets after.
3. `studio-performance`: production build measured 2026-11-14 (pages 14-95 ms vs 330-6,500 ms on dev; studio first load 425 kB, LiveKit 121 kB; Apollo 39 kB on sign-in/join is the only clear waste and goes with GraphQL removal). How: `git worktree add` a copy, symlink both node_modules, `next build`, `next start -p 3100`, remove the worktree after. Still open: a one-hour session with real devices and 4K CPU, which needs the owner's machine.
4. ~~Remaining old-shape studio dialogs~~ DONE 2026-11-14: Visual effects was already restyled; Notes is now a side panel (`a6de67774`); teleprompter text was black on its dark overlay, now white with tape controls (`8d05b9c8f`); the recording analytics popup was removed because it read a store the recorder no longer writes and would show 0% after a good take (`6bd7f79af`); connection-lost dialog and reconnecting pill restyled (not seen live: needs a real drop).
5. `rec-cross-browser`: Safari done 2026-11-14 with Playwright WebKit (mock camera/mic, no flags needed): guest records MP4, assembles next to Chrome WebM; crash journal fixed for Safari (`202da83ce`, raw bytes instead of Blobs), refresh mid-take keeps pre-refresh footage. Local gotcha: Safari blocks `ws://localhost:7880` from the https page, so tests route `/api/livekit/token` to a test-only TLS tunnel (`wss://localhost:7443` -> 7880, scratchpad `lk-tls.mjs`, uses `certs/`). Also fixed: studio ignored the green room's camera/mic off (`db13a0e88`); Join without camera or mic (`3c0485bda`). Still open: real Safari with real devices, Safari as host, phone width.

**2026-11-14 night to 2026-11-15 (latest):**
- `c1bfd5d0d` Bookings (`/dashboard/schedule`, `components/tape/schedule/`): the old dark list showed every "Start a take" session as scheduled, a day early (UTC date read as local), and "Starting soon" for past dates. Now: tape look; only real bookings (booked 30+ min ahead or with guests, same rule as home); grouped by day with the booking's own time zone (`time.ts` `zonedInstant`); Copy guest link, Google Calendar and .ics invite (guest link inside); Edit; Cancel sets status `cancelled` (never deletes). The booking form is a right-hand drawer (name, day, start, length, time zone, show, guests, note) and says plainly that Cue does not email guests yet. Home links open it with `?book=1`; "Invite" opens a booking with `?edit=<id>`. The 964-line `CreateSessionModal` is still used by the old dark pages only.
- `4ed4ce8a8` sign-in shows the reason it failed (the rate-limit message was swallowed). `84de25aca` a failed studio join goes back to the green room, not a 404.
- `40cc45e97` e2e suite (`e2e/`, `npm run e2e`): join, studio, recording, Safari, bookings. Global setup signs in once and reuses the saved token while `/api/auth/me` accepts it (the backend allows 10 sign-ins per 15 min; `touch backend/src/server.ts` resets it locally).
- Go live from home (owner screenshot: it opened the old "Hosting, coming soon" page): Go live on home, ⌘K and the L key now start a session and open the studio with the Go live dialog (`?golive=1`, dropped after opening; the studio's slug rewrite used to drop the query).
- Stage: a scene device this computer cannot open (another computer's capture card, unplugged) used to leave a silent black Program; it now says "<source> is not connected to this computer" (`useSceneSources` `failed`, `ProgramStage`). The test account's default setup is a Game night copy whose first scene is a capture card, which is why its studio looked black.
- Phone guests (`prod-mobile-browser`, e2e `mobile.spec.ts`, iPhone 13 WebKit + Pixel 7 Chrome): green room shows title and name first, join button pinned to the bottom (safe area; `viewportFit: cover`); Allow says "Waiting for your browser…" and after 6 s explains where to allow it on iPhone/Android/desktop; dock is icons only on phones, Share hidden where the browser cannot share a screen, "Rec" pill only while recording; People/Chat rail is a small row over the video; panels open as a full-width sheet; tile names truncate. Every screen checked for sideways scroll.
- Test lessons: Playwright's WebKit mock camera sometimes never answers getUserMedia (about 1 in 3 on the iPhone profile), helper reloads and retries; the join page's own "Join now" was mistaken for the green room's; `bringOn(host, name)` because a guest from the previous test lingers in LiveKit for a few seconds.
- Found for the security pass: `sessionEntryLimiter` is 30 joins per hour per IP, which a webinar audience behind one office network would hit. Key it by IP + session or raise it when limits move to Redis.
- Go live starts from a setup (owner, 2026-11-15; research: OBS/Streamlabs go live from their scenes, Restream's New Stream asks where you stream from first, StreamYard enters the studio then goes live): home Go live opens a setup chooser (`components/tape/golive/GoLiveSheet.tsx`) with "Go live" (studio + Go live dialog) and "Open the studio first" (guests first); each setup page and the scene editor have Go live too. The studio reads `?setup=` and switches the session to that setup's first scene (`useGoLiveRequest`), the dialog preselects it.
- New setup in one click (owner: the old dialog "looks so bad", unclear an editor follows, too many clicks; research: Confluence/Adobe Express template galleries land straight in the editor): clicking a starting point creates the setup named after it ("Gaming 2" if taken) and opens the scene editor; the name is renamed in the editor title (pencil always shown); no name field or Create button. Was: name, pick, Create, setup page, Edit scenes.
- Three places (2026-11-15, per docs/APP_STRUCTURE_RESEARCH.md): old Analytics, Grow, Hosting, Studios list, Profile and Settings pages now redirect (Today, Library, Setups, Settings). The old show page `/dashboard/projects/[id]` stays for now: it is the only place for transcripts, AI translation, AI voice and file uploads, which must move into the Library session page before it goes.
- Settings (`components/tape/settings/`, research: Zoom, Discord, OBS/Streamlabs, Riverside): account, sign-in, audio (mic test with meter, speaker test, Studio sound: echo cancellation, noise suppression, auto volume, "Original sound"), video (preview with real size, mirror, camera quality), shortcuts, reduce motion, download my data (`GET /api/user/export`), delete account. Only working settings are shown; plan, billing and connections join when they exist. Avatar menu: Settings, Sign out.
- Account deletion now removes everything the account owns (`services/accountDeletion.ts`); it used to delete only the user row and orphan recordings, files, sessions and stream keys.
- One look: `components/tape/ui.ts` holds the shared styles (main button, secondary, cards, menus, dialogs); Setups, the new-setup gallery, the Go live chooser and editor menus use them. Use them for every new screen.
- Meeting agent (owner, 2026-11-15): conversation-only meetings where the assistant takes notes, assigns action items and does the follow-up work, like Claude Meetings. Research in docs/MEETINGS_AGENT_RESEARCH.md; tracker category "Meetings agent" (`mtg-*`, P1/P2).
- Later on 2026-11-15 (all pushed): one look across the app (`components/tape/ui.ts`, tracker `theme-consistency`; Home, Library, Bookings, Setups, Settings, landing page and demos); Settings page (photo upload, mic meter, hear yourself, camera preview with effects, studio sound, shortcuts, reduce motion, data download, account deletion); old pages redirect; global search on every page; email invites rebuilt safely (server-built link and email, calendar event, time-change re-send, reminders a day and an hour before; old `/api/invite/send` phishing relay removed) with one invite panel used on home, Bookings and the studio; Go live from a setup; one-click new setup into the editor; scene editor distance lines and shapes; teleprompter rebuilt (one resizable light window, see-through, mirror, half-step speed); paste into Notes drops colours; dev server on Turbopack.
- Waiting on the owner to try: a real invite email (sends from their Gmail), the Game night camera lag fix (reuses the call camera; not measurable with fake devices), a real phone.
- Next: security (route/socket authz, Redis rate limits, auth hardening, GDPR). Still open for phones: a real iPhone and Android with real cameras, and what happens when a phone guest switches apps mid-take (iOS pauses the camera). Owner-only items unchanged.

**Also 2026-11-14:** teleprompter rebuilt from research (`c08eeea4d`; under the camera, reading line, countdown, Follow my voice), toasts merged and capped at two in the tape look (`dc5d87ca9`), Library says "Everything saved · N files" (`fb207d488`). Next owner-visible item: `join-page-retheme` (the guest join page is still the old dark card). Dev server must run with `NODE_OPTIONS=--max-old-space-size=12288` or it runs out of memory after hours of compiles.

**What 2026-11-12 shipped (all pushed on `redesign-foundation`):** P0 reliability 1-9; green room; studio redesign (see `docs/redesign/STUDIO_RESEARCH.md`, passes 1-4: what was built, removed and why); real capture quality (4K works, camera opens at the chosen size) and the green room's chosen devices are now used in the call; mirror controls; hidden setup sources are silent; green room leaked cameras/mics and 60 fps re-renders fixed (measured); effects library loads on demand; one dropdown style app-wide. Tracker updated (meta/plan strategy, studio-redesign, studio-performance, setup-sources-verify, help-chat-support, help-how-to-connect).

**Gotchas learned today:** `git rm` stages a deletion that the next `git add -- <paths>` commit sweeps in (it happened twice): commit deletions together with the change that needs them. CRLF files (`hooks/useMediaDevices.ts`, backend models) must be edited without converting. The server's `utils/sceneSchema.ts` whitelists layer props per type: a new layer setting must be added there or it silently disappears on save.

## Earlier handoff (2026-11-11)

**Git:** branch `redesign-foundation`, working tree clean, **pushed** to origin. This session's commits, oldest first:
1. `1e0471b4b` Recording: S-1 segmented takes plus all 10 review fixes (verified in real Chrome).
2. `97a6f9dee` Stage: drag to swap seats, per-person Fill/Fit and crop focus.
3. `91d12e361` + `75849c68c` Setups: 9:16 canvas (automatic version of every scene, hand placement with "Sync from 16:9", canvas per destination, own 1080x1920 stream).
4. `f1ffe45a0` Setups: square 1:1 canvas (same model, 1080x1080 stream), portrait Spotlight preset, people preview stepper (replaced the "Preview with" dropdown).
5. `e1e657d36` + `4c298c239` Setups: brand kits (shared brands, tokens in scenes, Brand tab, brand swatches, templates follow the brand).
6. `5bbff9f61` Setups: save a scene as a preset and a setup as a template ("Yours" in Add scenes and New setup).
7. (2026-11-12) Recording: "Also save the finished show" (program recording on the server, see section below).

**Health at handoff:** tsc clean both sides; backend eslint 0/0; frontend eslint only the 3 pre-existing items (`scripts/recolor-lottie.js` error, 2 warnings in untouched files). All checks pass:
- frontend `lib/stage/__checks__/`: layout, people, scene (`node --experimental-strip-types <file>`), vertical, brand, templates (`node <file>`, they bundle with esbuild)
- frontend `lib/recording/__checks__/segmented-take.check.mjs` (43)
- backend `src/services/__checks__/take-stitch.check.mjs` (29), `src/queues/__checks__/take-assembly.check.ts` (27, `npx tsx`, stop the dev backend first)

**Done in Setups so far:** S0 renderer + local egress; S1 scenes/editor/filters/transitions/Studio Mode/hotkeys; seats and framing; 16:9 + 9:16 + 1:1 canvases per destination; S1b brand kits, scene presets, setup templates. Details in the sections below.

**Next, by priority (owner decision 2026-11-12: P0 studio reliability first, "group 1"):**
Composited recording is done (section "Finished-show recording"). S2 is waiting on the owner's Twitch and Google apps, so build the open **P0** items that need nothing from the owner, in this order, one commit each, tracker + this list updated as each lands:
1. ~~`live-refresh-rejoin`~~ DONE 2026-11-12 (section "Page refresh rejoin" below).
2. ~~`live-host-migration`~~ DONE 2026-11-12 (section "Host drops out" below; owner chose "wait for host").
3. ~~`rec-late-joiner`~~ DONE 2026-11-12: verified a guest brought on stage 11.8 s into a take is padded into place (23.8 s vs host 23.9 s).
4. ~~`rec-backend-linkage`~~ DONE 2026-11-12: the bugs were all in the old single-blob recording path, which nothing calls any more (every take goes through take assembly). Removed: REST `POST /api/recordings`, `POST /api/recordings/finalize`, `POST /api/upload/chunk`; GraphQL chunk schema and resolvers and the `createStudioRecording` / `finalizeRecording` mutations; `chunkUploadQueue` and `finalizeRecordingQueue`. The `Chunk` model stays (purge and storage services read it). Verified: schema loads (multipart upload intact), removed routes 404, a full host + late-joiner take still assembles with `sessionId` set, take-assembly 27/27.
5. ~~`live-host-mute-remove`~~ DONE 2026-11-12: hover a guest's stage tile for Mute, Camera off and Remove (Remove also on backstage cards, with a confirm). Backend `socket/handlers/moderationHandlers.ts` (`participant:mute`, `participant:remove`; producers moderate guests, only the host moderates producers, nobody the host). The guest's client turns the mic or camera off (never on) with a notice; a removed person stops and uploads their recording, gets a "You were removed" screen, is dropped from LiveKit after 15 s, and `Session.removed` makes the join link refuse them. Old socket-id `mute-participant` handler removed. Verified in Chrome (mute, camera off, remove, rejoin refused).
6. ~~`live-track-ended-recovery`~~ DONE 2026-11-12: camera and mic controls moved out of `ResilientStudioContext` into `hooks/useLocalDevices.ts` (context back near the 600-line limit). A device that stops mid-call raises `components/studio/DeviceNotice.tsx` at the top ("Your camera stopped." + "Turn camera back on"; the old toast covered the toolbar). Turning a device on that fails rolls the button back to off and shows a "blocked" notice with how to allow it (`switchDevice`, check `hooks/__checks__/local-devices.check.mjs` 5/5; the fake-device browser auto-accepts permissions, so a real denial can't be produced in Playwright). Verified in Chrome: camera killed mid-take → notice → one click → camera back, take whole (15.9 s vs 16.0 s).
7. ~~`rec-upload-guard`~~ DONE 2026-11-12: the leave warning already existed (`RecordingContext` beforeunload while recording or uploading; verified: closing a guest tab mid-take shows "Leave site?"). The missing half: `cleanupStaleUploads` (r2Service) was never called, so abandoned multipart uploads stayed in R2 forever. Now runs hourly, aborts uploads unfinished after a day, marks ones R2 no longer has as failed. Verified on a real R2 upload. Production: also add the bucket lifecycle rule "abort incomplete multipart uploads after 1 day" (`prod-storage-r2`).
8. ~~`live-token-refresh` + `live-unified-conn-state`~~ DONE 2026-11-12: there was no rejoin after LiveKit gave up (`isAutoRejoining` was hard-coded false), so a dropped video room left people in a dead call and the reconnect ladder never moved. `hooks/useAutoRejoin.ts` rejoins in place with a fresh token (1 s, 2 s, 4 s … up to 10 tries), restoring what the person had on (`wantedDevices` in `useLocalDevices`; the drop unpublishes everything), while the local recording keeps going; its attempts feed the one ladder in `ReconnectingOverlay` (quiet, pill, then "We lost the connection"). A deliberate leave nulls `sessionIdRef`, so no rejoin. Connected clients get refreshed tokens from LiveKit itself. Context types moved to `contexts/studioTypes.ts` (context 525 lines). Verified: server drops the guest from the video room mid-take → back in ~2 s with video both ways, take whole (15.40 s vs 15.44 s); removed guests stay out.
9. ~~`rec-crash-survival`~~ DONE 2026-11-12 (section "Crash survival" below). Next: `rec-cross-browser` (Safari and Firefox recording through stitch).
Then: S2 as soon as the owner has created the Twitch developer app and the Google Cloud project with YouTube Data API (docs/setups/PLAN.md "Things only the owner can do"); then S3 audience chat, S4, S5/S6. The production P0 items (hosting, data stores, backups, domains, email, billing, legal) need owner decisions or accounts: ask before starting them.

**How to run and test locally:**
- Video server, plain: `cd Opus && LIVEKIT_RTC_UDP_PORT=7882 livekit-server --dev --bind 0.0.0.0 --node-ip 127.0.0.1`. For stream (egress) tests run it as `--node-ip $(ipconfig getifaddr en0) --redis-host 127.0.0.1:6379` instead.
- Finished-show recording test: as for stream tests (colima, `cue-egress`, LiveKit with `--node-ip` and redis), turn on the switch in the caret menu next to Record, choose the **Live** scene chip (the test setup's "Starting soon" is only a "Video capture" layer, which the headless browser does not have, so it records an empty background), record, stop, then download `program/<sessionId>/<takeId>.mp4` with `R2FileManager.downloadFromR2` and look at a frame. Turn the switch off after (`PUT /api/sessions/:id/record-program {recordProgram:false}`).
- Backend `cd backend && npm run dev`; frontend `cd frontend && NODE_OPTIONS=--max-old-space-size=12288 npm run dev:https` (https://localhost:3000, API https://localhost:8000).
- Stream tests: `colima start`, then `docker start cue-rtmp cue-egress` (containers already exist; how they were made is in `docs/local-dev.md`). Go live to `rtmp://cue-rtmp:1935/live` with any key; record with `ffmpeg -i rtmp://localhost:19350/live/<key> -t 6 -c copy out.mp4` and `ffprobe` it. `POST /api/livekit/egress/start` takes `format: 'portrait' | 'square'`.
- Playwright in a scratch folder (`npm i playwright@1.56.1`), `channel: 'chrome'`, args `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --autoplay-policy=no-user-gesture-required`, `ignoreHTTPSErrors`.
- Test host: `e2e-host@test.local` / `TestPass123`. **Its setups (e.g. "Game night") are the owner's working data: test on a duplicate** (`POST /api/setups/:id/duplicate`), delete it after, and delete any test brands/templates. Test session `6af40471c845a38a4dc6ee15`, join link `/join/lB1uvW_OJJRr` (guest: "Your name", "Join now" twice). Studio: lobby → "Enter studio"; host clicks "Bring on"; "Stream" is a role=tab. The live scene may be "Starting soon" (no people): click the "Live" scene chip.
- Reset the test session before and after: `mongosh opus --eval 'db.sessions.updateOne({_id:ObjectId("6af40471c845a38a4dc6ee15")},{$set:{crew:[],stage:[],recordingActive:false},$unset:{activeRecordingId:1,seats:1,live:1}})'`.
- Stream page check: `/egress?url=ws://localhost:7880&token=<jwt>&layout=portrait|square` with a hidden subscribe-only token for the room (sign with `livekit-server-sdk` after `import 'dotenv/config'`; reading the `.env` secret with grep gives a 401, the line has a trailing character).
- Gotchas: stop the dev backend before `take-assembly.check.ts`; `backend/src/models/Session.ts`, `Project.ts` and some others use CRLF, edit without converting; scene-editor row actions only show on hover.
- The owner's rules (memory): REST only, no new GraphQL; never cut features, build by priority; keep the tracker (https://claude.ai/artifact/91yiYFVEY4kKoRoQxgqGv8) and this section current; commit each finished piece on its own and push.

**Studio redesign research and decisions: `docs/redesign/STUDIO_RESEARCH.md` (read first).**

## Studio call screen, feature 2 of the light-theme redesign (2026-11-12, BUILT + verified)
- Owner approved the research-led plan in `docs/redesign/STUDIO_RESEARCH.md` (stage first, light). That file maps each decision to its code; read it before touching the studio.
- Built: top bar (`StudioTopBar`: show name, honest status line from captured chunks and real egress, live chip, drop banner, ⋯ menu, Invite), labelled dock (`StudioControlBar` rewritten), tiles with level bars and red Muted badge, tape scene chips and right rail (People · Chat · Sounds · Stream), panels open beside the rail, People panel with raise-hand queue and Mute everyone (`HandQueue`), hide self view.
- Fixed on the way: the host's recording clock showed 0:00 all take (seconds passed where milliseconds were expected; producers were already in ms); toasts sat on top of the dock (Tailwind never scanned `contexts/`); two "saving" notices disagreed (the old pill is hidden in the studio, the top line says "keep this tab open").
- Verified in Chrome with host + guest: hand queue order, Mute everyone mutes the guest and tells them, recording clock and saving line, panels open. Recorder checks 49/7/5.
- Second pass from the owner's screenshots (commits `702939e60`..latest, each piece on its own): docked panels, Scenes tab, Invite, Chat, Sounds, one Settings dialog, Go live dialog, backstage, home empty state. Choices and what was removed: `docs/redesign/STUDIO_RESEARCH.md` → "Second pass".
- Next: owner reviews the studio; then "Still open" in that file (mid-call camera/mic switching, Safari, remaining old-style overlays).

## Green room, feature 1 of the light-theme redesign (2026-11-12, BUILT + verified)
- Owner direction: move the app to the light tape theme **one researched feature at a time** (a global recolour was tried and reverted). Research for this screen (sources in `components/studio/greenroom/ReadinessList.tsx` and the session's chat): wrong mic and missing headphones are the classic failures; a preview proves nothing about sound; firing the permission prompt on load loses people (Meet +14% with an explain-first step); webinar guests drop at every extra step; gamers' real pain is capture-card and game audio.
- Zero-hassle design: one screen, one button ("Enter studio" works at once). Checks run by themselves (`ReadinessList`): camera, mic with live meter, sound/headphones (from the output device name, else one Yes/No), upload speed (`useUplinkCheck`, `POST /api/upload/speed-test`). A row only speaks up with a one-click fix: laptop or headphone-cord mic, or a capture card picked as the mic (Elgato, Cam Link: "others would hear the game, not you") → "Use <better mic>". Optional "Hear yourself" (5 s record and play back) and "Test sound". Permission help only when the browser has not allowed or has blocked the camera (`PermissionHelp`). Headphones and upload speed go to the host with the guest's check (`crew.check.headphones/uplinkMbps`). Rules: `lib/studio/greenRoomChecks.ts`, check 18/18.
- Header like home (red-dot Wordmark, show name, quiet "Need help?"); Effects dialog restyled.
- Readable address (owner): `/studio/<slug>` from the show name (`services/sessionSlug.ts`, unique sparse index; older sessions get one on first open; ids still work and are swapped in the address bar). The green room and studio share the address: `components/studio/greenroom/GreenRoom.tsx` is shown by the studio page until they enter; "entered" is remembered per tab (sessionStorage), replacing `?fromSetup=true`; old `/lobby` links redirect.
- Verified in Chrome: host and guest at /studio/recording-nov-11 through green room, studio and refresh; mid-take guest refresh still keeps both tracks in line (22.1 s vs 22.2 s); Hear yourself records and plays back; owner tested with real devices.
- Next features to move over (research first, one at a time): the studio call screen (tiles, control bar, scene strip), side panels (People, Chat, Media, Stream), dialogs (Invite, settings, end session). The phone-width screenshot in the test script times out at sign-in; check the green room on a phone by hand.

## Crash survival (2026-11-12, BUILT + verified)
- `lib/recording/takeJournal.ts`: while recording, the recorder writes a chunk to IndexedDB every 2 s (`CHUNK_MS` in `LocalRecorder`) under its segment record (take, person, stream, index, start offset). An uploaded segment's chunks are deleted but its record stays until the take is saved, as proof that every earlier index is accounted for; the whole take is dropped once the server says it is assembled.
- Resuming the same take (refresh, crash, LiveKit rejoin): `TakeRun.start` reads the journal, `planResume` continues each stream's numbering after the recorded indices (only when 0..n-1 are all on record, otherwise it starts over as before), and uploads what never reached the server under its original numbers. A stream recovered but not recorded again is declared from the journal alone.
- Abandoned takes (the take ended while the tab was gone): on the next studio visit, after `recording-state-sync` says which take is running, `recordingOrchestrator.recoverAbandoned` runs a recovery-only TakeRun per leftover take, which uploads and declares it, so that person's part is added to the finished Recording.
- Fails soft without IndexedDB (private mode, quota): recording works as before. Checks: `take-journal.check.mjs` 7/7.
- Verified in Chrome: guest refresh mid-take → the pre-refresh footage is in their track (real frames at 3 s, only ~1 s dark for the reload), tracks 21.93 s vs 21.90 s; guest tab killed mid-take, host stops, guest returns 20 s later → their 6 s recovered and added, Recording ready with both parts.
- Limits: at most the last 2 s chunk before a crash is lost; someone who never returns to the studio keeps their footage in the browser until they do (a dashboard-level recovery could come later).

## Host drops out (2026-11-12, BUILT + verified)
- Owner decision: **wait for the host**. Everyone stays and keeps recording; nobody is promoted (the old code made the first other person host, even a guest, and with nobody left ran the old single-blob finalize). `backend/src/services/hostPresence.ts`: on the host's disconnect the room is told after 5 s (`host-away`, so a refresh shows nothing); the host rejoining clears it (`host-back`); after `HOST_GRACE_SECONDS` (env, default 180) the take is stopped for everyone (`stopTakeForEveryone`, each participant uploads their own tracks) and the session ends (`session-ended` with `reason: 'host-left'`). The host's "End for All" uses the same stop and sends `reason: 'host-ended'`.
- Frontend `components/studio/HostPresence.tsx` (guests and producers): a small non-blocking banner "The host is reconnecting. Everyone is still recording." with the time left (Meet/Zoom pattern), and an end screen "The show has ended" that shows upload progress and only lets you close once your recording is saved. Before this, nothing on the frontend handled `session-ended` at all.
- Verified (Playwright, host + guest, `HOST_GRACE_SECONDS=45`): host browser closed mid-take → guest banner after ~5 s → host signs back in → banner clears, host's Stop ends the take (tracks 27.4 s / 27.5 s); host never returns → after the grace the guest's take is saved (51 s), session `ended`, guest sees the end screen with "Your recording is saved"; host "End for All" → guest end screen, "still uploading" then "saved".
- Known: the crashed host's own footage before the crash is lost until `rec-crash-survival`.

## Page refresh rejoin (2026-11-12, BUILT + verified)
- Bug: refreshing mid-call sent the person back to the green room (and the host lost their video). Cause: `UserProfileContext` reported "not loading, no user" on the first render (the token check ran in an effect), so the studio page redirected to sign-in, sign-in bounced back without `?fromSetup=true`, and the studio sent them to the lobby. Fix: unknown auth counts as loading; the sign-in redirect keeps the query.
- Recording after a refresh (or a late join): the server now answers a mid-take join with `recording-state-sync` (take start + server clock, `recordingSyncPayload` in `recordingHandlers.ts`) instead of a "start now" `recording-started`. The client converts the take start to its own clock (`lib/recording/takeOrigin.ts`), waits up to 4 s for the camera (`MEDIA_WAIT_MS` in `useGuestRecordingTrigger.ts`; it used to record mic only for the whole take), and records with `takeOrigin`, so segment offsets are on the take's timeline. The stitcher pads a late first segment with black and silence (`gapsBetween`), so the resumed track lines up with everyone else's.
- Host Stop after a refresh used `currentRecording?.id`, which is empty after a reload, so the room kept recording; it now falls back to the orchestrator's take and the room's reported take.
- Verified (Playwright, host + guest, real LiveKit): guest refresh mid-take and host refresh mid-take both return to the studio within ~3 s with video both ways; tracks 21.9 s vs 21.8 s (guest refresh) and 21.9 vs 21.9 (host refresh); Stop ends the take for everyone. Checks: recorder 49 (new case 15: take origin), take-origin 5, stitch 32 (late first segment), take-assembly 27.
- Known: what the refreshing person recorded before the refresh is lost (black and silence in their track) until `rec-crash-survival` (IndexedDB) lands.

## Finished-show recording (2026-11-12, BUILT + verified)
- Owner asked for it as an **option**: the studio's Record button has a caret menu "Recording options" with **Also save the finished show** (`frontend/components/studio/RecordOptions.tsx`). Off by default, saved on the session (`Session.recordProgram`, REST `GET/PUT /api/sessions/:id/record-program`, host or producer may change it). Every take still saves each person's own tracks.
- How: a browser cannot record part of its own page, so the web app records the program on the **server** with the same `/egress` page the stream uses: `RoomCompositeEgress` to an MP4 file in R2 at 1080p30 (`backend/src/services/programRecording.ts`). It starts and stops with the session's recording state (Stop, host ends the session, host drops out with nobody to promote, GraphQL stopSessionRecording). `programRecordingQueue` waits for LiveKit to finish the file and adds it to the take's Recording as one video track (`sourceType: 'program'`, `sourceId: 'program'`; no extracted audio track, so the show is not transcribed twice). The take part `takeParts.program` is registered when the take starts, so the Recording stays "processing" until the file is attached. If it fails to start, the room gets a `program-recording` event and the host sees a warning; the person tracks are unaffected.
- Desktop app later: the local recorder interface is untouched; the app can capture its own window and upload the program as a normal take stream instead of the server egress.
- Fixed on the way: the host's Stop now tells the room **before** winding down its own recorder (it used to be ~6 s late); `LocalRecorder.stop()` is safe to call twice (the room's stop echo made a second call that left the first one waiting forever; check case 14). Before any egress starts (stream or recording) the stage, scene and brand are mirrored to the room again (`syncStageToRoom`), since the mirror on join can run before the LiveKit room exists.
- Verified: Playwright with real LiveKit + Docker egress + R2: switch on → take → Recording `ready` with the host camera track and a 1920x1080 30 fps H.264 + AAC show file showing the Live scene with the brand name tag; Recording stayed `processing` until the show file landed; switch off → no egress, no program part. REST guards: 400 on a non-boolean, 401 signed out. Checks: recorder 45/45, stitch 29, take-assembly 27, stage checks, tsc (project 5.9.3) and eslint clean on changed files.
- Known: the file starts ~2-3 s after Record (egress start-up), so it is a little shorter than the person tracks. Test recordings from this run are in the e2e host's project.

## S1b slice 1: brand kits (2026-11-11, BUILT + verified)
- A brand kit is its own document, shared by any of the user's setups (`backend/src/models/Brand.ts`, `utils/brandSchema.ts`, REST `/api/brands`; `Setup.brandId`). Holds colours (accent, primary, background, surface, text), heading and body fonts (10 Google Fonts), name-tag style (bar, pill, box, minimal), webcam frame (radius, border, colour) and logo.
- Scenes refer to it by tokens: colour props `@accent` etc. with optional alpha (`@accent:ee`), text `font` `@heading`/`@body`/a font name, image `src: '@logo'`. Renderer resolves them (`frontend/lib/stage/brand.ts`); name tags, frames, avatars and the canvas background always follow the brand. The brand travels in stage state and room metadata, so the studio preview and the stream use it; saving a brand refreshes live sessions using it.
- UI: Setups detail has a **Brand** tab (`BrandPanel.tsx`: pick or create a brand, colours, fonts, name-tag cards, frame, logo, live preview of a real scene). Scene editor colour fields are `ColorField` (brand swatches first, then a custom colour; `BrandContext`), text has a Font picker, image sources can "Use the brand logo". Starter templates now use tokens and a logo corner, so they install in the setup's brand.
- Fixed on the way: Setups editor never sent each destination's 16:9 / 9:16 / 1:1 choice on save; colour tokens with alpha were rejected by the scene sanitizer.
- Verified: `lib/stage/__checks__/brand.check.mjs` 8/8, backend brand + token sanitizers, Playwright on a throwaway setup and brand (create, recolour, pill tags, Bebas heading, save; inspector swatch stores `@accent`; the real `/egress` page draws orange pill name tags).
- **S1b slice 2 done (2026-11-11):** your own templates (`backend/src/models/Template.ts`, REST `/api/templates`, max 60). Scene settings has **Save as preset** (saves the real scene incl. 9:16/1:1 placements); the Add scenes dialog lists **Yours** (with delete) above the show types and previews them in the setup's brand. A setup's header has **Save as template** (scenes + brand, never stream keys); New setup lists them first and applies the brand. Installs use `cloneScenes` (fresh scene and layer ids, Scene sources and canvas placements remapped, hotkeys cleared). Checks: `lib/stage/__checks__/templates.check.mjs` 8/8; Playwright on throwaway data (preset saved, listed, added as a copy; setup template → new setup with 6 scenes and the brand).

## Canvas formats finished + people preview control (2026-11-11, BUILT + verified)
- **Square 1:1** end to end like 9:16: `canvasScene(scene, 'square')` (small 4% title-safe margin, no phone bands), hand placement stored on `Scene.square`, editor mode 1:1, studio preview 16:9 / 9:16 / 1:1, destinations 16:9 / 9:16 / 1:1 (Setups editor and the studio chip cycles), egress `layout=square` at 1080x1080. `lib/stage/vertical.ts` is now format-generic (`placeLayer(l, format)`, `fromCanvas`, `OVERRIDES`).
- **Portrait presets** (doc 08): Spotlight in a tall box puts the featured person in the top 65% with the others in one row below (`peopleLayout.ts`). The editor's 9:16 preview warns when 3+ people share an Auto grid ("every face is small on a phone").
- **People preview control** (owner: "I don't like this people dropdown"): the 12-option "Preview with" select is replaced by a compact stepper (`scenes/PeopleStepper.tsx`: − n +, arrow/Home/End keys) that disables itself on scenes with nobody in them. "Sync from landscape" is now "Sync from 16:9" and never wraps.
- Verified: people check incl. 9:16 Spotlight, canvas check with square cases, Playwright (stepper, disabled on Starting soon, 1:1 drag saved only on `square`, Sync clears it), and a real 1080x1080 stream through local egress.

## 9:16 vertical canvas, slice 2 (2026-11-11, BUILT + verified)
- Hand-placed vertical layouts (Streamlabs dual output: shared sources, own placement): `Scene.vertical` holds per-layer overrides of `x y w h rotation crop visible`, only the fields that differ from the automatic placement; everything else follows landscape. `fromVertical` writes a 9:16 edit back; `syncFromLandscape` clears it. Backend `sceneSchema` validates and clamps it and drops unknown layer ids.
- Editor: canvas switch **16:9 / Both / 9:16** (`SceneEditor.tsx`). On 9:16 the workspace sees the document through a lens (`useCanvasDoc` in `useWorkspace.ts`), so every tool (drag, resize, crop, align, nudge, Transform menu incl. Fit to screen, inspector, undo) works unchanged; "Sync from landscape" appears when the scene has overrides. Fixed: the editor's hit layer now sits above the picture (`z-10`); on 9:16 the picture was catching clicks.
- Setups: each destination stores its canvas (`format`, TikTok and Instagram default 9:16); the Setups editor has a 16:9 / 9:16 switch per destination and go-live uses it.
- Verified: vertical check 18/18 (overrides, sharing, visibility per canvas, sync); backend sanitizer; Playwright on a throwaway setup copy (drag on 9:16 saved as one override, landscape untouched, Sync clears it); **real portrait stream**: Docker egress → RTMP receiver delivered 1080x1920 with audio, both people stacked in the safe area.
- Local egress test needs: `colima start`, `docker start cue-rtmp cue-egress`, LiveKit run with `--node-ip $(ipconfig getifaddr en0) --redis-host 127.0.0.1:6379` (see docs/local-dev.md).

## 9:16 vertical canvas, slice 1 (2026-11-11, BUILT + verified, committed)
- Every scene has a 9:16 version built automatically from the landscape one ("sync from landscape", StreamYard's approach): `frontend/lib/stage/vertical.ts` (`verticalScene`, `CANVAS`, `PORTRAIT_SAFE` = top 13%, bottom 25%, sides 2.5%). Backdrops fill the tall canvas; the people grid goes in the phone-safe box (stacks itself); a full-canvas screen or nested scene becomes a 16:9 band; titles, lower thirds, widgets and small media keep width share and look, anchored to the nearest safe edge. Checks: `lib/stage/__checks__/vertical.check.mjs`.
- Renderer: `SceneRenderer format="portrait"`, `LayerStage canvas` (people px, overlay gap, radius and name tags follow the canvas; name tags scale by 1920/1080 on 9:16).
- Stream: `POST /api/livekit/egress/start` takes `format: 'portrait'` → layout `portrait`, 1080x1920 encoding; `/egress` reads `layout=portrait`. Studio go-live panel: each destination has a 16:9 / 9:16 chip (TikTok and Instagram default 9:16); one egress per canvas, toggling while live adds/removes from the right one or starts it.
- Studio "What viewers see": Landscape 16:9 / Vertical 9:16 switch. Scene editor: "Vertical 9:16" toggle shows the vertical version beside the canvas with the platform bands dashed (`scenes/VerticalPreview.tsx`).
- Verified (Playwright, real LiveKit): editor preview is 9:16 (on a throwaway copy of the default setup, deleted after); vertical `/egress` page with host + guest stacks both people inside the safe area with readable name tags.
- **Not yet:** a real portrait egress through the Docker egress + RTMP sink (needs `docker-compose.dev.yml` egress running); editing the vertical layout by hand (custom per-scene 9:16 layers stored on the scene, with "Sync from landscape" to reset; needs `sceneSchema` support); per-destination canvas saved on Setups (today only in the studio panel); doc 08's 9:16 preset rules (Spotlight top 65%).

## S-1 review findings: FIXED (2026-11-11, verified, committed)
All 10 findings from the code review are fixed:
1. Sync: `takeStitchService.gapsBetween` pads lost stretches (from `segmentStartMs`) with black and silence, so a track keeps the take's length. Jitter under 0.5 s is ignored.
2. New take during upload: each take is a `TakeRun` (`frontend/lib/recording/TakeRun.ts`) owning its recorders, uploads and outcome; the orchestrator keeps the current take plus earlier ones still settling.
3. "Saved" waits for assembly: after the 202 the client polls `GET /api/recordings/takes/:clientId/status` until this participant's part is ready or error.
4. Upload failures: a failed segment is retried (3 attempts, keeps the blob); if it still fails only that stream is lost, the others are declared.
5. Shared status: each participant's assembly is `Recording.takeParts.<userId>` (`backend/src/services/takeParts.ts`); the Recording's status is derived from all parts in one write (any assembling = processing, else any ready = ready, all failed = error).
6. Half-saved retries: a stream is skipped only once marked done (`takeParts.<uid>.streams.<stream>`); otherwise its partial tracks are cleared and it is redone.
7. `finalizeRecordingQueue` upserts its Recording, so retries no longer hit the unique take index. Local DB has no duplicate (projectId, tempRecordingId); check production before the index ships.
8. Camera off falls back to the mic even when the mic shares the camera stream's track, and a track stopped without an `ended` event (LiveKit mute) also rotates (`LocalRecorder.replaceStream`).
9. Stitch temp dir removed on failure. 10. Segments probed 4 at a time.
Also fixed (pre-existing, found in the browser test): after turning the camera off the button flipped back to "Turn off camera", so it could not be turned on again. `LiveKitManager.rebuildLocalStreamsFromPublications` now ignores a muted/stopped camera, and the mic button reads whether the mic track is enabled.

**Verified:** recorder check 43/43 (new: retry, two takes at once, assembly failure, shared mic track, silent camera stop), stitch check 29/29 (new: gap padding, temp cleanup), take-assembly check 27/27 (new: per-participant status, half-saved retry). **Real Chrome** (Playwright, fake devices, real LiveKit, Mongo, R2): record 16.3 s, camera off at 6 s and on at 10 s → 3 segments → one Recording, camera track 16.23 s, "Recording saved" shown after the server reported ready.
**Not yet tested:** Safari, a real network drop mid-take, a host plus guest take in the browser. Test recordings from these runs are on the e2e test account's session.
**Still open from S-1:** slice 4 (crash survival: IndexedDB + timeslice), streaming upload of big stitched files, waveform for later segments, upload ownership checks in `finalizeMultipartUpload`/`completePart`, and the upload path still uses GraphQL (planned REST migration).

## Seats and framing in the stream (2026-11-11, BUILT + verified, committed)
- In the studio's "What viewers see" panel the host or a producer drags one person onto another to swap seats (StreamYard pattern) and clicks a person to frame them: Fill or Fit, and a focus pad that moves the crop (Riverside per-speaker crop, Meet "show full video"). `components/stage/SeatDrag.tsx`, `SeatFraming.tsx`.
- Saved per session, not on the scene (people change every show): `Session.seats { order, look[] }`, socket `stage:swap` and `stage:look` (host or producer only, both people must be on stage). Stage state and room metadata (v3: `host`, `order`, `looks`) carry it, so the stream renderer sits and frames people the same way; v2 metadata still reads.
- Verified with Playwright (host + guest, fake devices): swap in the preview, saved to Mongo, Fit sets `contain`, focus 20/30 on the video, and the egress page (`/egress`, real LiveKit) shows the swapped order and the focus. Test session reset after.
- After the review: `stage:look` writes in one pipeline update (no duplicate looks on quick changes). Re-verified, 9/9 browser checks pass.
- Next: 9:16 canvas, then S1b (brand kit, save scene and setup as templates).

## Setups S1 parity batch (2026-11-11, BUILT + verified, see docs/setups/07)
- Editor: multi-select (click, Cmd/Shift-click, box select, Cmd+A, Esc), align and distribute, Cmd-drag without snapping, named undo with a notice, delete-scene confirm, Scene source (nested scenes travel with the live scene), OBS dB meters (per channel, peak hold, after the fader, fader in dB), filters per source (chroma key, colour, mask, shadow, blur; `components/stage/filters.tsx`), per-scene transitions (cut, fade, slide, stinger; `components/stage/SceneTransition.tsx`) and hotkeys.
- Studio: scene hotkeys; Studio Mode (Preview and Program in the Stream panel, Transition button).
- Saves: `Setup.scenesRev`; stale saves get 409 and the editor offers "Load the newer version" or "Keep mine". Added after a stale tab overwrote the owner's Game night scenes during testing; those were rebuilt by hand (device picks and hotkeys need re-choosing).
- Setups page: gallery of cards (thumbnail, scenes, destinations, last used; rename, duplicate, make default, delete), new setup from a show type with no stream key needed (`POST /api/setups` accepts scenes, destinations optional; `POST /api/setups/:id/duplicate`), detail with scenes managed in place (drag reorder, rename, duplicate, delete, add blank or from a show type).
- Testing rule now: browser tests use a throwaway setup, never the owner's.
- Verified on the recorded stream: fade blends red into blue over 1 s of frames, chroma key removes green, nested scene drawn.

## Setups S1a v3: Streamlabs layout, game audio, widgets, people placement (2026-11-11, BUILT + verified)
- Owner feedback: "too much empty space", "side should be resizable", "gameplay and audio coming, not just widgets", "this placement I didn't like". Research in `docs/setups/07` and `08`.
- Editor: Streamlabs layout with resizable docks (`Splitter.tsx`, sizes in localStorage), Properties only while selected, selection clipped to the canvas, preview with 1 to 12 people.
- Sources: `desktop` (game or desktop sound, picked at go-live), capture cards with `audioDeviceId`, `widget` layer (`components/stage/WidgetView.tsx`), platform widgets as web layers with `widget` set. Device pickers explain blocked or missing devices. Capture helpers in `lib/stage/capture.ts`.
- People: `lib/stage/peopleLayout.ts` (checks `lib/stage/__checks__/people.check.mjs`); grid props `layout`, `fit`, `edge`, `avoid`; `roomForOverlays` in `LayerStage.tsx` shrinks a grid away from titles and banners above it.
- Verified: Playwright (mic accepted and metered, capture card channel, desktop audio, widgets, docks resized and remembered) and the recorded stream (widgets drawn, game audio at -18 dB mean).
- Next: swap seats by dragging, per-person fit and focal point, 9:16 canvas, then S1b and S1c.

## Setups S1a v2: Streamlabs-style scene workspace (2026-11-11, BUILT + verified)
Owner: "this ui sucks", wants "the full thing like Streamlabs", light Cue theme, any source (webcam and more), drag instead of arrows, not only gaming. Research: `docs/setups/07-streamlabs-editor-parity.md` (parity checklist).
- **Workspace:** full screen at `/dashboard/setups/<id>/scenes?scene=` (`components/tape/setups/scenes/SceneEditor.tsx` + `useWorkspace.ts`). Top bar (back, setup / scene, undo, redo, saved, Done); left Scenes (live thumbnails, drag to reorder, double-click rename) and Sources (drag handle, type icons, eye, lock, hover duplicate/delete); centre canvas on a neutral board with an Add source toolbar, quick-add, Crop toggle, Mixer toggle; right sectioned Properties (source settings, Layout with Fill/Centre/90°, Appearance, Crop; scene info and shortcuts when nothing selected). Setups page Scenes tab is now an overview (`ScenesOverview.tsx`) that opens the workspace.
- **Sources:** new types camera (any webcam, device picker, mirror), display (screen/window/tab, chosen at go-live), audio input, image slideshow, web page (https, sandboxed iframe); `AddSourceDialog` (search, groups, detail pane, reuse one from another scene). Layers gained `flipH`, `flipV`, `volume`, `muted` (both schemas).
- **Editing:** right-click menu on canvas and list (`ContextMenu.tsx`: copy, paste, duplicate, rename, Transform submenu from `transform.ts`, order, hide, lock, remove), Cmd+C/V, visible Crop mode, `Mixer.tsx` (live meters via `useLevel`, volume, mute), live device previews in the editor (`useLocalSources`), starter sets for six show types (`templates.ts`, `TemplateDialog.tsx`).
- **Live:** `components/studio/backstage/useSceneSources.ts` publishes the host's webcams and mics for the live scene, and a screen the host picks from the scene strip, as LiveKit tracks `src:<key>` (`sourceKey` in `lib/stage/scene.ts`); people in the call never subscribe to them; `useStageRoom` hands them to the egress page, which draws them and plays their sound at the mixer volume.
- **Verified:** Playwright (fake devices): template add, Add source, camera pick with live preview, drag reorder persisted after reload, flip saved, copy/paste, mixer meter; recorded RTMP stream shows a webcam source scene and a screen-plus-mirrored-webcam scene. Test changes were undone.
- **Not yet:** multi-select and folders, nested Scene source, Edit Transform anchor and bounds, call volume per person, guests hearing the host's extra audio input in the call (only the stream gets it). Then S1b and S1c.

## Setups S1a: OBS-style scenes made of layers (2026-11-11, BUILT + verified)
Owner chose the full editor (docs/setups/06-customization-obs-streamlabs.md, PLAN S1a/b/c).
- **Model:** `backend/src/utils/sceneSchema.ts` (layer types person, grid, screen, image, video, text, colour; percent transform, rotation, crop, opacity, radius, visible, locked; strict sanitiser) on `Setup.scenes`; `Session.live {setupId, sceneId}` (default = host's default setup). Media uploads `POST /api/setups/assets` (R2, images 8 MB, MP4/WebM 100 MB), served by redirect to a signed URL.
- **Live:** `scene:set` socket (host/producer, setup must be the host's); stage-state carries the setup's scene names and the active scene; room metadata v2 carries the active scene for the stream renderer; editing a live setup refreshes sessions showing it.
- **Renderer:** `components/stage/LayerStage.tsx` draws layers (placement via `lib/stage/scene.ts`, 9 checks); `lib/stage/assets.ts` resolves media inside egress.
- **Editor:** Setups page has Scenes and Destinations modes (`?setup=&mode=`). `components/tape/setups/scenes/`: canvas over the real renderer (drag, 8 handles, Shift keeps shape, Alt/Option crops, snapping with guides), scene list, layer list (eye, lock, order, duplicate, delete), inspector (exact values, crop, type settings, media upload), undo/redo, keyboard (Cmd+Z, Cmd+D, Delete, arrows), autosave.
- **Studio:** scene strip (host/producer) switches the live scene; Stream panel draws the active scene.
- **Verified:** editor drag, autosave, undo in the browser; live stream recorded for Starting soon, Game night (title, uploaded logo, rounded host camera in the corner) and Live (grid), and the Stream panel matched.
- **Left in place for the owner to try:** the "Game night" setup (default) with those three scenes; its destination is the local test receiver. One test logo in R2 under uploads/setup-assets.
- **Next:** S1b (brand tokens, widgets as layers, the four templates, save scene as preset, save setup as template), then S1c (filters, transitions, Studio Mode, hotkeys).

## Setups S0: Cue's own stream renderer (2026-11-11, BUILT + verified, see docs/setups/PLAN.md)
- **Live output now testable locally** (docs/local-dev.md "Testing live output locally"): LiveKit with Redis + LAN node IP, Colima, MediaMTX RTMP receiver, LiveKit Egress (`dev/egress.yaml`).
- **Fixed:** egress start always failed with "Invalid URL" (server SDK was given host:port without http://), so Go live had never worked.
- **Renderer:** `components/stage/SceneRenderer.tsx` (pure, percent-based, desktop-ready) + `lib/stage/layout.ts` auto layout (39 checks in `lib/stage/__checks__`). `app/egress` is the LiveKit custom template: subscribes only to people on stage (from room metadata), plays their audio, always paints a background, signals START_RECORDING. Backend mirrors the stage list into room metadata (`mirrorStageToRoom`) and starts egress with `EGRESS_TEMPLATE_URL`.
- **Studio:** "Stream" panel tab shows the same renderer (what viewers see).
- **Verified:** recorded the RTMP output: only the host while a guest waited backstage; both, named, after Bring on; audio present.
- **Next (S1):** Setup model v2 (brand kit, scenes, widgets), layout presets, scene switching, core widgets.

## Setups v1 (2026-11-11, BUILT + browser-verified, uncommitted)
Saved go-live kits (OBS-profile idea, streamer research). `models/Setup.ts` (name, default, quality, destinations), stream keys encrypted with AES-256-GCM (`utils/secretBox.ts`, new env `STREAM_KEY_SECRET`, required in production, dev falls back to JWT_SECRET) and only listed as last 4. REST `/api/setups` (list, create, update keeps keys unless replaced, delete, default, `use` returns keys to the owner at go-live). `/dashboard/setups` (list + editor, platform marks, fixed ingest URLs filled in, where-to-find-your-key help, inline delete confirm); AppBar now Today · Library · Setups (search only where it searches). Studio go-live panel: "Go live with a setup" fills destinations.
- **Not yet:** platform connections (YouTube/Twitch OAuth) for titles, categories, tags and health; these need developer app credentials from the owner. Setup layout/brand and devices. One-click "Go live" from Today with the default setup.
- **Research and plan (2026-11-11):** `docs/setups/` (01 platform connections, 02 scenes/layouts/templates, 03 widgets/overlays/plugins, 04 live chat/audience, README overview, PLAN phases S0 to S6). Awaiting owner review of PLAN.md before building S0.

## Outside the studio: Library v1 (2026-11-11, BUILT + browser-verified, uncommitted)
Structure approved ("continue") from `docs/APP_STRUCTURE_RESEARCH.md`: Today, Library, Setups (+ ⌘K, account menu); no Calendar/Clips/Go live/Analytics pages.
- **Backend (REST):** `GET /api/library` (one item per session, takes grouped; people, track safety, clips waiting, shows) and `GET /api/library/:key` (key = session id or `rec-<recordingId>`; takes with tracks per person, clips). `controllers/libraryController.ts`, `routes/libraryRoutes.ts`, mounted in `server.ts`.
- **Frontend:** shared `components/tape/app/AppBar.tsx` (Today · Library); `/dashboard/library` (shows column, dense list or grid, search with `/`, J/K + Enter); `/dashboard/library/[key]` with modes Overview (plays the camera track, facts, next steps, open in editor), Files (every track per person, status, download), Moments (keep/skip/undo queue, no scores shown). Home links now go to the Library.
- **Not yet:** Setups; Publish mode; recap numbers for streams/webinars (needs go-live data); editor hand-off share link; rename/archive/bulk move; old `/dashboard/projects`, `/schedule`, `/grow`, `/hosting` pages still exist but are no longer linked from the bar.

## Studio backstage v1 (2026-11-11, BUILT + browser-verified, uncommitted)
Research and decisions: `docs/BACKSTAGE_RESEARCH.md` (three user segments; owner picked: land backstage, watch and hear the stage muted, private talk; defaults applied: guests kept apart, v1 = the nine shared needs).
- **Server:** `Session.stage` (guests on stage, persisted; host always on stage), `services/stageState.ts` (stage state, in-memory private talks), `socket/handlers/stageHandlers.ts` (`stage:set`, `stage:all-on`, `talk:start`/`talk:end`, `backstage:status` relayed only to a `studio:<id>:control` room). Host cannot start a talk while recording (their mic is on tape); starting a recording ends the host's talk. Leaving on purpose gives up your stage place; a drop does not.
- **Routing:** `lib/studio/routing.ts` (who hears/sees whom; 22 checks in `lib/studio/__checks__/routing.check.mjs`). LiveKit now `autoSubscribe:false` with a subscription policy, so backstage audio never reaches the stage's browsers (verified: unsubscribed tracks carry no data).
- **Recording:** only people on stage record; brought on mid-recording starts a track, sent back stops it; producers start/stop the room recording without recording themselves.
- **UI:** backstage strip with per-guest cards (preview, mic/camera names, headphones, network, permission problems, Talk, Bring on, Bring everyone on, "Not here yet" with Copy their link); stage tile actions (Talk/talkback, Backstage); guest backstage banner + self preview; "You're on stage" announcement; "Recording starts now" notice worded per place.
- **Fixed along the way:** remote audio elements were keyed by an empty socket id, so with two or more remote people only one was heard; `text-cue-ink`/`bg-cue-ink` was never a Tailwind token (white-on-white text in several studio dialogs) — now `cue-bg`.
- **Verified:** three Chrome windows (host, link guest, producer), 25 checks; two clean runs 25/25 (one earlier run scored 23 without my identifying which checks, likely leftover state).
- **Leftovers done (2026-11-11, verified):** "safe to leave" for guests sent back (banner + host card show saving %, saved, or failed); producer timer shows the room's recording time; email invites whose link isn't opened show in "Not here yet" (member email stored on crew, host-only).
- **Not yet:** later-phase items in the research doc.
- **Next:** the app outside the studio, per `docs/APP_STRUCTURE_RESEARCH.md` (awaiting owner approval of the proposed structure).

## Studio Phase 1 — guests can join, roles are real (2026-11-11, BUILT + browser-verified, committed)
Verified with two and three real browsers (fake media): host + account-free guest + producer in one LiveKit room; host and producer can record; guest sees REC; every person's tracks land in the host's recording.
- **Access list:** `Session.crew[{userId,name,role,joinedAt}]` + `services/sessionAccess.ts` (`roleInSession`, `findSessionRole`, `canUploadTo`). Owner = host; crew = their role; everyone else has no access.
- **Entering:** `POST /api/sessions/join/:token/enter` (`sessionEntryController`). Signed in → joins crew; not signed in → a guest identity (`provider:'guest'`, `guest-…@guest.cue.invalid`, no password) with normal cookies + token. Rate limit 30/h/IP.
- **Two links:** the guest link (`shareToken`) and a producer link (`producerToken`, made on first `GET /api/sessions/:id/invite-links`, host only). No host link exists. Invite modal and empty-room card share `components/studio/InviteLinks.tsx`; the fake "Send invite" email form is gone.
- **Server decides role everywhere:** `getSession` (crew get a trimmed view + `role`), LiveKit token (403 if not on the session; identity forced to the caller's userId; role in metadata), egress start (host/producer), socket `join-studio` (ignores payload userId/role), recording + playback socket events (host or producer).
- **Security gaps closed:** upload IDOR (GraphQL initiate + REST upload require project owner or crew of that project's session; part/finalize/abort/status require own upload; REST track info/download/delete require project owner).
- **Studio:** `/studio/:id` and lobby take role from the server (no `?role=`); lobby CTA "Enter studio" (was "Go live"); producers get Record/Invite/Media but not Go live/End; guests get a REC status pill; tiles show names (from the LiveKit token), header shows the session name; studio emits `join-studio`/`leave-studio`, so session status becomes `active` and guests receive recording-started.
- **One panel system:** single `panel` state (people/chat/media), rail is a tablist, panels open beside the rail (`Sheet` `edge` prop). Brand/Text fake panels deleted, plus 18 dead components/hooks.
- **B2 guest readiness (BUILT + verified 2026-11-11):** each crew entry stores the green room's `check {camera, mic, at}` (`POST /api/sessions/:id/check`, sent by `hooks/useDeviceCheckReport.ts`; mic passes only once real sound is heard). Home booking rows list each person with their furthest step: opened the link, camera and mic checked (or what is missing, in grey), in the studio (presence now carries `userId`). Sessions re-read every 30 s while a booking is within 3 h.
- **Fixed 2026-11-11 (verified):** deleting a recording now removes its tracks, clips, uploads and every stored file (`services/recordingPurge.ts`; checked against R2: 4 of 4 files gone). Deleting a show goes through REST (`DELETE /api/projects/:id`) with the same purge; the home's empty-show cleanup used a GraphQL `deleteProject` that never had a resolver, so it always failed. Guests who open `/dashboard` get a guest page (`components/tape/GuestHome.tsx` via `app/dashboard/layout.tsx`) with a way back to their session and to make an account.
- **Open:** egress stop/update don't check the room; the "Saving your recording…" toast shows during recording for segmented takes; test R2 objects from 2026-11-11 are listed in the session scratchpad (`r2keys.txt`) awaiting the owner's OK to delete.

## Landing page — "The Tape" (2026-11-10, BUILT, uncommitted)

New homepage at `/` (`app/page.tsx` → `components/tape/TapeLanding.tsx`). The previous dark landing is kept at `/preview/dark`; `/preview/tape` redirects to `/`. White page, Funnel Display/Sans, lime = "Cue did this", red = live/problem. Black line-art illustration kit in `components/tape/art-kit.tsx` (dashed strokes must use `settle`, not `draw`: `pathLength` overrides `strokeDasharray`).

**Section order:** Hero (editor card: video + "Cue found 3 moments" panel + tape) → Studio (playable Wi-Fi drop demo with device tiles, comparison, 6 feature drawings) → Live (multistream scene with official logos) → Live clips (phone approval loop) → AI pass demo → Clips scroll sequence → Workers → "Everything else" (brand kit, studio sound, edit by text, languages) → Closing (week calendar) → Footer.

**Decisions (don't re-litigate):**
- No drawn hardware next to real footage (user rejected iMac/mic/laptop drawings three times). Real footage in clean cards; concepts as line drawings.
- Copy says "device", never "laptop".
- Header/footer use a 1440px container; page sections stay 1280px.
- Footage: Mixkit (free commercial licence, no attribution needed) for the podcast. Gameplay is SuperTux (GPLv3, Wikimedia Commons, video by Dexxor) and MUST keep the footer credit. No commercial game footage (GTA, Black Myth, Mario): publisher policies forbid commercial use.
- Platform logos from `simple-icons` (CC0); LinkedIn is a local path (removed from Simple Icons).
- Approval model shown: nothing posts without a yes; autopilot is a per-platform switch; approval arrives as a phone notification.

**Open:**
- Page promises features that are NOT built (AI clipping, post drafting, scheduling, multistream, live clips). Do not deploy publicly before they ship.
- `/pricing` rebuilt in the Tape style (`components/tape/PricingPage.tsx`): tiers from `docs/PRODUCT_VISION.md` (Free, Creator $29, Pro $79, Enterprise from $299), yearly = 2 months free. Owner confirmed only: 14-day trial, 30-day refund, cancel anytime, 2 months free yearly. SOC 2 / AES-256 / PayPal / education-discount claims were removed on purpose; do not re-add without confirmation. Checkout is not wired: plan buttons go to `/signup?plan=...` and `/contact`.
- Privacy, Terms, Cookies rebuilt (`components/tape/LegalPage.tsx` + `legal-content.tsx`) as plain-language DRAFTS describing what Cue actually does (R2 storage, own transcription/translation services, only the two sign-in cookies, no trackers). Marked "pending legal review". Commitments in them that still need owner/lawyer confirmation: delete account data within 30 days, liability capped at 12 months' fees, minimum age 13.
- Contact page rebuilt with a real form → `POST /api/contact` (backend `contactController.ts`, 5/hour rate limit, honeypot, reply-to sender). It answers 503 until `CONTACT_INBOX` and the Gmail SMTP vars are set in `backend/.env`.
- Contact email is the placeholder `support@YOUR-DOMAIN` (`components/tape/site.ts`). The old pages pointed at hello@opus.com, a domain Cue does not own; never restore that.
- `metadataBase` is not set in `app/layout.tsx`, so `og:image` resolves to localhost; set it to the production origin before launch.

---

## Studio design pass — overlay/feedback layer (2026-07-26, IN PROGRESS)

New backlog: **`docs/STUDIO_DESIGN_IMPROVEMENTS.md`** (18 items, D-1…D-18, all code-grounded). Triggered by the reconnecting modal reading as a POC. Root cause found: `components/cue/Modal.tsx` is a good shared primitive that **21 studio overlays ignore**, each hand-rolling `fixed inset-0` — so nothing makes them look like one product.

**Shipped this session** (tsc clean, eslint 0 errors — the only 2 warnings are pre-existing in `CreateSessionModal`/`MinimalMediaPlayer`):
- **D-1**: found **THREE** reconnect UIs. Two rendered *simultaneously* from different state sources (`ReconnectionBanner` in `ResilientSessionWrapper` + `ReconnectingOverlay` in `HostView`) → yellow bar stacked on a full-screen modal, with two attempt counters that could disagree. A third was dead twice over (`display:none` + inverted condition). **Deleted `ReconnectionBanner.tsx`** (zero cue tokens, `⚠️` emoji), deleted the dead `HostView` block, `ResilientSessionWrapper` is now a pass-through. Also deleted orphaned `RejoinModal.tsx` (no consumer, emoji).
- **D-2/D-3/D-5**: `ReconnectingOverlay` rebuilt as an **escalation ladder** — silent for attempts 1-2, non-blocking top-center pill at 3+ (room stays visible), full-screen `alertdialog` only on terminal failure. Framer Motion enter/exit; killed the inverse-meaning progress bar and the `setInterval` dot animation.
- **D-4**: dropped the hardcoded `reason` that restated its own title; wired a real `onCancel` → `/dashboard`.
- **D-6 (trust bug, not just design)**: `SimpleAudioWaveform` drew **`Math.random()` bars** when the analyser failed — a mic meter inventing signal while broken. Now renders an explicit flat baseline.
- **D-8**: `AudioMeter` colored segments by *index*, so it could not distinguish loud from clipping. Rewritten with real thresholds, peak-hold, clip latch, `role="meter"` + aria values.
- Purple purge: `components/audio/` still defaulted to dead `rgba(168,85,247)` opus-purple in 3 files → lime. `AudioMixerPanel`'s `text-green-400` → tokens.
- `ErrorRecoveryModal`: emoji (`💡📋✓`) → lucide icons, added Framer motion + Esc + `alertdialog`/`aria-modal`, clipboard now confirms ("Copied").

**Process change (2026-07-27, applies to ALL future UI work):** new **`design-inspiration` skill** — mandatory first step before building or restyling any UI. Establish how best-in-class products (Discord, FaceTime, Meet, Linear, Riverside, Loom, Figma) solve that exact problem, extract the *behavioral* pattern (never the pixels/brand), then build in cue/lime via `studio-ui`. Includes a 10-item anti-pattern checklist (full-screen modal for transient events, progress bars filling toward failure, `window.alert`, emoji-as-icon, fabricated data on failure, no resolved state, dev language shipped to users…). Wired into `CLAUDE.md` + `studio-ui`. Name the reference product in a comment on the component so the reasoning survives.

**D-19 ✅ SHIPPED — camera-tile reconnect, Discord/FaceTime pattern:** `components/studio/TileConnectionState.tsx`. Per-tile state instead of room-level: dim the frozen last-good-frame (`bg-cue-bg/45`) rather than covering it, compact `cue-warn` pill, escalates only after 1.5s (blips get no UI), and a "Back" confirm that fires only if a drop was actually shown. Replaced two opaque `bg-black/70`-style overlays in `VideoTile`. Also killed `'No stream - check console (F12)'` shipped to users. **Bug found while wiring:** `ResilientStudioContext.tsx:279` discarded the participant id and wrote every participant's quality to the one room-level `connectionQuality` — a guest's poor link read as the host's own. Now per-participant (`connectionQuality` on `StudioParticipant` → `ParticipantGrid` → `VideoTile`), room indicator uses only the local user. Clean split: `TileConnectionState` = someone else dropped, `ReconnectingOverlay` = you dropped.

**D-9 ✅ SHIPPED — the join/loading moment (Linear/Loom/Vercel):** `components/studio/StudioLoading.tsx` replaces all five studio spinners with a **skeleton of the destination** (Linear: the eye knows where content lands; Loom: chrome arrives before media, so joining reads as the room assembling) + a 6s slow-path escalation (Vercel: a stall the user can't see is what erodes trust — this route hung silently forever on KI-14). Two variants, `room` and `lobby`, because a mismatched skeleton is worse than none. **"Determining your role…" deleted** — the effect always falls through to `'guest'`, so it was unreachable. Left `app/join/[token]` alone: small inline spinner in an already-rendered card, which is correct.

**D-11 ✅ SHIPPED — one z-index ladder** in `app/globals.css`, by role: `--z-panel:50` · `--z-ambient:60` · `--z-assurance:70` · `--z-dialog:80` · `--z-toast:90` (above dialogs so a modal action can still confirm) · `--z-delight:100` · `--z-blocker:110`. Two *real* collisions fixed, not renumbered: (1) `ToastContext` and `RecordingSafetyOverlays` both pinned `bottom-4 right-4` and physically overlapped → **toasts moved to bottom-center**, slide direction corrected `x:100`→`y`, added `role="region"`/`aria-live`; (2) `FloatingEmoji` used `zIndex:9999+index` while `position:absolute` inside a tile (meaningless in a local stacking context) → `10+index`. `AnnouncementModal` `z-[200]` and `cue/Modal` `z-50` → `--z-dialog`.

**D-12 ◐ IN PROGRESS — the overlay primitives now exist.** `components/cue/`: `overlay.ts` (`useOverlayBehavior` = Esc + focus trap + focus restore + scroll lock; `useOverlayMotion` = reduced-motion-aware variants), upgraded `Modal` (+ `description`/`aria-describedby`, `role="alertdialog"`), new `Sheet` (non-modal by DEFAULT — chat/participants are reference surfaces you work behind; trapping focus there would strand keyboard users away from the call controls), new `StatusPill` (extracted after hand-writing the same pill 3×), new `ConfirmDialog` (`useConfirm()` with confirm-like ergonomics). **This closes D-16 + D-17 for every future consumer at once** — before it, 1 of 19 overlays had Esc and *zero* had a focus trap or `aria-modal`. Migrated: `ParticipantsSidebar`→`Sheet` (also dropped a `bg-black/30` backdrop that dimmed the room just to read a list), `EndSessionModal`→`Modal`, reconnect pill→`StatusPill`. **Remaining: 6 sheets + 5 modals.** Full audit (shapes, mount points, per-file a11y gaps, and the 3 genuine "leave hand-rolled" cases with reasons) is in `docs/STUDIO_DESIGN_IMPROVEMENTS.md` D-12.

**D-13 ✅ + D-15 ✅ — dead code and native dialogs purged.** Deleted 4 orphan overlays, **1,144 lines**: `EnhancedStudioSettingsPanel` (302), `StudioSettingsPanel` (166), `AnnouncementModal` (319), `AddSourceModal` (357) — all verified zero-reference by word-boundary grep. `CleanStudioSettingsPanel` is the surviving settings panel. **The studio now has ZERO `window.alert`/`confirm`** — the audit found far more than the doc recorded (7 alerts + 5 confirms, including "End session for everyone? This cannot be undone." as a *browser* dialog, which also blocks the JS thread during a live call). All routed through `ToastContext` or the new `useConfirm`. `EndSessionModal` rewritten: it warned 3× in raw Tailwind reds; now states the blast radius once with `cue-danger`, per Linear/Stripe/GitHub. Emoji-as-icon gone from user-facing studio UI (`FrameManager` `💡` → lucide). Note `BrandSidebar`'s emoji array is a legitimate *picker* — content, not iconography.

**Still out of scope (logged, non-studio):** `components/modals/UploadFileModal.tsx` (3 alerts), `app/contact/page.tsx`, `app/components/GoogleOneTap.tsx`, `app/editor/[id]/components/TrackList.tsx`.

**D-12 ✅ COMPLETE — all 14 overlay shells migrated.** Esc, focus trap, focus restore, scroll lock, reduced motion and the z-index ladder are now defined in exactly one place. Notable calls made along the way:
- **`Sheet` non-modal vs modal is a real distinction, not a default.** Non-modal (room stays live behind): `ChatSidebar`, `ParticipantsSidebar`, `Brand`/`Text`/`MediaSidebar` — reference surfaces you pull from *while* running the room. All five previously dimmed the whole room with `bg-black/30` just to read a list or grab a logo. Modal: `LiveStreamPanel`, `CleanStudioSettingsPanel` — you go there to enter settings and commit.
- **`Modal` gained `bare`** so split-pane dialogs (`VisualEffectsModal`, `AllSettingsModal`) join the system instead of being permanent exceptions: skip the Panel chrome, keep all the behaviour. Both had been classed "leave hand-rolled" only because Modal was too opinionated.
- **`Sheet` gained `bodyClassName`** for content owning its own scrolling (chat: scroll container + pinned composer).
- **Two modals were genuinely broken, not just inconsistent** — `RecordingSettingsModal` and `RecordingAnalyticsModal` had scrim styling on the flex container with no `onClick` and no Esc, so one button was the only exit from either.
- **`CleanStudioSettingsPanel`** was the risky one. Its dropdown click-catchers stay at local `z-40`/`z-50` deliberately: Sheet's panel is transform-animated, so it creates a containing block *and* a stacking context, and those values resolve relative to the panel. Promoting them to ladder tokens would have split catcher and menu across contexts and broken dismiss. `--z-sheet` turned out to be unnecessary for the same reason.
- **Three `if (!isOpen) return null` guards removed** (`ChatSidebar`, `AllSettingsModal`, others) — they bypassed `AnimatePresence`, so those surfaces could never animate out.
- **`InvitePeopleModal` rebuilt**: carried 10 raw hex colors including `#8b5cf6` purple as its primary button. Its "Send invite" button called an **empty function** — looked functional, silently did nothing. Now honestly labelled "not yet available", pointing at the link that works.
- `LiveStreamPanel` token drift swept (`bg-red-500`/`text-yellow-400`/`text-white`/`placeholder-gray-500` → tokens).

**D-14 ✅ — the "Recording saved" pill. Was THREE bugs in the same path, and two were worse than the reported one:**
1. `checkAllComplete` called `active.clear()` *then* `emitProgress()`, so the final stats event was computed from an empty map — `completed:0`, `totalSize:0`. The pill gates on `completed > 0`, so it could never confirm. (The reported symptom.)
2. `onError` set `status:'failed'` but never called `checkAllComplete`. A failure on the **last** outstanding track therefore left the run permanently unsettled: no complete event, no final stats, pill stuck indefinitely.
3. **The serious one.** `waitForUploads()` resolves on *settled* — uploaded **or** failed, as its own docstring said — but `stopRecording()` treated it as success and called `clearActiveRecordingMarker()` unconditionally. That wiped the only durable record that footage never reached R2, on exactly the runs where it matters. It now returns the failure count; the marker survives a failed run.

Failed uploads also get their own persistent `role="alert"` pill (no auto-dismiss, manual close) — previously the pill just vanished, so a failed save looked identical to a successful one. The success pill is gated on `failed === 0` too, since "Every track reached the cloud" was a lie on a partial failure.

**Verification method worth reusing:** no test runner exists in this repo, so the settle path was replayed against a harness mirroring the real class (`scratchpad/settle.mjs`) — 11 assertions across all-succeed / last-track-fails / all-fail. Reverting to the old ordering fails 4 of them, which is what confirmed the fix addressed the actual bug rather than a plausible-looking one.

**D-18 ✅ — token sweep done.** `UploadControls`, `StorageEstimate`, `RecordingQualitySelector` off `bg-[#2a2d45]` (a *cold* blue-grey — that's why it clashed with the warm `#0B0A0A` surfaces), `bg-[#1E1C1A]` (which is `cue-raised` spelled as hex), a `#8b5cf6` purple toggle, and traffic-light status colors. **Gotcha:** those three files are CRLF; a naive Python rewrite normalized them to LF and showed all 964 lines as changed. Restore endings after scripted edits, or the diff is unreviewable.

**D-10 ◐ — high-stakes half done (`cc75614cf`).** The audit caught my own D-12 migration not fully landing: `HostView` mounted **7** migrated modals behind a second `{showX && …}` gate, which unmounts the `AnimatePresence` before `exit` runs — they animated in and hard-cut out. **Two gotchas that will recur:** (1) an outer `{flag && <Modal isOpen={flag}/>}` defeats the modal's own exit — mount unconditionally, let `isOpen` drive it; (2) clearing the *data* a modal renders unmounts it just as effectively as the flag, so defer teardown past `MODAL_EXIT_MS`. Also fixed the two largest hard cuts: `RecordingIndicator` (the top-center "am I recording?" pill) and `Teleprompter` (full-screen scrim). Remaining items are low-stakes in-panel states, itemised in `docs/STUDIO_DESIGN_IMPROVEMENTS.md` D-10 — safe to batch, no need to block on them.

---

## STUDIO — functional gaps audited (2026-07-28)

New: **`docs/STUDIO_FUNCTIONAL_GAPS.md`** (S-1…S-9, every claim with file:line). The design pass covered how the studio *looks*; this covers what it *does*. Key framing: now that the UI is polished, the product **feels more capable than it is**, which makes the gaps more dangerous, not less.

**S-1 is a correctness defect, not a missing feature — a mid-recording reconnect silently TRUNCATES the recording.** `LocalRecorder` runs with no timeslice (`LocalRecorder.ts:166`), so when a stream goes inactive `handleStreamInactive()` calls `stop()`, and the orchestrator treats that partial blob as the **final** segment and finalizes on it. A tab crash loses the recording entirely (chunks are memory-only). `replaceStream()` correctly **throws** rather than corrupt, so nothing replaces the stream on reconnect at all. The polished reconnect overlays + `query-recording-state` resync actively disguise this — resync only helps if the JS context survived. Fix = timeslice → segment uploads → ffmpeg stitch (LAUNCH_READINESS 4.2, ~6-10h); it also unblocks in-room device switching, real pause/resume, and overlay burn-in.

**Complete-looking UI whose payload is discarded** (same class as the "Review 3" button that had no `onClick`): Brand/Text overlay sidebars throw the picked element away (`HostView.tsx:431-432`); `update-layout` backend handler has zero frontend emitters and `DynamicLayoutRenderer`/`LayoutPanel` have zero importers; `lobbyWaitingRoom` toggle controls nothing (`Session.waitingRoomEnabled` never read); host-mute handler built but unreachable (no emitter, no listener); `Participant.permissions` written on approval, never enforced.

**Done immediately (`5697d5182`):** deleted `pauseRecording`/`resumeRecording` from `RecordingContext` — they only called `setRecordingState`, flipping the label to PAUSED while the MediaRecorder kept rolling. Zero consumers so never user-visible, but a loaded gun for whoever added a pause button next.

**Recommended order** (full table in the doc): S-4 keyboard shortcuts + `?` overlay (cheapest real win, frontend-only) → S-3 make overlays honest → S-6 host mute/remove (backend half-built) → **S-1 if shipping to users matters most** → S-7/S-8 plumbing.

### S-1 started (2026-08-06)

**Step 1 ✅ SHIPPED (`627c4ce67`) — truncation is now LOUD, though not yet fixed.** A dying stream mid-take used to finalize the recording and the UI reported "Recording saved · every track reached the cloud" — true about the upload, a lie about the recording. Now the flag rides `LocalRecorder → onComplete → PerStreamProgress → UploadStats → RecordingSafetyOverlays`, which shows a distinct "Recording saved, but cut short" pill; the plain success pill is gated on `truncated === 0`; and `stopRecording` keeps the crash marker on a truncated take too. The **flag-before-stop** ordering is load-bearing (`onstop` reads it when handing off the blob) so `__checks__/truncation-signal.check.mjs` asserts it, including a wrong-order case that must fail.

**Full plan reviewed and written into the doc — it corrected two of my earlier claims:**
1. **R2 keys do NOT collide.** `r2Service.ts:80` keys by uuid and ignores the worker's filename, so segments already can't overwrite. What collides is `fileName` → `Recording.name`, so N segments would produce N *identically named* Recordings. **The problem is grouping, not keys.**
2. **`recordingClientId` already exists, is already indexed, and is already written on every recording upload** (`MultipartUpload.ts:14,48`) — read by nothing. It's the grouping key, already plumbed end to end. The single bug site is `multipartUploadResolvers.ts:78`.

**Slice 1 (timeslice) attempted and DELIBERATELY REVERTED — do not re-apply without runtime proof.** The "concatenation is byte-identical" reasoning is sound but unproven, and that line runs on *every* recording, so a wrong assumption corrupts all captures instead of failing loudly. `playwright` isn't a dependency and headless Chrome with a fake device recorded **0 chunks**, so my harness proved nothing. Verification recipe is in the doc: real app over `dev:https`, real camera, `ffprobe` the R2 blob, check Chrome *and* Safari.

### S-1 slices 2 + 3 + 3b BUILT (2026-11-10, uncommitted) — a lost stream no longer ends the take

Design: the recorder works in **segments**. A recorded track dying (reconnect, device switch, camera off, permission revoked) closes the segment and uploads it immediately; recording resumes in a new segment when LiveKit reports a replacement (`ResilientStudioContext.onLocalStreamsReady → recordingOrchestrator.updateStreams`). A camera take falls back to the mic while the camera is off. Segment uploads carry `streamType/segmentIndex/segmentStartMs`; `finalizeMultipartUpload` no longer mints a Recording for them. After Stop, once every segment landed, the client calls `POST /api/recordings/takes/:clientId/complete {streams:{camera:n,...}}` → 409 listing missing indexes (never stitches across a gap) or 202 → `takeAssemblyQueue` downloads, stitches (`takeStitchService`: concat DEMUXER + stream copy when params match, re-encode with letterbox/black/silence fill when they don't, duration guard rejects short output), uploads, and builds **one Recording per session take** — host and guests share the host's take id, tracks are `take-<userId>-<stream>`, unique `(projectId,tempRecordingId)` index + E11000 read-back handles parallel assembly. Camera + screen now land in one Recording (before: one Recording per upload).

Verified: `backend/src/services/__checks__/take-stitch.check.mjs` (21, real ffmpeg, proves `concat:` protocol drops segments), `frontend/lib/recording/__checks__/segmented-take.check.mjs` (31, REAL orchestrator+recorder vs fake MediaRecorder; replaces the retired settle-path/truncation-signal mirror checks), `backend/src/queues/__checks__/take-assembly.check.ts` (20, live Mongo `opus-e2e` + Redis + R2 + ffmpeg, cleans up). tsc + eslint clean both sides (the 1 frontend eslint error is pre-existing in `scripts/recolor-lottie.js`).

**NOT yet verified: a real browser.** Needs `npm run dev:https`, a real camera, Chrome AND Safari: record, toggle camera off/on mid-take, drop network briefly, stop → one Recording, ffprobe the camera track. Until then the tracker keeps this item at `partial`.

Known follow-ups (not done): (1) **sync** — gaps between segments are not padded, so after an outage that participant's track is shorter than wall-clock; `segmentStartMs` is stored for padding; (2) `uploadToR2` buffers the whole stitched file in memory — switch to a streaming upload before long takes; (3) `finalizeMultipartUpload`/`completePart` don't check the upload belongs to the caller (pre-existing; security review); (4) waveform generator only covers the first segment; (5) slice 4 (IndexedDB + timeslice) still owns crash survival.

**Next on S-1:** browser verification above, then slice 4. (Historical plan for slice 2 follows.) Slice 2 (segment lifecycle, frontend only — `flushSegment`/`buildRecorder`, a `closingSegment` discriminator, and an authoritative `onRecordingEnd`, since `isFinal` alone races). Then slice 3, which is the one that actually fixes truncation. Note honestly: slices 1–3b fix truncation only — **crash survival needs slice 4 (IndexedDB)**; with no reconnects there's exactly one in-memory segment, so a tab crash is still total loss.

---

## AI ENGINE — Clipper backend STARTED (2026-07-28)

Took Option A below and built the first real backend for the AI engine. **The Clipper now has a working detection pipeline** — no longer mock. Two commits: `4cec1baae` (model + detector) and `d457a30e1` (queue + REST).

**What exists now:**
- `models/Clip.ts` — clips are **proposals**, not artifacts: rows land `status:'suggested'` with no media, because cutting video is the expensive step and most suggestions get discarded. Unique index on `(recordingId, startSec, endSec, detectorVersion)` makes re-detection idempotent.
- `services/clipDetectionService.ts` — pure, deterministic, no I/O. Scores transcript windows: pace 30 / hooks 30 / questions 15 / confidence 15 / length-fit 10, then greedy NMS drops >50% overlaps (without it you get N near-identical windows over one good 30 seconds). Boundaries snap to **word edges** from the existing word-level transcript timestamps.
- `queues/clipDetectionQueue.ts` — tail of the cascade, chained from `transcriptionQueue` via lazy import, best-effort so it can't fail a transcript. Uses `env` not `process.env.REDIS_*`.
- `controllers/clipController.ts` + `routes/clipRoutes.ts` — `GET /api/clips`, `POST /api/clips/detect` (202 + jobId), `PATCH /api/clips/:id`. Ownership enforced in-query via denormalised `userId`.

**Deliberate naming:** the field is `score`, not `virality`. It ranks transcript signals; it does not predict performance. The mock UI's invented "virality 94" is what this replaces, and overclaiming again would repeat the P0-1 honesty problem.

**Verified at runtime, not just tsc:** server boots with the queue registered; routes 401/400/404/200 correctly; detector run against the **real transcripts in the local DB** produced sensible word-aligned non-overlapping clips (top scores 57 and 54 on two real recordings) and correctly returned zero for a 60s recording containing two words. Standalone check: `npx tsx src/services/__checks__/clip-detection.check.ts` (10 invariants; caught two real bugs on first run — `toFixed(2)` rounding moved cuts off the word boundaries snapping had just established, and titles were taken from a window's first sentence so a clip whose hook landed mid-window got titled with its filler opening).

**Measured limitation, recorded in the code:** hook phrases are tuned for opinion/creator speech and scored **0** on every real transcript here (technical walkthrough, interview practice). Pace/confidence/length still rank those, but the hook component contributes nothing on expository content. Widening that signal is the next tuning step — not reweighting.

**Slice 3 ✅ SHIPPED (`550f5d0e4`) — the Grow page reads real clips.** `hooks/useClips.ts` + `types/clip.ts` + `components/cue/dashboard/ClipReviewSheet.tsx`. The Clipper card's count, summary and CTA all come from `GET /api/clips`; the activation checklist's clips step likewise. Found while doing it: the "Review 3" button had **no `onClick` at all** — a dead affordance asserting work the product hadn't done.

Design rule established here, worth keeping: **the score is never shown alone.** The sheet renders pace / hooks / questions / transcript-confidence alongside it, and the copy says it ranks what's worth reviewing, not how a clip will perform. A bare number invites reading it as a prediction, which is exactly what "virality 94" did. Keep/discard only — no Download or Post button, because rendering isn't built and offering it would repeat the same lie one level down.

**Verified against a live stack** (seeded a real recording to the test user): detection queue → detector → Mongo (10 clips, top score 57); `GET` returns them with full signals; `PATCH` discard 200 and list drops 10→9; rename 200; empty patch 400; **re-detect created 0 / updated 10** and the discarded clip stayed discarded — which is the point of keeping the row rather than deleting it.

Note: `components/redesign/ClipRail.tsx` is landing-page marketing art on the abandoned `flame`/`ink` tokens — NOT a product surface. Leave it to the landing retheme; it isn't part of the engine.

**Slice 4 ✅ SHIPPED (2026-09-17) — render on keep. The review sheet now has a Download button that works.**

`services/clipRenderService.ts` (ffmpeg cut to 1080x1920) + `queues/clipRenderQueue.ts` (R2 download → cut → R2 upload → `ready`) + `POST /api/clips/:id/render` + `GET /api/clips/:id/download` (presigned; the bucket stays private) + `useClips.renderClip/getDownloadUrl` + the sheet's per-clip Keep → Rendering… → Download ladder.

Design reference (Vercel deploy states / Descript export / Linear optimistic actions): the job's state lives ON the clip row and the sheet stays usable while it runs. **No percentage bar** — ffmpeg gives no progress for a cut this short and a bar filling toward an unknown finish is on the anti-pattern list. **Still no Post button** — publishing isn't built, and offering it would repeat the overclaiming this surface exists to undo.

Calls made, worth keeping:
- **Re-encode, don't stream-copy.** `-c copy` would snap the cut to the previous keyframe (up to a GOP late) and lose the hook the detector selected the window for. Paying the encode IS the feature. ~570ms for a 5s clip.
- **Camera track preferred over screen share** as the render source: a vertical crop of a screen share is usually unreadable, a camera framing survives it. Falls back to any ready video track.
- **Center crop, `cropBias` adjustable.** Speaker-aware framing needs face/active-speaker data we don't have; a confident auto-crop framing the empty half of a two-person recording is worse than a predictable one. Auto-framing is its own slice.

**THREE real bugs found while building, all now pinned by checks that fail when the fix is reverted (verified):**
1. **Unescaped commas in the ffmpeg filter.** `min(iw,ih*9/16)` — a comma separates filters in a filtergraph, so ffmpeg parsed `min(iw` as a filter name: "No such filter". **Every render would have failed.** My earlier manual test passed only because I'd hand-escaped it in the shell; the service hadn't. Escape commas inside any `min()`/`max()` in a filter expression.
2. **A cut starting past the end of the source exits 0** and writes a valid ~261-byte MP4 with no frames. Without `assertUsableOutput` that empty file would be uploaded and offered as a ready clip. ffmpeg's exit code is not proof of media.
3. **Clip stuck in `rendering` forever** (caught by `studio-reviewer`, not by me): the controller flips status before queueing, so a Redis failure left the row `rendering` with no job — and the duplicate-press guard then rejected every retry. Now reverted on enqueue failure.

**Verified against a live stack, twice** (before and after the review refactor): real R2 upload → real Bull queue → ffmpeg → R2 → Mongo `ready` → downloaded back and ffprobed at **1080x1920, 5.000s, audio intact** → presigned URL valid. Failure path too: a clip with no ready video track lands in `error` with a reason instead of sitting in `rendering`. Test artifacts removed from the bucket.

Checks: `src/services/__checks__/clip-render.check.mjs` (16 assertions; bundles and runs the REAL service against generated media — no fixtures, no Mongo, no R2) and `src/controllers/__checks__/clip-render-enqueue.check.ts` (the stuck-rendering state machine; needs local mongod + Redis).

**Next slices, in order:**
1. **Widen the hook signal** before more weight tuning — measured at 0 on every real transcript in this DB (see the limitation note in `clipDetectionService.ts`).
2. **Clip preview in the sheet.** The file exists and is presignable, but the only way to see a cut is to download it. A small inline player is cheap now.
3. **Then Publisher** (posting APIs), per the build order the mock UI itself specifies. Still zero backend: no `Post`/`SocialAccount` model, no posting route.

---

## THE DECISION POINT (2026-07-27) — resolved: took Option A

The studio design pass is effectively done. `LAUNCH_READINESS.md` and `CLAUDE.md` disagree about what comes next, and it should be settled deliberately rather than by drift:

**Option A — build the AI engine (the moat).** Per `CLAUDE.md` this *is* the product; capture is just the front door. Verified state of the ground: **no `Clip`/`Post`/`SocialAccount` model, no clip or publish route — zero backend.** But the foundation is better than the docs imply:
- `Transcript` already stores **word-level timestamps** (`ITranscriptWord{start,end,text,confidence}`) — exactly the input a moment-detector needs, and it means clips can cut on real word boundaries.
- `fluent-ffmpeg` is already a backend dependency and ffmpeg is installed.
- There's a working BullMQ cascade to extend (`finalizeRecording → audioExtraction → waveform → transcription → …`); a `clipDetection` queue follows the existing `waveformQueue` pattern.
- `Track` rows carry real R2 keys + `duration` + `status:'ready'`, so a cutter has a source file.
- The mock UI already specifies the build order (`app/dashboard/grow/page.tsx:22`): **Clipper first** — "real-ish now (we own recordings + the clip pipeline)" — then Publisher, then Engager.
→ First real slice: `Clip` model + `clipDetectionQueue` that scores transcript windows and cuts with ffmpeg, replacing `ClipRail`'s fake virality scores with real ones.

**Option B — ship the studio.** `LAUNCH_READINESS.md` lists remaining reliability edge cases; P0-3 verified only the happy path.

Recommendation: **A**. The studio is verified end-to-end and now well-designed; the engine is the differentiator and is still 100% mock, which is also the biggest honesty gap left in the product (`ClipRail` shows invented virality numbers).

**Also open, unrelated to either:** `--opus-*` retheme (~100 refs, see kill-list), non-studio `alert()` cleanup (`components/modals/UploadFileModal.tsx` ×3, `app/contact`, `app/components/GoogleOneTap.tsx`, `app/editor/[id]/components/TrackList.tsx`), and the queue-layer `process.env.REDIS_HOST` hygiene sweep.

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
- [x] ~~Delete orphan tokens (`--opus-*`, `--ck-flame`)~~ **CORRECTED 2026-07-27 — do NOT do this as a cleanup.** The old note claimed `opus-purple/gold` "weren't even in tailwind config, so those classes were rendering as nothing." Both halves are false: they ARE in `tailwind.config.ts`, and they're referenced **~100 times** across the landing pages, marketing pages (`about`/`about-us`/`pricing`/`contact`/`terms`/`privacy`/`cookies`/`verify`), `app/editor/*`, and the old `components/dashboard/` tree. Deleting the tokens breaks all of it. Retheming those surfaces to cue is a real project, not hygiene — file it as one when the landing direction is settled. (`--ck-flame` is genuinely unreferenced and can go with it.)
- [x] Orphaned animations removed (`d8f882e9d`): `fade-in`, `slide-in-right`, `slide-out-right`, `shimmer`, `scan`, `gradient-xy` — plus their keyframes. Also fixed `.spinner` in globals.css, which was rendering **purple** in `app/editor/[id]`.
- [ ] Guard/remove `preview/*`, `/style`, `canvas-poc`; delete dead `Sidebar.tsx`; add Schedule to `DashboardShell` nav; merge `/about-us`; fix `/careers` + `#demo`.
- [x] ~~Retheme the 3 excluded studio files~~ — `DeviceSelector` and `VisualEffectsModal` were already on-token (verified); `VisualEffectsModal` now also runs on `cue/Modal`.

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

- **Launch plan:** (Decided 2026-11-10.) Target **2027-01-31**, reviewed then and moved again if needed. **No feature is cut or hidden — build strictly by priority P0 → P1 → P2 → P3.** Full scope is 243 items / 804–1,354 dev-days (code-verified inventory, live in the tracker: https://claude.ai/artifact/91yiYFVEY4kKoRoQxgqGv8 — update statuses there as work lands). P0 alone is 73–132 dev-days vs ~46 dev-days of one-person capacity to Jan 31, so P0 needs ~1.6–2.8 devs. Start platform app reviews (TikTok audit, Meta review, YouTube verification, LinkedIn) immediately — 2–6 weeks of calendar time each.
- **Naming:** Project→"Studio", Session→"Recording" in UI copy only. DB stays Project/Session. (Decided 2026-06-11.)
- **Accent:** LIME `#C7F000`, not orange. Final. (Decided 2026-06-10.)
- **Recording model:** single-blob; page refresh = data loss, accepted for now. Chunked-survival deferred. (Decided 2026-05-18.)
- **WebRTC:** LiveKit only; simple-peer deleted. (Decided 2026-05-18.)
- **Motion stack:** (Decided 2026-11-10.) In-product rendered motion (animated captions, lower thirds, hook/CTA overlays, intros/outros, audiograms, quote graphics) = **HyperFrames** (Apache-2.0, HTML+GSAP rendered to MP4 server-side; plugin installed, telemetry off via `HYPERFRAMES_NO_TELEMETRY`). Not Remotion: its free licence stops at 3-person companies. Landing/UI motion = **Motion** (`framer-motion`, MIT, already a dependency) + `lottie-react` for designer-made vectors; docs via context7. Skipped the paid Motion+ AI kit and unofficial Motion skills. Official GSAP skills (`gsap-*`, MIT) copied into `.claude/skills` (HyperFrames is GSAP-based; ScrollTrigger for landing). Landing building blocks, licences verified: Magic UI + Motion Primitives (MIT), React Bits + Animate UI (MIT + Commons Clause: OK inside Cue, never resell the components), Paper Shaders (Apache-2.0) for shader backgrounds, Lenis (MIT) smooth scroll, react-three-fiber/drei (MIT) only if 3D is needed. Clip engine references: openshorts (MIT) for face-tracked reframe/split layouts, MediaPipe (Apache-2.0) face detection, faster-whisper (MIT) / whisperX (BSD-2) for faster word timestamps + diarization. Skipped Impeccable (downloads an unreviewable binary at runtime + telemetry) and the ui-ux-pro-max / taste design skills (would fight the locked cue design system). Full feature/estimate tracker: https://claude.ai/artifact/91yiYFVEY4kKoRoQxgqGv8

## Known latent bugs (from restructure, unfixed)

- `chunkUploadController` enqueues `tempRecordingId` but consumer reads `recordingId` → `undefined` at runtime.
- `createRecordingFromUpload` sets `projectId` but not `sessionId` on the Recording.
- Stale REST `POST /api/recordings` (chunk-based) unused by new multipart flow but still present.

## Runbooks

- Local dev boot: `docs/local-dev.md` (Docker: Mongo + Redis + LiveKit; 3 Python services; backend; frontend).
- Launch plan + 13 known reliability issues: `LAUNCH_READINESS.md`.
