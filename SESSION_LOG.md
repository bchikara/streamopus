# Session Log — handoff for the next session

Plain record of what got done, so any session (any model) continues without re-deriving. Read this after `CLAUDE.md` and `STATE.md`. Newest session at the top. Nothing here is at risk — it's all committed; this is the *narrative*, not the source of truth (that's the code + `STATE.md`).

---

## Session — 2026-12-10 (growth loops and the embeddable player)

**Asked** to build tracker items gap-growth-loops (P1) and stream-embed-player-chat (P2). Research first (design-inspiration): StreamYard/Riverside guest end screens (one line, after the upload, sign-up already filled), Loom's "Made with Loom" (small, links back, removable on paid), Dropbox/Riverside referrals (link, three counts, reward stated plainly), YouTube/StreamYard On-Air/Restream embeds (code with options, chat beside, registration links out).

**Built:** guest end screen sign-up with name and invited address (`?i=` in the guest's own invite link), credited to the host; referrals (profile code, signed first-touch cookie, refusals for self/mailbox/company domain/same card/refund, reward off until the owner sets it); "Made with Cue" on public pages, embed, export end card and podcast notes; embeddable player with per-embed CSP frame-ancestors, registration-gated or public with the audience chat, postMessage events. Checks growth-rules, end-card-render, growth-db, frontend embed; e2e `growth-loops.spec.ts`, `embed-player.spec.ts`; export specs add `endCardSec()`.

**Pick up here:** STATE.md START HERE (2026-12-10), OWNER_ACTIONS 3.22 and 3.23.

---

## Session — 2026-11-12 evening (studio passes 2-4, performance; paused for the weekend)

Owner reviewed the studio from screenshots several times; each round was rebuilt and pushed piece by piece: docked panels, Scenes tab and Program/People stage, Go live dialog, one Settings dialog, chat quick messages, soundboard, invite seat, dock camera/mic menus, mirror controls (self view, per person, person and grid layers), joining screen, reaction picker, dropdown style. Real bugs found on the way: capture was always 720p (4K and 1080p were only bitrates); the studio ignored the green room's chosen devices; the setup schema dropped Mirror on save; hidden setup sources kept their device open and metered; the green room leaked camera/mic streams and re-rendered at 60 fps (measured with Playwright: 6 tracks → 2; studio and a 4-minute recording stayed flat).

**Pick up here:** `STATE.md` → START HERE (weekend list).

---

## Session — 2026-11-12 later (green room and studio redesign, research-led)

**Owner asked** to rework the studio in the light tape look, keep only what people need, and base it on what podcasters, streamers, gamers and webinar hosts actually ask for. Research (~240 reviews, OBS idea votes, GitHub issues, HN) is in `docs/redesign/STUDIO_RESEARCH.md`; the owner chose "stage first".

**Built and verified:** crash survival (`0494f5bb2`), calm home upload line, green room (`a9bfbecc7`), readable `/studio/<show-name>` addresses, research doc (`6732f164d`), then the studio call screen: honest status line, real live chip, labelled dock, mute you cannot miss, levels on tiles, People panel with hand queue and Mute everyone. Fixed the host recording clock stuck at 0:00 and toasts covering the dock.

**Second pass (owner screenshots):** the owner disliked the first pass (floating panels with a gap, shadowed invite card, scene chips under the stage, old Chat/Sounds/Settings/Live screens) and rejected a design-question round: "build it". Rebuilt each piece and committed it on its own: Go live dialog, invite, chat, sounds, backstage, home empty state, docked panels + Scenes tab + one Settings dialog, recording options. Removed dead or fake controls (transcript language, recording mode, coming-soon settings tabs, unused end dialog, sample episode).

**Pick up here:** owner reviews; then `docs/redesign/STUDIO_RESEARCH.md` → "Still open" (mid-call camera/mic switching, Safari, remaining old overlays). S2 still waits on the owner's Twitch and Google apps.

---

## Session — 2026-11-12 (finished-show recording)

**Asked to continue** with the tracker's `scene-compositor` (P1). Talked it through with the owner first: Cue already records each person; the gap was one video of the show as viewers saw it. Owner: make it an option.

**Built and verified:** "Also save the finished show" switch in a caret menu next to Record (saved per session). The server records the program with the stream's `/egress` page to an MP4 in R2 and adds it to the take's Recording as a `program` track. Verified in Chrome with real LiveKit, Docker egress and R2 (1080p30, Live scene with brand name tag); switch off records nothing extra. Fixed on the way: host Stop reached the server ~6 s late; `LocalRecorder.stop()` hung when called twice (new check case 14); stage mirrored to the room before any egress. Details in `STATE.md` → "Finished-show recording".

**Direction change (owner):** while S2 waits on the owner's Twitch and Google apps, build the open P0 studio-reliability items first. Done the same session, each verified in Chrome with a host and a guest (real LiveKit) and committed on its own:
- Page refresh rejoin (`9706ce34b`): a refresh no longer bounces to the green room; recording resumes on the take's timeline (take start + server clock, camera wait, stitcher pads a late start); host Stop works after a refresh. Late joiners covered by the same path.
- Host drops out (`1af4cec50`, owner chose "wait for host"): everyone keeps recording, guests see "The host is reconnecting", 3 min grace (`HOST_GRACE_SECONDS`), then the take is saved and the show ends; guests get an end screen that waits for their upload. Nobody is promoted any more.
- Dead legacy recording path removed (`db29befa2`): the old single-blob REST/GraphQL endpoints and queues that held the linkage bugs.
- Host/producer moderation (`bd7d1ff66`): mute, camera off, remove (join link refuses removed people).
- Camera/mic recovery (`bf0008a5a`): notice with one-click "Turn camera back on"; failed turn-on rolls back.
- Abandoned R2 multipart uploads cleaned hourly (`6fe6e5c65`); leave warning verified.
- Auto-rejoin of the video room with a fresh token, one reconnect ladder (`2a414f0f1`).
- Fixed on the way: a flaky 1 ms first-segment offset in the recorder (`ab7b1c778`).

**Pick up here:** `STATE.md` → "START HERE", item 9: `rec-crash-survival` (S-1 slice 4: keep segments in IndexedDB so a crash or refresh loses at most one timeslice; today the refreshing person's pre-refresh footage is black in their track), then `rec-cross-browser`. Then S2 as soon as the owner has the Twitch and Google apps.

---

## Session — 2026-11-11 evening (Setups: seats and framing; health check after a laptop shutdown)

**Asked to continue.** I first started on browser-verifying the S-1 recording work; the owner stopped that: the thread to continue was **Setups**, plus keeping the tracker current. Lesson: "continue" for this owner means the Setups thread in `docs/setups/PLAN.md` and the tracker, not the oldest open item.

**Built (uncommitted, verified):** drag one person onto another in the studio's "What viewers see" to swap seats; click a person for Fill or Fit and a crop focus. Saved per session (`Session.seats`), sent to the stream through room metadata v3, so the egress renderer matches. Playwright with host + guest + the real `/egress` page: 9/9 checks pass. Tracker item `live-layout-switching` notes updated.

**Laptop shut down mid-session.** Checked afterwards: no lost or truncated files, tsc clean both sides, all checks pass (take-assembly needs the dev backend stopped). Ran `/code-review medium` over the whole uncommitted diff: 2 issues in the seats code fixed (Session.ts CRLF churn, non-atomic look write); 10 likely bugs in the S-1 recording set recorded in `STATE.md` → "S-1 review findings", not yet fixed.

**Then (owner: "s-1 fixed... and then 9:16"):** fixed all 10 S-1 findings plus a pre-existing camera button bug, verified with checks (recorder 43, stitch 29, end-to-end 27) and a real Chrome recording (camera off/on → one 16.2 s Recording). Built 9:16 slice 1: automatic vertical version of every scene, portrait egress per destination, vertical previews in studio and editor, verified in the browser.

**Then, same evening (owner: "push and continue", "start with s1b"):**
- 9:16 slice 2: hand-placed vertical layouts (per-layer overrides, "Sync from 16:9", a lens so every editor tool works on 9:16), canvas per destination saved on Setups, a real 1080x1920 stream through local Docker egress.
- Owner disliked the "Preview with N people" dropdown: replaced by a compact stepper that greys out on scenes with nobody. Finished formats: portrait Spotlight (top 65%), square 1:1 end to end (1080x1080 stream verified).
- S1b: brand kits (shared brand per user, tokens `@accent`/`@heading`/`@logo` in scenes, Brand tab with live preview, brand swatches in the editor, starter templates follow the brand, live streams update), then scene presets and setup templates ("Yours" in Add scenes and New setup).
- Bugs found and fixed by the checks: Setups editor dropped each destination's canvas choice on save; alpha colour tokens were rejected; editor hit layer sat under the picture on 9:16. One commit missed a file (fixed in `4c298c239`).
- Everything committed and pushed; tracker updated (stream-multi-aspect done, brand kit and templates library partial).

**Pick up here:** `STATE.md` → "START HERE". Next is the composited local recording (P1), then S2 once the owner creates the Twitch and Google apps.

---

## Session — 2026-09-17 (Clipper slice 4 — render on keep)

**Asked "what next?", picked Clipper slice 4 over the other two open threads and built it.** The reasoning, so it isn't re-litigated: slice 4 was the only remaining work that turns mock into product — detection already wrote real `Clip` rows, but the review sheet deliberately had no Download button because rendering didn't exist. S-1 (mid-recording truncation) is more serious but is **blocked on hands-on verification** — real camera over `dev:https`, ffprobe the R2 blob in Chrome AND Safari; headless recorded 0 chunks last attempt and playwright isn't a dependency. The cheap studio wins (S-4/S-3/S-6) polish the strongest part of the product.

**SHIPPED:** `clipRenderService.ts`, `clipRenderQueue.ts`, `POST /api/clips/:id/render`, `GET /api/clips/:id/download`, `useClips.renderClip/getDownloadUrl` with polling, and the sheet's Keep → Rendering… → Download ladder. Both sides tsc + eslint clean (frontend's 3 lint items are pre-existing at HEAD — confirmed by stashing and re-running). Full detail + the design calls are in `STATE.md`.

**Three real bugs, each pinned by a check that fails when the fix is reverted:**
1. Unescaped commas in the ffmpeg filtergraph — **every render would have failed**. My own manual test had hand-escaped them in the shell, so it passed while the service was broken. A harness that runs the real code found in one run what the manual test hid.
2. A cut past end-of-source exits 0 with a 261-byte MP4 containing no frames — would have been uploaded and offered as ready.
3. Clip stuck in `rendering` forever on enqueue failure — **found by `studio-reviewer`, not by me.** The controller flips status before queueing; a Redis failure left no job, and the duplicate-press guard then rejected every retry. Worth noting the review earned its keep here: the bug contradicted a design comment I'd written two functions away.

**Method worth reusing:** verify the check fails against the unfixed code before trusting it. Twice this session a test passed for the wrong reason — the first ffmpeg test (shell escaping masked the bug) and the first stuck-path test (monkeypatching a module export does nothing, because the controller already holds a binding to the original function; patch the Bull queue's own `add()` instead).

**NEXT:** widen the hook signal (scores 0 on every real transcript here), inline clip preview in the sheet, then Publisher — still zero backend.

---

## Session — 2026-07-12→17 (continuation; model switched to Fable 5 mid-stream — nothing lost)

**Studio retheme truly finished.** User asked "is the studio all revamped?" — fresh scan caught a second tier the sweep missed (bare purples, generic grays, navy hexes incl. LiveStreamPanel panel + mixer knobs, ~14 files). Purged tree-wide; 0 off-theme signals (`d12b3389`).

**Two-persona UX/product audit** (as user "Maya" + as UX designer) → `docs/UX_IMPROVEMENT_BACKLOG.md` (prioritized P0→P2). Headline: the product's biggest UX problem is *fiction* — fake data presented as real. New reusable tooling: **`ux-auditor` agent + `/ux-audit` skill** (re-runs the audit with proven detection methods and maintains the backlog doc).

**P0-1 "honesty design" SHIPPED + independently verified** (`14b19b411`, `f78d72e9e`):
- Overview: Maya killed — LiveOverview shows real name/sessions/studios (GET_PROJECTS), loading skeleton, 3-step activation checklist for empty accounts; fake tiles/todos/clips/analytics removed; "AI tools" → honest "What's coming". Demo survives only on `/preview/dashboard`, labeled "design showcase · sample data" (split: Overview/OverviewDemo/Section, all ≤600 lines).
- Grow: PreviewBanner (workers not live, sample data, real /contact CTA). Hosting + Settings Subscription: dead CTAs → honest coming-soon pills + real links; 3 dead `#` links removed. Analytics was already honest.
- ux-audit verdict: *"dashboard home is now honest — zero fake data reachable from /dashboard."*

**NEXT:** P0-1b — Settings toggles persist nowhere (`settings/page.tsx:21`, `NotificationsTab.tsx:32`): wire to API or label. Then P0-2 recording-safety UX, P0-3 E2E run. Full ladder in the backlog doc.

---

## Session — 2026-07-11/12 (branch `redesign-foundation`)

### What we built (in order)

**1. Claude Code scaffolding — so every session lands ready.**
- `CLAUDE.md` (root + `frontend/` + `backend/`), `STATE.md` (living status), `ONBOARDING.md` (teammates), `docs/USER_JOURNEY.md` (intended flow).
- Skills (`.claude/skills/`): `scope-check`, `verify-recording-flow`, `studio-ui`, `local-boot`, `ship-state`, `journey-map`, `flow-simplicity`.
- Agents (`.claude/agents/`): `studio-reviewer`, `scope-auditor`, `recording-debugger`, `clip-engine-architect`, `journey-auditor`, `flow-auditor`.
- Hooks (`.claude/settings.json`): lint-on-edit, `any`-warning, SessionStart → read CLAUDE.md/STATE.md. (`.claude/` is gitignored — personal, not team-shared. See "Open decision".)
- Memory: added `project-streamopus-full-scope` correcting the under-scoped vision.

**2. Two visual artifacts (private, shareable):**
- Product map: https://claude.ai/code/artifact/c276974c-99e5-4a57-8c79-36ae98ad5ece
- Design system + user journey: https://claude.ai/code/artifact/eec8b3d4-88d3-44a2-ac2d-fb4a766c4229

**3. User-journey work — verified the flow with agents, then fixed it.**
- `journey-auditor` found 4 blockers (dead Record CTA, `/editor` 404, `/login`+`/signin` dupe, `/verify-email` dead-end) → all FIXED (`1c2cbbab`).
- `flow-auditor` found the flows were BROKEN, not just unwired. **Critical: record-now threw and the app couldn't record.** Fixed MC-1, MC-4, MC-5, MC-7 (`e94ef7b4`), MC-2 (`fc23f89c`), MC-8 (`9964cef8`). Independently re-verified all fixed, tsc+eslint clean.

**4. Design consistency — retheme to cue/lime, kill "Opus" brand.**
- Connect-screen PermissionModal rethemed (`909afc0f`).
- Full studio swept: 49 components off purple/gold/orange → cue/lime (`89b0ca56`), via a parallel workflow. tsc + studio eslint clean.
- Brand: visible "Opus"/"StreamOpus" → "Cue" across 32 files (legal pages committed `4de664ea`; landing/marketing shipped with their pre-existing work in the 4 feature commits).

**5. Committed the pile.** The large pre-existing redesign (landing, studio lobby, video-FX, preview themes, redesign components) was uncommitted for the whole session; committed it in 4 logical commits (`496a98b6`, `71a1817f`, `e8bb763f`, `684ab5bc`) after a full-frontend tsc + eslint pass. Working tree now CLEAN.

### The big-picture truth (don't lose this)
StreamOpus/Cue is an **AI content engine** — record once → AI clips → social posts → auto-publish. The **capture layer is built**; the **AI clip/social engine (the actual product) is mock UI** (`app/dashboard/grow`, `components/redesign/ClipRail.tsx`) with no backend. See `docs/PRODUCT_VISION.md` + `docs/COMPLETE_PRODUCT_REQUIREMENTS.md`. Building that engine is the biggest open work — the `clip-engine-architect` agent exists for it.

### What's NEXT (pick up here)
Open items live in `STATE.md`. Highest-value:
1. **Build the AI clip engine** (the real product) — use `clip-engine-architect`; start with the transcript → candidate clips → one rendered clip vertical slice.
2. **Verify the app runs end-to-end** — never done since the LiveKit restructure. Use `/local-boot` then `/verify-recording-flow`. This is the launch blocker.
3. **Remaining flow findings:** MC-6 (non-atomic session create), Overview 2-hop friction.
4. **Kill-list finish:** delete orphan `--opus-*`/`--ck-flame` tokens from `globals.css`; guard/remove `preview/*`+`/style`+`canvas-poc`; delete dead `Sidebar.tsx`; add Schedule to `DashboardShell` nav; merge `/about-us`; fix `/careers`+`#demo`.
5. **Hygiene sweep:** queue layer reads `process.env.REDIS_*` directly — move to `import { env }` across all queues at once.

### Open decision for the user
`.claude/` (skills + agents + hooks) is **gitignored = personal only**. To share the toolkit with teammates, force-add it (`git add -f .claude/skills .claude/agents .claude/settings.json`) or relax the ignore — but keep `settings.local.json` ignored. Not done yet; user's call.

### How to continue on ANY model
Everything above is on disk/git — switching models loses none of it. A new session should: read `CLAUDE.md` → `STATE.md` → this file, then run `/scope-check` if unsure what's real. Run `/ship-state` at the end of a session to keep `STATE.md` + this log current.
