# Bringing the "Stream Control" panel and theme packs into Cue

Research date: 2026-11-21. The question: can the owner's own tool, `~/Desktop/Project/kazenomichi-broadcast` ("EXPATOONS Stream Platform"), be brought inside Cue in a well-designed way? The tool is a control panel and per-game theme packs for streaming to YouTube with Streamlabs Desktop. If so, which parts should come in, and how?

Labels: **CONFIRMED** means read in official docs or in code, with a link or path. **REPORTED** means it comes from third-party, search-extract or user sources and is not verified. Nothing in either project was changed. The tool was studied from its code, docs and `shots/` screenshots only. Its server was not started, because a running instance listens on :7777 and connects to the owner's real Streamlabs and YouTube accounts, and its `.env` was not read.

---

## 0. Verdict in one screen

**Yes, but only the right half.** The tool's core idea is valid for Cue and fills Cue's biggest live-show gap. That idea is *one panel that runs the show live (scenes, moments, lower thirds, countdown, goal, alerts with a queue, TTS), with themes that restyle everything in one click*. Cue's Setups can already *design* a show (scenes, brand kit, widgets, templates). What Cue cannot do today is *operate* the show while it is on air. Widget values change only by editing the scene, and on air those edits are pinned until "Send to air" (STATE.md, 2026-11-16 off-air editing). Cue has no event pipeline, no alert queue, no test alerts, no TTS and no live theme switch.

Three things should **not** come across as they are:
- **Driving Streamlabs Desktop.** Its Remote Control API is local only, and Cue streams from the cloud.
- **The owner's game-named packs.** Ghost of Tsushima, GTA and the others are fan art tied to trademarked games. That is fine for a personal channel but a risk in a commercial product.
- **The macOS-only tools.** These are `say` for TTS and the AI image or Shorts scripts as they stand. Cue already has or plans server versions of each.

**Recommended build order** (effort is one engineer's working days, after a short design pass each):

| # | What | Why first | Effort |
|---|---|---|---|
| 1 | **Live show state + "Show" panel in the studio.** Fire a lower third or moment, run the countdown, set the goal, edit the ticker live, use a "Clean feed" toggle, work the scene buttons. Usable from a producer's phone. | Every Cue user benefits (podcasters too). No outside dependencies. | 7 to 9 |
| 2 | **Event pipeline + Alerts.** Normalise, dedupe, sanitise, queue and log events. Add an alert widget, test alerts, Replay last, Pause and Skip, the event feed, and TTS through Cue's own TTS service. Events start from test and manual sources only. | Makes alerts real and testable before any platform sign-in. | 8 to 10 |
| 3 | **Show packs (Cue's own themes).** One file format: brand + full scene set (Starting soon, Live, BRB, Ending, Offline) + widget animation styles + presets + stinger. One-click apply, and a live switch with exit and enter animations. Ship 4 to 6 generic packs. | This is what "themes" means to creators. Cue's token renderer makes recolouring free. | 10 to 14 |
| 4 | **Event sources.** First, the Streamlabs Socket API token (the user pastes their own token, the same thing the owner's tool does). Then StreamElements, then YouTube and Twitch through Cue's own sign-ins (PLAN S2 and S3). | Real alerts. Streamlabs also covers YouTube events without spending Cue's YouTube quota. | 4 to 6 (Streamlabs); others ride S2/S3 |
| 5 | **"Overlay link" output for OBS and Streamlabs users.** Any Cue setup scene served as a secret browser-source URL, run live from the same Show panel. This is the hosted version of what the owner's local server does. | The valid way to serve gamers who capture locally, with no egress cost. | 5 to 7 |
| 6 | **Pack import (contract-compatible) in a sandbox.** The owner's existing packs, and creators' HTML packs, run as a sandboxed "Theme layer" through a small runtime shim. | Lets the owner move fully into Cue. Advanced creators get custom looks. | 8 to 12, after a security review |
| later | Stream Deck / Companion through a per-session control token and REST; a pack gallery or sharing; a Streamlabs OAuth app | Only when there is demand | 2 to 3 each |

**Main risks:** YouTube API quota is shared by every Cue user (10,000 units a day by default), so file the quota audit early. Third-party theme art and game IP must stay out. Running pack JavaScript in the cloud renderer needs a strict sandbox. Room metadata size and the speed of one-shot events to the stream need measuring. Owner focus is the last risk: steps 1 to 3 are product features, not plumbing, which fits "features before ops".

---

## 1. What kazenomichi-broadcast does (from its code)

### 1.1 Shape

- **Core engine plus theme packs** (`README.md`, `docs/THEME_GUIDE.md`). It is a Node server (`core/server/index.js`, about 490 lines) on `127.0.0.1:7777`. It has HTTP, a WebSocket hub at `/ws`, and no framework. `HOST=0.0.0.0` exposes it on the LAN for phone use.
- **Stable URLs for Streamlabs.** `/scenes/<slot>/` always serves the *active* theme's version of that slot. Streamlabs Desktop is set up once with these slots: Journey (starting soon), Gameplay, Gameplay-nocam, BRB, Ending, Offline, Audio (TTS) and Stinger. Switching games swaps every source in place: each open scene plays the old theme's exit and reloads into the new theme.
- **WebSocket protocol** (header of `core/server/index.js`). The server sends `snapshot`, `patch` (state), `event` (one-shots: `lowerThird`, `moment`, `welcome`, `tts`, `goalPulse`, `theme:switch`) and `status` (integrations, feed). The panel sends `set` (edits) and `action` (buttons).
- **State** (`core/server/state.js`). Global settings live in `config.js` and `data/global.json`: schedule, socials, TTS, goal count and last game. Per-game edits live in `profiles/<id>.json`: now playing, ticker, BRB and ending text, moment and lower-third presets, goal settings, webcam slot and palette. These override `theme.json` defaults, and "Reset this game to theme defaults" clears them.

### 1.2 The control panel (`core/panel/*`, screenshots `shots/m45-panel-live.png`, `shots/m45-panel-settings.png`)

The panel is dark and neutral, and it takes the active theme's accent colour. It has two tabs.

**Live tab:**
- **Today's game:** a card per theme (game name plus theme name, with a coloured edge). One click switches every scene to that theme. The panel calls the edits made while a game is active its "profile".
- **Scene:** Journey 1, Gameplay 2, BRB 3, Ending 4, Offline 5 (the live one is marked ON AIR). These switch *Streamlabs Desktop* scenes through Remote Control. **Webcam (C)** shows or hides the Streamlabs Webcam source. **Gameplay only (G)** fades the whole overlay and hides the webcam.
- **Moment (M):** preset chips (for example PERFECT PARRY, BOSS DOWN) plus custom text and Fire. This is a full-screen callout of about 2.5 s.
- **Lower third (L):** preset cards with title and subtitle, plus custom fields and Show.
- **LIVE timer:** a readout and reset. Going live in Streamlabs resets it automatically.
- **YouTube stream info:** title, description and tags with counters, saved per game. "Update YouTube now" can also apply automatically on go-live, retried at 20, 60, 120 and 240 s. Thumbnail picker and upload (JPG or PNG, 1280x720).
- **Countdown:** minutes, Start (S), Pause (P), Reset. At 00:00 the server starts looking up the live video ID.

**Settings tab:**
- **Connections,** each with a status light and setup steps: Streamlabs events (Socket API), Streamlabs Desktop remote ("All 5 scenes found"), YouTube (quota used today, live video ID, paste-a-URL backup, Find now), and the YouTube account (OAuth, for subscriber names).
- **Text-to-speech:** on or off, a voice picker (macOS voices) and Test.
- **Goal:** Always, Auto (peek every N s for M s, and on every new subscriber) or Off. Label, target and count, plus "Follow YouTube subscriber count".
- **Events:** a test event of any kind (Subscriber, Member, Super Chat, Super Sticker) with name, amount and message. Send test (T), Burst x3, Replay last (R), and a live feed.
- **On-screen text:** now playing, ticker lines and speed, schedule, BRB and ending messages, handle, socials mode, and toggles for LIVE badge, viewer count, socials and webcam.
- **This game's profile:** palette, moment presets, lower-third presets, webcam slot (x, y, w, h), and reset buttons.
- **Footer hotkeys:** 1 to 5 scenes, M, L, S, P, T, R.

### 1.3 Event pipeline (`core/server/events.js`, `sanitize.js`, `anon-subs.js`, `youtube.js`)

- **Sources:**
  - Streamlabs Socket API (`socket.io-client` v2, token from the Streamlabs dashboard; YouTube events only: follow, subscription, superchat and supersticker map to subscriber, member, superchat and supersticker).
  - YouTube Data API (count polling, `myRecentSubscribers` names when signed in).
  - Test buttons and Replay.
- **Pipeline:** normalise, dedupe (same person and kind within 10 min, or the same id), sanitise (links stripped, profanity and `blocklist.txt` filtered, length capped; a blocked name becomes `null` and the theme shows its fallback), log to `logs/events.jsonl`, broadcast `welcome`, bump the goal, then the TTS line.
- **Anonymous subscribers:** when the YouTube count rises and no named event arrives within the grace period, the tool shows "WELCOME, NEW ...". The runtime queue (`core/runtime/queue.js`) waits for each animation's Promise, so alerts never overlap (15 s safety timeout). Three or more queued subscribers become one batch.
- **YouTube quota** is budgeted in code: about 1,080 units an hour live and about 2,900 a day idle, slowing down at 8,500 of the 10,000-unit day (`config.js`, `core/server/youtube.js`).

### 1.4 Streamlabs Desktop control (`core/server/remote.js`, `rpc.js`, `scripts/setup-streamlabs.mjs`)

- JSON-RPC 2.0 to Streamlabs Desktop's Remote Control at `ws://127.0.0.1:59650/api/websocket`, authenticated with the token from Settings > Remote Control.
- Calls used: `ScenesService.getScenes`, `activeSceneId`, `makeSceneActive`, and the `sceneSwitched` subscription. `StreamingService.streamingStatusChange` resets the LIVE timer and triggers go-live actions. `SceneItem.setTransform` moves and fits the Webcam into the theme's slot (re-checked every 15 s, because macOS cameras change resolution). `setVisibility` handles Webcam and Gameplay-only.
- `setup:streamlabs` builds the missing scenes and browser sources in Streamlabs. It never edits or deletes existing ones.

### 1.5 Theme packs (`core/theme-contract/contract.js` v1.1.0, `docs/THEME_GUIDE.md`)

- **Folder:** `theme.json` plus `scenes/<slot>.js` (all 8 slots) plus `skins/alert.html|css|js` and `skins/chat.css` (paste-in skins for the Streamlabs Alert Box and Chat Box), plus css, js, fonts and assets.
- **Manifest:** id, name, game, version, aliases, accent, css, fonts, tokens (named colours), palettes, copy (nowPlaying, brbMessage, endingMessage), webcam slot, chatSlot, moments, lowerThirds, ticker, options, stream (YouTube title, description and tags), and legal.
- **Scene module:** `mount(ctx)` returns hooks. `ctx` holds stage (1920x1080), store (live state), theme, config, slot, flags, params, url() and live. The hooks are `onThemeEnter`, `onThemeExit` (2.5 s maximum), `onWelcome`, `onBatch`, `onSuperChat`, `onMoment`, `onLowerThird`, `onCountdown` and `onGoalUpdate`. Each slot requires a specific set, and the browser boot shows a red panel naming any missing hook.
- **Rules:** inspired by the game's mood only, with no official logos, art, characters, UI, fonts or music. Keep the gameplay centre clear (x 400 to 1400, y 160 to 800). Text at least 22 px. Animate transform and opacity only. Particle caps. Self-hosted fonts and GSAP.
- **Tooling:** `validate`, `new-theme`, `check-scenes`, `qa` (transparency and idle CPU), a preview over a sample gameplay frame, and `?debug=1` and `?static=1`.
- **Packs:** Ghost of Tsushima, Black Myth: Wukong, GTA V, GTA VI, A Way Out, Phantom Blade Zero, plus a neutral `_template`. They are hand-built, procedural and GSAP-animated (`shots/pbz-journey.png`, `shots/m45-got-welcome.png`).

### 1.6 Tools around the stream (`scripts/`)

- **Stinger export:** GSAP stepped frame by frame and rendered to transparent VP9 WebM. One fixed path is swapped per game.
- **Channel branding:** banner, avatar, watermark, offline image and end screen (`brand/`, `export:branding`). A thumbnail maker uses Playwright to render HTML to PNG. AI image generation runs through Gemini and Replicate FLUX (paid, about $0.04 an image).
- **Shorts Forge:** Gemini watches finished YouTube streams in 20-minute windows and picks moments, then a second pass finds exact edges. A local review studio (:7791) and ffmpeg render the clips, about $1.10 per stream hour on the paid key.
- **Tests:** `npm test` runs 37 end-to-end checks against mock Streamlabs, Remote Control and YouTube.

---

## 2. What Cue already has, feature by feature

Cue code read: `frontend/components/tape/setups/**`, `frontend/components/stage/WidgetView.tsx`, `backend/src/utils/sceneSchema.ts`, `backend/src/socket/handlers/stageHandlers.ts`, `backend/src/services/stageState.ts`, `frontend/app/egress/page.tsx`, `docs/setups/**` and STATE.md.

| Tool feature | Cue today | Gap |
|---|---|---|
| Scenes: Starting soon, Gameplay, BRB, Ending, Offline | **Have:** layered scenes per setup, starter sets per show type (`scenes/templates.ts`: podcast, interview, webinar, gaming, talk show, church), scene hotkeys, transitions incl. stinger, Studio Mode, Scene source | No "Offline" or "Intermission" in most sets; packs don't define a full run |
| Switch scenes live (panel buttons, keys 1 to 5) | **Have:** studio scene strip and hotkeys, socket `scene:set` (host or producer) | None for Cue's own stream |
| Webcam slot per theme, auto-fit | **Have:** camera and person layers placed per scene, framing per person | n/a (no external app to move) |
| "Gameplay only" / webcam toggle live | **Partial:** Camera off hides the camera in Program and the stream; layer visibility only by editing the scene | **Missing:** a one-press "Clean feed" that hides overlay layers live |
| Moment callout | **Missing** | New widget kind, fired live |
| Lower third with presets, fired for N seconds | **Partial:** `lowerThird` widget is static (always on while its layer is visible) | **Missing:** fire or hide live, presets, duration, enter and exit animation |
| Countdown start, pause, reset live | **Partial:** `countdown` widget counts to a fixed `until` set in the editor | **Missing:** live start, pause and reset; "at zero" action |
| Goal (always, auto, off; follow subscriber count; pulse; milestones) | **Partial:** `goal` widget with title, current and target set in the editor | **Missing:** live +1 and set, modes, pulse, data source |
| Ticker lines and speed, edited live | **Partial:** `ticker` widget, text set in the editor | **Missing:** edit live, several lines |
| Alerts (welcome, batch, Super Chat) with a queue | **Partial:** only through a *linked* Streamlabs or StreamElements Alert Box URL as a `web` layer (`sources.ts` linked widgets) | **Missing:** Cue's own alert widget, queue, test, replay, pause and skip, feed |
| Event pipeline (dedupe, sanitise, blocklist, log) | **Missing** (docs/setups/03 and PLAN S4 describe it) | Build it |
| TTS for events | **Missing** in live (Cue has a Coqui TTS service on :5001 for voices) | Server TTS rendered to audio and played by the stream renderer |
| Themes: one click restyles every scene | **Partial:** brand kits as tokens (colours, fonts, name tags, frames; one brand shared by setups, scenes follow it), templates, your own templates | **Missing:** a pack that bundles brand + full scene run + widget *animation styles* + presets + stinger; live switch with exit and enter |
| Per-game profile (edits remembered per theme) | **Partial:** setups and templates are saved; live changes never overwrite the setup unless "Save to setup" (README in docs/setups) | Presets per pack and per setup |
| Streamlabs Socket API events | **Missing** | Token connector |
| YouTube counts, names, live video lookup, stream info, thumbnail | **Planned:** S2 (YouTube sign-in, title, description, thumbnail) and S3 (chat) in docs/setups/PLAN.md; needs Google verification | Rides S2 and S3 |
| Streamlabs Desktop remote and `setup:streamlabs` | n/a: Cue renders and streams itself | Don't port (section 4.4) |
| Chat Box and Alert Box CSS skins | **Partial:** linked widget URLs render as sandboxed iframes | Optional: give packs a matching skin to paste |
| Stinger export (GSAP to WebM) | **Have:** stinger transition plays a video `src` | Packs ship their stinger as a video asset |
| Branding, thumbnails, AI images | **Partial:** brand kit; Publisher and thumbnails are on the roadmap | Later, under Publish |
| Shorts Forge (AI picks moments, review, render) | **Have more:** Clipper, clip review with 9:16 crop, chapters, host marks feeding clips (STATE 2026-11-18) | Nothing to port; Cue's engine is the better home |
| Phone control | **Have the base:** the producer join link gives a second person (or the host's phone) host-level control of the stage and scenes | The Show panel must work at phone width |

**How live state reaches the stream in Cue:** `stageState.ts` mirrors the stage, active scene and brand into LiveKit **room metadata** (`updateRoomMetadata`, v3), and `app/egress/page.tsx` renders it with the shared `SceneRenderer`. Live values like "countdown endsAt" or "goal current" can ride the same mirror. One-shot events (alert, moment, lower third) should travel as LiveKit **data messages** so they are not replayed. Both reach the studio preview and the egress page alike.

---

## 3. Validity research

### 3.1 Who would use it in Cue

- Cue's users are mostly **podcasters, interviewers and creators going live from the browser** (CLAUDE.md, docs/setups/03 section 1).
  - For them the valuable parts are lower thirds fired on cue, a countdown, BRB and Ending screens, ticker edits, a goal (charity or members), a "moment" callout and a clean feed. These are P0 or P1 for podcast, webinar and church in Cue's own widget table (docs/setups/03).
  - Their peers set the bar: StreamYard's live banners and tickers, Ecamm's overlays shown or hidden from a window or a Stream Deck ([Ecamm](https://support.ecamm.com/en/articles/3370127-using-elgato-stream-deck-with-ecamm-live) CONFIRMED).
- **Gamers** mostly capture locally with OBS or Streamlabs Desktop. Two nuances matter:
  - **Console gamers** (the owner streams PS5) can use Cue directly. A capture card is a camera layer with its own sound (STATE, S1a v3), and Cue composites in the cloud, so the laptop does little work.
  - **PC gamers** will keep OBS or Streamlabs. For them the valid offer is Cue overlays *inside* OBS or Streamlabs as a browser-source URL, run from Cue's panel (step 5). The owner's tool proves that pattern works: browser sources plus a WebSocket hub.
- Alerts matter mainly to gamers and streamers (P0) and little to podcasters (P2) (docs/setups/03). That is why the panel comes first (step 1) and alerts second (step 2).

### 3.2 Competitors

| Product | Live control | Themes and overlays | Alerts |
|---|---|---|---|
| **Streamlabs Desktop** | Scene and source hotkeys, Studio Mode; **Streamlabs Controller** phone app switches scenes, sources, go live and record, and shows recent events and chat, over the same LAN with Remote Control on ([Streamlabs](https://streamlabs.com/content-hub/post/control-your-live-stream-from-your-phone-with-streamlabs-controller) CONFIRMED; app-store reviews report connection failures and lag, REPORTED) | Theme library with overlays plus matching widget themes, one-click install; whole library in Ultra; packs from Nerd or Die, Visuals by Impulse, OWN3D ([themes](https://streamlabs.com/themes), [overlays post](https://streamlabs.com/content-hub/post/streamlabs-desktop-now-offering-stream-overlays-for-your-live-stream) CONFIRMED) | Alert Box widget; dashboard test buttons; API to skip, pause and test |
| **Streamlabs Talk Studio** (browser) | Browser multi-guest studio | Overlay and theme library is for Desktop and the OBS plugin (REPORTED) | "All platform-specific alerts will work on Talk Studio" ([Streamlabs](https://streamlabs.com/content-hub/post/talk-studio-announces-integration-with-streamlabs) CONFIRMED); Pro in Ultra |
| **StreamElements** | Overlay editor; overlay actions pause, mute and skip as socket topics ([topics](https://docs.streamelements.com/websockets/topics) CONFIRMED) | Overlay editor outputs one URL; custom widgets with fields, HTML, CSS and JS ([docs](https://docs.streamelements.com/overlays/custom-widget) CONFIRMED) | Alerts in the overlay |
| **OBS Studio** | obs-websocket built in since 28; custom browser docks; many web remotes ([OBS KB](https://obsproject.com/kb/remote-control-guide), [obs-browser](https://github.com/obsproject/obs-browser) CONFIRMED) | None of its own (browser sources) | Through Streamlabs or StreamElements URLs |
| **StreamYard** | Hotkeys and an official Stream Deck profile (mic, camera, layouts); "no way to assign a brand asset to a hotkey" ([support](https://support.streamyard.com/hc/articles/360061032132) CONFIRMED) | Brand tab: colours, logos, overlays, banners, tickers | No alert box of its own; its blog suggests embedding a Streamlabs Alert Box URL ([blog](https://streamyard.com/blog/streaming-software-with-custom-alerts), vendor blog) |
| **Ecamm Live** (Mac) | Stream Deck plugin with about 28 to 31 actions: run scene, show or hide overlays ([Ecamm](https://support.ecamm.com/en/articles/3370127-using-elgato-stream-deck-with-ecamm-live) CONFIRMED); third-party iPad remote ELMC ([App Store](https://apps.apple.com/us/app/elmc-for-ecamm-live/id1536477017) CONFIRMED) | Overlays, web widget overlays (URLs) | Through web widgets |
| **Restream Studio** | Studio controls | Brand and overlays | No native donation alerts; a "Browser source in Studio" idea was listed as in progress (REPORTED, page now 404) |

**What this means:** no browser studio pairs a *real live control panel* (fire lower thirds, moments, countdown, goal, alerts with a queue and test) with *one-click themes that restyle everything*. StreamYard cannot even hotkey a brand overlay. Streamlabs has both, but only on the desktop and only for gamers. That combination is Cue's opening, and the owner's tool is a working proof of the interaction.

### 3.3 User evidence (from docs/setups/03 and 04, plus this pass)

- Alerts that are late or missing in browser sources are the top complaint. Streamlabs itself says YouTube subscriber alerts can take up to 4 hours ([Streamlabs](https://support.streamlabs.com/hc/en-us/articles/115000090014) CONFIRMED). A queue that Cue owns, with test and replay, answers that directly.
- Paywalled themes and widgets (Ultra) and recolouring by hue-shift hacks are recurring complaints (docs/setups/03 and 05). Cue's token-based packs recolour every layer, stingers included.
- Setup friction: URLs, cache refreshes, separate dashboards (docs/setups/03). The owner's own README spends pages on Streamlabs setup, which shows the problem even for a power user.
- Reddit was not reachable by search in this pass. Reddit-specific evidence is still open.

### 3.4 APIs, terms and legal limits

**Streamlabs**
- **Socket API:** fetch a socket token (`/socket/token`, scope `socket.token`), then connect with socket.io to `sockets.streamlabs.com`. Events are donations plus Twitch and YouTube follows, subscriptions and Super Chats ([socket API](https://dev.streamlabs.com/docs/socket-api) CONFIRMED). The dashboard also shows a personal "Socket API Token", which is what the owner's tool pastes (code CONFIRMED).
- **REST v2 (OAuth 2, Bearer only):**
  - `alerts.create` sends custom alerts, with a recommended limit of 2 per minute per user ([triggering alerts](https://dev.streamlabs.com/docs/triggering-alerts) CONFIRMED).
  - `alerts.write` covers skip, mute, pause queue and send test alert. `credits.write` rolls credits, `wheel.write` spins the wheel, `jar.write` empties the jar, `mediashare.control` runs media share, and `profiles.write` gets or activates alert profiles ([scopes](https://dev.streamlabs.com/docs/scopes) CONFIRMED).
  - **Linked Streamlabs widgets in Cue can therefore be controlled from Cue's panel**, but only through an OAuth app.
- **App registration:** register an app. Until it is approved, only whitelisted users (up to 10) can authorise it ([register](https://dev.streamlabs.com/docs/register-your-application) CONFIRMED via search extract). The approval process is not documented.
- **Streamlabs Desktop Remote Control:** JSON-RPC over SockJS or WebSocket on the user's machine, token from Settings > Remote Control ([API docs](https://dev.streamlabs.com/reference/streamlabs-obs-api), [repo](https://github.com/stream-labs/streamlabs-obs-api-docs) CONFIRMED). **Local only.** A hosted page reaching `ws://127.0.0.1` now hits Chrome's Local Network Access permission prompt, which ships in Chrome 142 ([Chrome](https://developer.chrome.com/blog/local-network-access) CONFIRMED). Whether WebSockets were covered from 142 or a later version is REPORTED inconsistently.
- **Terms** (Streamlabs ToS, last updated 15 Oct 2025, [terms](https://streamlabs.com/terms) CONFIRMED by reading the full document):
  - "A purchase of a digital product grants a licence for the product on Streamlabs."
  - Access to digital products ends with the account.
  - "none of the Streamlabs Content may be copied, reproduced, distributed, republished..." and no mirroring without consent.
  - App-store developers have extra terms, not public in the document.
  - **So:** themes bought on Streamlabs or Ultra cannot be imported into Cue. A user's *own widget URL* rendered as their browser source is the same use Streamlabs designed for, and StreamYard's blog recommends it.
- **Theme sellers:** Nerd or Die's terms could not be fetched (403). Another seller's personal-use licence forbids resale, redistribution and sharing of files (Stream Designz, REPORTED). Assume all paid pack art is **per-buyer and not redistributable**.

**StreamElements**
- **Astro WebSocket:** token types `jwt`, `apikey` (overlay token) and `oauth2`. Topics include `channel.activities`, `channel.tips`, `channel.chat`, `channel.overlay.action` (pause, mute, skip), `channel.overlay.broadcast` and `kvstore`, each with a scope. Limits are 1 command per 100 ms, a burst of 100 per 10 s, and HTTP 429 with Retry-After 2 ([websockets](https://docs.streamelements.com/websockets), [topics](https://docs.streamelements.com/websockets/topics) CONFIRMED).
- **OAuth2:** you apply through a form ([dev docs](https://dev.streamelements.com/docs/api-docs/cd02cda5171ea-o-auth2) CONFIRMED that the page exists). One forum user wrote in April 2026 that OAuth "is no longer supported" (REPORTED, unconfirmed). Ask StreamElements before planning on it.

**YouTube** (Cue's own, PLAN S2 and S3)
- **Quota:** 10,000 units a day by default, reset at midnight PT. `liveChatMessages.list` and `streamList` cost 5 units per call ([quota](https://developers.google.com/youtube/v3/determine_quota_cost), [streamList](https://developers.google.com/youtube/v3/live/docs/liveChatMessages/streamList) CONFIRMED).
- **Why that is tight for Cue:** the owner's tool budgets about 1,080 units an hour per live user. In a hosted product the quota is shared by *all* users of Cue's Google project, so the default covers roughly 9 stream-hours a day across the whole product.
  - **Mitigations:** the quota audit and extension early; `streamList` instead of polling; and **letting users bring Streamlabs or StreamElements for event delivery**, which spends their quota, not Cue's.
- **Verification:** sensitive scopes need Google verification. Unverified apps sign users out every 7 days, which the owner's tool works around by publishing a personal test app (panel copy CONFIRMED; docs/setups/PLAN).

**Game IP**
- The owner's packs are fan-made, "inspired by the mood only", with explicit legal statements in `theme.json`. In a commercial product:
  - Don't ship or market packs named after games (GTA, Ghost of Tsushima, Wukong). Names and look-alike trade dress invite trademark complaints.
  - Generic mood packs ("Ink and Steel", "Neon Vice", "Samurai Dawn") carry no such tie.
  - Let users keep game-specific packs **private** to their account.
- This is a judgement, not legal advice. Have counsel review it before a public gallery.

**What Cue may and may not do**

| May | Must not |
|---|---|
| Render the user's *own* Streamlabs or StreamElements widget URLs as sandboxed layers (already built) | Copy, re-host or re-skin Streamlabs or StreamElements theme art, or import Ultra or paid packs |
| Connect with the user's own Socket API token or overlay token, stored encrypted like stream keys, or with OAuth once an app is approved | Scrape dashboards or widget configs; automate the Streamlabs site |
| Use the Streamlabs REST API with OAuth (test alert, skip, pause, credits roll, wheel spin) | Exceed the documented limits (2 custom alerts a minute; SE command rate) |
| Ship Cue-made packs built from tokens and original art | Ship packs using game logos, art, fonts, music or game names as product names |
| Let a user import their own HTML pack privately, sandboxed | Run imported pack JS unsandboxed in the egress renderer |

---

## 4. Recommendation and architecture

### 4.1 Step 1: live show state and the "Show" panel (7 to 9 days, no dependencies)

**Data**
- Add a `live.show` object to `Session` (beside `live.pinned`). It holds the values the panel changes during a show and never writes back to the setup unless the host chooses "Save to setup" (docs/setups/README rule):
  - `{ countdown: { endsAt | pausedRemaining, minutes }, goal: { current, target, label, mode }, ticker: string[], clean: boolean, lowerThird?: { title, subtitle, until }, layerOverrides: { [layerId]: { visible?, props? } } }`.
- **Widgets read live values.** `WidgetView` gets an optional `live` input that wins over `layer.props` for countdown, goal and ticker. A widget can bind to the session's countdown or goal with a new `bind: 'show'` prop, so one panel control drives every scene's countdown.
- **New widget kind `moment`:** a full-frame callout, transparent until fired. Add it to `WIDGET_KINDS` in `sceneSchema.ts`.
- **`lowerThird` gains `mode: 'always' | 'fired'`:** a fired one shows only on a cue, for N seconds, with enter and exit animation.

**Transport**
- **Persistent values** go through `stageState`, which mirrors them into room metadata next to `scene` and `brand`, so the egress page, the studio preview and late joiners all see them.
- **One-shots** (moment, lower-third fire, alert, TTS clip) go as LiveKit data messages from the server (topic `show`). They are never replayed on reconnect.
- **Socket handlers** go in a new `backend/src/socket/handlers/showHandlers.ts`: `show:set` (patch, validated like `sanitizeScenes`) and `show:fire` (kind plus payload). Only the host or a producer may use them, with the same `runner()` check as `stageHandlers.ts`.

**UI**
- A **Show** tab in the studio side rail (next to People, Chat, Sounds and Scenes), in `frontend/components/studio/show/`. See section 5. The producer link already gives a phone or second person this role.

**Verify**
- Fire each control during a local test stream, record the RTMP sink (the STATE.md test pattern), and check the frames.
- Measure the delay from press to frame, room metadata size, and late-joiner state.

### 4.2 Step 2: event pipeline and alerts (8 to 10 days)

- **Backend `services/showEvents/`:**
  - **Pipeline:** port the tool's order: normalise, dedupe (id, plus person and kind within N minutes), sanitise (links, profanity, per-user blocklist; a blocked name becomes `null`), store, queue, broadcast, goal bump, then TTS.
  - **Model and REST:** `ShowEvent` model (kept with the recording so events can become clip markers for Clipper later, per PLAN S4). Routes under `/api/sessions/:id/events`.
  - **Queue:** server-side, one alert at a time. The renderer acknowledges the end of each animation (the tool's Promise pattern), with a timeout. Pause, Skip, Replay last, and batching of 3 or more.
- **Event kinds** (platform-neutral): `follow`/`subscriber`, `member`, `tip`/`superchat`, `sticker`, `raid`, `cheer`. The **alert widget** draws them with a style chosen by the pack.
- **Test without accounts:** Send test (any kind, name, amount, message), Burst x3, Replay. This is the tool's best UX and costs nothing.
- **TTS:** render each line on the server with Cue's TTS service (Coqui, :5001), store it short-lived, and play it from the egress page and the studio as a mixer channel ("Alerts voice"). The rules are min gap, queue cap and never speaking hidden messages or blocked names, as in `core/server/tts.js`.

### 4.3 Step 3: Show packs, Cue's themes (10 to 14 days)

**A pack is data, not code**, so it recolours, validates and renders in egress cheaply. It is a JSON document plus assets in R2, extending today's templates (`scenes/templates.ts`, `models/Template.ts`):

```
ShowPack {
  id, name, version, forWho ("Gaming", "Podcast"...), accent, legal
  brand: BrandKit                         // tokens: colours, fonts, name tags, frames (existing brandSchema)
  palettes?: BrandKit-patch[]             // the tool's "Crimson / Golden / Moonlight" looks
  scenes: { startingSoon, live, liveNoCam?, brb, ending, offline, intermission? }  // Scene[] in Cue's layer model
  widgets: { alert, moment, lowerThird, goal, ticker, countdown }               // style ids + params per widget kind
  presets: { moments: string[], lowerThirds: {title, subtitle}[], ticker: string[], copy: {brb, ending, nowPlaying} }
  stinger?: { src, cutAt }                // video asset; existing Transition type
  stream?: { title, description, tags }   // defaults for S2 go-live details
}
```

- **Widget styles** are a small set of animated variants per widget kind, written once in React with GSAP (already a project skill) and driven by brand tokens: alert "banner", "card" and "brush"; moment "slam" and "stamp"; lower third "bar" and "tab". This is how Cue matches the motion quality of the owner's hand-built packs without running pack code.
- **Apply:** "Use this pack" on a setup creates or updates its scenes and brand through `cloneScenes`. Apply never overwrites the user's own layers silently: it lists what changes, then applies.
- **Live switch:** switching packs on air plays each widget's exit, swaps brand and styles, then plays enter. The tool's 2.5 s exit rule applies. Ask for confirmation while on air.
- **First-party packs:** 4 to 6, original art, generic names, recolourable. For example "Ink and Steel" (sword-action mood), "Neon Vice" (retro city), "Clean Studio" (podcast), "Warm Room" (talk show) and "Signal" (webinar). The owner's art direction docs (`themes/*/DESIGN.md`) are a good brief, minus the game names.
- **Validation:** port the tool's contract checks to a backend `packSchema.ts`: required scenes present, widget styles known, centre-clear rule for overlay scenes, and minimum text size.

### 4.4 Step 4: event sources (4 to 6 days for Streamlabs)

- **Streamlabs:** "Connect Streamlabs" where the user pastes their Socket API token. It is stored encrypted (`STREAM_KEY_SECRET`, as for stream keys) and a server worker keeps one socket.io connection per live session, normalising YouTube, Twitch and tip events into step 2.
  - Later, an OAuth app with `socket.token`, `alerts.write`, `credits.write` and `wheel.write`. That adds Test alert, Skip, Roll credits and Spin wheel buttons for *linked* Streamlabs widgets in the panel. It needs registration and Streamlabs approval, with a 10-user whitelist until then.
- **StreamElements:** paste an overlay token (`apikey` type) and subscribe to `channel.activities` and `channel.tips` (1 to 2 days). Ask StreamElements about OAuth first.
- **Native YouTube and Twitch:** come with S2 and S3 sign-ins (YouTube `streamList`, Twitch EventSub). Don't build YouTube polling only for this panel.

### 4.5 Step 5: "Overlay link" for OBS and Streamlabs users (5 to 7 days)

- A route like `/o/<token>/<scene>` renders a setup scene's **overlay layers only** (no people tiles) with the same `SceneRenderer`, connected to the session's show state and events over a read-only socket.
- The user adds it to OBS or Streamlabs as a browser source and runs it from Cue's Show panel (or the phone). This is the owner's tool made hosted, multi-user and themeable, with no Cue egress CPU.
- **Security:** a random token per setup that can be rotated, read-only, and no secrets in the page.

### 4.6 Step 6: pack import, compatible with the tool's contract (8 to 12 days, after a security review)

- A **Theme layer** (`web` subtype) loads one slot of an imported HTML pack in a sandboxed iframe on a separate origin. It uses `sandbox="allow-scripts"`, a CSP with no network except its own asset origin, and size caps.
- A runtime shim implements the contract's `ctx`: `stage`, a `store` fed by postMessage from Cue's show state, the hooks called for Cue events, and `onThemeExit` on a pack switch. The owner's six packs would run nearly unchanged. `/core/runtime/core.js` imports are served by Cue.
- **Private to the uploader by default.** No public sharing of imported packs: see the legal table and the PLAN S6 sandbox notes.

### 4.7 What not to build

- **No Streamlabs Desktop driver** in the web app: no scene switching in SLD, webcam moving or `setup:streamlabs`. It is local only, blocked behind Chrome's Local Network Access prompt, and redundant because Cue renders and streams itself. A desktop-app version can come after the Electron shell (memory: desktop later).
- **No macOS `say`, Gemini or FLUX scripts, or Playwright thumbnail maker** copied in. Cue's TTS service, Clipper and Publisher cover these.
- **No import of Streamlabs or StreamElements themes or Ultra art,** and no scraping of their dashboards.
- **No game-named packs** in a public gallery, and no marketplace yet.
- **No YouTube polling with `list`** per user at scale, and no per-user Google projects in production. That is the owner's personal workaround, not a product pattern.
- **No second Socket.IO protocol** for the panel. Reuse Cue's socket, the `runner()` role checks and the LiveKit room metadata and data channels.

### 4.8 Dependencies and owner actions

| Action | For | Lead time |
|---|---|---|
| None | Steps 1, 2, 3, 5 | n/a |
| Register a Streamlabs API app, request approval | OAuth controls (test, skip, credits, wheel) for linked widgets | Unknown; 10 whitelist users until approved |
| Ask StreamElements about OAuth2 access | SE events by OAuth instead of a pasted token | Unknown |
| Google verification + YouTube quota extension | Native YouTube events and chat at scale (S2/S3) | Days to weeks |
| Legal review of pack naming and the import policy | Public packs and gallery | Days |

---

## 5. UX sketch: the Show panel

The panel follows the tape theme: light background, black type, Tape display font for headings, thick black outlines with `shadow-[0_4px_0_0_#000]`, black pill buttons, lime `#C7F000` for the one main action per card, red `#FF3B1F` only for ON AIR and real danger, grey `#F6F7F8` panels and `#4A4E55` secondary text, with shared styles from `components/tape/ui.ts`. The owner's dark panel is a reference for *structure*, not look. Per CLAUDE.md, run `design-inspiration` before building. References: the Streamlabs Controller (scenes plus recent events on a phone), Ecamm's overlay window, StreamYard's banner list and the owner's panel.

**Desktop (studio side rail, about 380 px; can pop out as its own window `/studio/<id>/show`):**
1. **On air bar** (sticky top): the scene chips with their hotkeys. The live chip has a red ON AIR tag, the next one in Studio Mode is outlined. A **Clean feed** toggle (G) hides overlay layers.
2. **Fire:** moment presets as big black pills. Custom text goes in a field with a lime **Fire**. Lower-third presets as cards (title over subtitle), each with **Show**, a duration stepper and **Hide now**.
3. **Countdown:** a large tabular readout, minutes, lime **Start**, Pause and Reset. "At zero, switch to: [scene]".
4. **Goal:** label, count / target, **-1 / +1**, Set, mode (Always, Auto, Off), and "Follows: [manual | Streamlabs | YouTube]".
5. **Ticker:** lines (one per row), with drag to reorder and a speed setting. Edits go live on blur, and a small "Live" mark shows on what viewers see.
6. **Alerts:** a status line ("Streamlabs connected"), the feed (name, kind, amount, time), **Send test** (kind, name, amount, message), Burst x3, Replay last, Pause queue and Skip. TTS sits on the same card: on or off, voice, Test.
7. **Look:** the pack and palette switcher. A switch while on air asks for confirmation ("Switch every scene to Neon Vice now? Viewers see the change.").
8. **Save to setup:** saves today's presets, ticker and goal back to the setup. Live changes never do this on their own.

**Phone (producer link or host's phone, under 480 px):**
- One column of cards with the same order and 56 px tap targets.
- A sticky **bottom bar** with the scene chips and Clean feed, so scenes stay under the thumb.
- Fire and Lower third come first. Settings-like parts (TTS voice, goal mode) fold into "More".

**Hotkeys** (check against `StudioShortcuts.tsx`, where M is mic, V camera, K mark, H hand, Space talk and ? help; scene hotkeys win when they clash):
- Producers: hold Space for push-to-talk to their chosen target (host, one person, or everyone in the studio); M and V do nothing for them (no camera, mic is push-to-talk only). T stays free for the test alert.
- F fire the last moment, L show the last lower third, Shift+L hide it.
- G clean feed.
- T test alert, R replay last.
- S start or pause the countdown.
- Ignored while typing, as Cue already does.

**Safety:**
- No key and no single tap ends the stream (Cue already has no key for leave or end).
- A pack switch on air asks for confirmation. Scene switches don't, matching OBS and Streamlabs.
- Test alerts are tagged TEST in the feed and never count toward the goal or create clip markers.
- Calm one-line notices. Red only when a connection actually fails ("Streamlabs disconnected. Alerts paused. Reconnecting...").

---

## 6. Remote and Stream Deck (short)

- **Phone remote:** already possible through the producer link. Step 1 only has to make the Show panel work well at phone width. That is better than the Streamlabs Controller model (same-LAN, local pairing), because it works from anywhere.
- **Stream Deck / Bitfocus Companion:** later, add a per-session **control token** and `POST /api/sessions/:id/show/:action`. Companion can call HTTP and has its own web-button page ([Companion](https://companion.free/) CONFIRMED; HTTP press URL format REPORTED). A Stream Deck plugin is Node.js with `@elgato/streamdeck` and can `fetch` from its backend ([Elgato SDK](https://docs.elgato.com/sdk/) CONFIRMED; background-request pattern inferred). Effort is 2 to 3 days for the token and REST, plus about 3 for a basic plugin. Build it only when users ask. StreamYard's profile with hotkeys only, and its inability to hotkey brand assets ([support](https://support.streamyard.com/hc/articles/360061032132) CONFIRMED), shows there is room to do better.

---

## Sources

**Owner's tool (local, read-only):** `README.md`, `docs/THEME_GUIDE.md`, `config.js`, `.env.example` (keys only), `core/server/{index,events,streamlabs,remote,rpc,tts,youtube,youtube-info}.js`, `core/theme-contract/contract.js`, `core/panel/index.html`, `scripts/{setup-streamlabs,generate-images,thumbnail}.mjs`, `scripts/shorts/{find,studio}.mjs`, `themes/*/theme.json`, `shots/m45-panel-live.png`, `shots/m45-panel-settings.png`, `shots/m45-got-welcome.png`, `shots/pbz-journey.png`.

**Cue:** `CLAUDE.md`, `STATE.md`, `docs/setups/{README,PLAN,03,04,05,06}.md`, `frontend/components/tape/setups/scenes/{sources,templates}.ts`, `frontend/components/stage/WidgetView.tsx`, `backend/src/utils/sceneSchema.ts`, `backend/src/socket/handlers/stageHandlers.ts`, `backend/src/services/stageState.ts`, `frontend/app/egress/page.tsx`.

**Web:**
- Streamlabs: [Socket API](https://dev.streamlabs.com/docs/socket-api), [Scopes](https://dev.streamlabs.com/docs/scopes), [Triggering alerts](https://dev.streamlabs.com/docs/triggering-alerts), [Send test alert](https://dev.streamlabs.com/reference/alertssend_test_alert), [Register your application](https://dev.streamlabs.com/docs/register-your-application), [Desktop API](https://dev.streamlabs.com/reference/streamlabs-obs-api), [Desktop API docs repo](https://github.com/stream-labs/streamlabs-obs-api-docs), [Terms of Service](https://streamlabs.com/terms), [Themes](https://streamlabs.com/themes), [Overlays announcement](https://streamlabs.com/content-hub/post/streamlabs-desktop-now-offering-stream-overlays-for-your-live-stream), [Controller app](https://streamlabs.com/content-hub/post/control-your-live-stream-from-your-phone-with-streamlabs-controller), [Talk Studio integration](https://streamlabs.com/content-hub/post/talk-studio-announces-integration-with-streamlabs), [Alerts troubleshooting](https://support.streamlabs.com/hc/en-us/articles/115000090014).
- StreamElements: [WebSockets](https://docs.streamelements.com/websockets), [Topics](https://docs.streamelements.com/websockets/topics), [OAuth2](https://dev.streamelements.com/docs/api-docs/cd02cda5171ea-o-auth2), [Custom widget](https://docs.streamelements.com/overlays/custom-widget).
- YouTube: [Quota costs](https://developers.google.com/youtube/v3/determine_quota_cost), [streamList](https://developers.google.com/youtube/v3/live/docs/liveChatMessages/streamList).
- Chrome: [Local Network Access](https://developer.chrome.com/blog/local-network-access).
- OBS: [Remote control guide](https://obsproject.com/kb/remote-control-guide), [obs-browser](https://github.com/obsproject/obs-browser).
- StreamYard: [Stream Deck support](https://support.streamyard.com/hc/articles/360061032132), [Custom alerts blog](https://streamyard.com/blog/streaming-software-with-custom-alerts).
- Ecamm: [Stream Deck with Ecamm](https://support.ecamm.com/en/articles/3370127-using-elgato-stream-deck-with-ecamm-live), [ELMC](https://apps.apple.com/us/app/elmc-for-ecamm-live/id1536477017).
- Remote control: [Bitfocus Companion](https://companion.free/), [Elgato SDK](https://docs.elgato.com/sdk/).
- Third-party (REPORTED): [Stream Designz licence](https://www.streamdesignz.com/pages/personal-use-license), [StreamElements forum post on OAuth](https://support.streamelements.com/hc/en-us/community/posts/19564098624786-API-to-retrieve-JWT-Token).

**Not reached:** Nerd or Die licence (403), Restream idea page (404), Reddit threads (not surfaced by search).
