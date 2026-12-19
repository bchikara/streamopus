# Setups: development plan

Built from the research in this folder (see [README.md](README.md)). Written 2026-11-11. Each phase ends with something a creator can use and that is verified in a real browser, the same way backstage and the Library were.

## The one dependency everything shares

Layouts, scenes, branding, widgets and on-screen comments all have to appear **in the stream**, not only on the host's screen. Today the stream uses LiveKit's default grid. So the first job is Cue's own **compositor**: one React scene renderer used twice, in the studio preview and in a LiveKit **custom egress template** (a web page LiveKit renders in headless Chrome to the stream). What the host sees is what viewers get. Every later phase plugs into it.

## Things only the owner can do (start now, they take days to weeks)

| Action | Why | Lead time |
|---|---|---|
| Create a **Google Cloud project**, enable YouTube Data API v3, create an OAuth client, and submit **sensitive-scope verification** | YouTube sign-in, go-live, chat. While unverified, tokens expire after 7 days and only test users can sign in | 3 to 5 business days for verification; quota audit later |
| Register a **Twitch developer app** | Twitch sign-in, stream key, title, category, tags, chat, EventSub alerts | Minutes |
| Register a **Kick developer app** | Kick sign-in, key, title, category, tags, chat | Minutes to days |
| Create a **Meta app** and submit **App Review** for the Live Video API (`publish_video`) | Facebook Pages and profiles | Weeks |
| Apply for the **LinkedIn Live Events** partner program and **X Livestream API** access | LinkedIn and X | Weeks to months, may be refused |
| Decide where **egress workers** run and the budget | Each composite stream uses about 2 to 6 CPUs; dual 16:9 + 9:16 doubles it | Decision |
| Set **STREAM_KEY_SECRET** in production | Encrypts stream keys and, later, platform tokens | Minutes |

Until an approval arrives, that platform keeps working through manual RTMP.

## Phases

### S0: Foundation (compositor and the setup shape)
- **Local egress:** add LiveKit's egress service to `docker-compose.dev.yml` and a local RTMP sink, so going live can be tested end to end on a laptop.
- **Shared scene renderer:** a React component that draws a scene (background, layout slots bound to people, screen share or media, overlays, widget layer) from data. The studio stage uses it.
- **Custom egress template:** a small page (same renderer) joined as the hidden recorder, loaded by `startRoomCompositeEgress` through `customBaseUrl`. It always paints a background (no black frames), preloads fonts and media, then signals ready.
- **Live state channel:** the current scene, slot assignments, banner text and featured comment travel in LiveKit room metadata or data messages, so the preview and the stream switch together.
- **Setup model v2:** destinations (manual or connected), brand reference, scenes, widgets, audience settings, output. v1 setups migrate as-is.
- **Desktop-ready by design (owner decision 2026-11-11):** write the renderer so it does not care where it runs (server egress today, the desktop app's own Chromium later with local encoding), and keep recording behind its current interface so a write-to-disk recorder can slot in.
- **Done when:** going live from the studio with a plain setup produces a stream (to the local RTMP sink) that matches the studio preview, verified by recording the sink.

### S1: The look, as an OBS-style scene editor (owner decision 2026-11-11, see 06-customization-obs-streamlabs.md)
- **S1a, scenes made of layers:** a scene is an ordered list of layers, each with a transform in percent (x, y, width, height, rotation), crop, opacity, corner radius, visible, locked. Layer types: Person (a role, a specific guest, or the active speaker), Dynamic grid (everyone not placed elsewhere), Screen share, Image, Video, Text, Colour. The renderer draws layers in the stream and the preview. The Setups page gets a Scenes mode: scene list, layer list (reorder, eye, lock, duplicate), canvas with drag, resize, crop handles and snapping, an inspector for exact values, add-layer menu, undo and redo. Image and video uploads. In the studio, a scene strip switches the live scene for the preview and the stream together.
- **S1a status (2026-11-11, after "this ui sucks"):** rebuilt as a full-screen workspace at `/dashboard/setups/<id>/scenes` (Figma layout, Streamlabs model, light Cue theme; parity list in 07). Done: Add source catalogue (search, detail pane, reuse a source from another scene), new sources (any webcam, screen or window, audio input, image slideshow, web page), drag-to-reorder scenes and sources, scene thumbnails, right-click menu with the full Transform submenu (fit, stretch, centre, flip, rotate), copy and paste, visible Crop mode, mixer with live meters, volume and mute, live webcam preview in the editor, starter scene sets for six show types (podcast, interview, webinar, gaming, talk show, church). In the studio the host's webcams, mics and chosen screen are published as `src:<key>` tracks and drawn by the stream renderer, verified by recording the stream. Not yet: multi-select and folders, nested Scene source, Edit Transform anchor and bounds, per-person volume in the mixer, guests hearing the host's extra audio input in the call.
- **S1a v3 (2026-11-11, owner feedback):** Streamlabs layout (canvas on top, Scenes, Sources and Mixer docked below, all edges resizable), game or desktop audio, capture cards with their own sound, Cue widgets (countdown, clock, lower third, ticker, goal, custom HTML) and Streamlabs or StreamElements widgets by link. People placement rebuilt from doc 08 (`lib/stage/peopleLayout.ts`): fill-cropped tiles, biggest-face arrangement, presets Auto grid, Spotlight, Row and Active speaker, edge to edge, "make room for titles and banners", preview with 1 to 12 people. Seats and framing done 2026-11-11: drag one person onto another in the studio's "What viewers see" to swap seats, and per person Fill or Fit with a crop focus, saved per session (people change every show, so not on the scene as doc 08 first said). Still to do from doc 08: 9:16 bands.
- **Everything is saved (owner, 2026-11-11):** scenes and layers save to the setup automatically; any scene can be saved as a reusable preset and applied to other setups; a whole setup can be saved as a template (S1b).
- **S1b status (2026-11-11):** brand kits done (shared brands, tokens in scenes, Brand tab, brand swatches, templates follow the brand, live streams update). Scene presets and setup templates done the same day. S1b complete.
- **S1b, brand and templates:** brand tokens (colours, fonts, name-tag style, webcam frame) used by every layer; widgets as layer types (lower thirds and name tags, banner and ticker, logo or sponsor rotator, QR or tip link, countdown); the four starter templates (Gaming, Podcast, Webinar, Church, see 05-themes-templates.md) installed in one click and recoloured by the brand; save your own setup as a template.
- **S1c, pro controls:** filters per layer (colour correction, blur, round or circle mask, chroma key, shadow), transitions (Cut, Fade, Slide, Stinger video), Studio Mode (edit the next scene while the live one stays on air, then go), hotkeys per scene.
- **Done when:** a host builds scenes from layers in the editor, goes live, switches scenes from the studio, and every recorded frame of the local stream matches the preview.

### S2: Connected destinations (sign in instead of pasting keys)
- **Twitch:** sign in, read the stream key, set title, category, tags and labels at go-live; presets and history per setup.
- **YouTube:** sign in with channel picker, create, bind and auto-start the broadcast; title, description, privacy, made-for-kids, thumbnail; stream health from `healthStatus`.
- **Kick:** sign in, key, title, category, tags.
- **Pre-flight before going live:** tokens valid, account eligible (YouTube's 24-hour live enablement, follower rules), clear fix-it messages; **Reconnect** when a token is revoked.
- **Health in the studio:** each destination shows connected, live, or problem, from the platform where it can (YouTube health, Twitch online), not just "sent".
- Tokens encrypted like stream keys. Manual RTMP stays for every platform.
- **Done when:** with a Twitch test account and a verified-or-test YouTube app, a host goes live from a setup without pasting a key, and the title and category set in Cue appear on both platforms.

### S3: Audience (one chat, on screen, moderated)
- **Ingest:** YouTube `streamList` (never polling `list`), Twitch EventSub; one normalized message shape; stored with the recording-relative time.
- **Studio Audience tab:** merged feed with platform badges and filters, separate from the existing Backstage chat; pin; flag as a question.
- **Click to feature:** the comment appears as a styled card through the compositor, so it is in the stream, the recording and the clips.
- **Then:** reply to all or one platform, one moderation menu mapped to each platform's API (greyed where unsupported), Cue-side blocked words and links, a highlight lane for Super Chats, Bits and gifts; Facebook Pages (SSE) and Kick once connected.
- **Done when:** chat from a live YouTube and Twitch test stream shows in the studio within a few seconds, a featured comment appears in the recorded output, and a blocked word never reaches the panel or the screen.

### S4: Engagement (alerts, goals, polls, captions, chat moments)
- **Event feed:** Twitch EventSub (follows, subs, cheers, raids), YouTube Super Chat and memberships, Ko-fi; queued on the server, de-duplicated, with a replay log.
- **Widgets:** alert box, goal bar, event list, polls and Q&A, live captions overlay (from the transcript pipeline).
- **Chat-driven moments:** chat-speed spikes, Super Chats, polls and featured comments become clip markers for the AI clip ranker; chat export after the show.
- **Done when:** a test follow and cheer on Twitch show an alert in the recorded output within seconds, and a chat spike creates a marker on the session's Moments.

### S5: Vertical and pro layouts
- 9:16 layout per scene with "sync from landscape", and dual output (a second egress).
- **Slice 1 done 2026-11-11:** automatic 9:16 version of every scene (`lib/stage/vertical.ts`), portrait egress (1080x1920) per destination, vertical previews in the studio and editor. **Slice 2 done the same day:** hand-placed 9:16 layouts (per-layer overrides, Sync from landscape), canvas per destination saved on Setups, a real 1080x1920 stream verified through local egress. **Finished 2026-11-11:** portrait Spotlight preset, square 1:1 (auto layout, hand placement, its own 1080x1080 stream), canvas per destination for all three.
- Pin a specific person to a slot.
- Intro, outro and stinger clips; custom font upload.
- A free-form layout editor (drag, resize, layer), starting from the canvas prototype.

### S6: Open it up
- **Pasted widget URLs** (StreamElements, Streamlabs, Restream overlays) as sandboxed iframe layers, two or three per setup with a cost meter.
- **Templates:** export and import a setup or brand **with its media**; a template gallery.
- **Private plugin kit:** a manifest, fields, HTML/CSS/JS in a sandboxed iframe receiving Cue events (StreamElements-compatible shape). A public marketplace only if usage justifies it.

### Desktop app (after the web app is done)
Owner decision 2026-11-11: build it once the web product is complete. Electron (bundled Chromium, so WebRTC behaves the same everywhere; Tauri would use Safari's engine on Mac).
- **First:** a thin shell around the web app (window, sign-in, auto-update, signed installers for Mac and Windows), about 1 to 2 weeks.
- **Then the desktop-only wins:** record straight to disk and resume uploads after a crash or restart (users' second-biggest wish); Mac system and game audio; local compositing and hardware encoding so live streams cost no server CPU; global hotkeys, tray, Stream Deck.
- **Later:** window and game capture, virtual camera (native modules, Streamlabs territory).
- **Costs to plan for:** Apple Developer account and Windows code-signing certificate, about 150 MB downloads and higher memory use (keep it lean), strict Electron isolation settings, and maintaining two products.

### Later, as approvals arrive
Facebook Pages and profiles, X, LinkedIn connections. Instagram and TikTok stay manual RTMP unless their rules change.

## Order and timing

S0 comes first because S1, the on-screen part of S3, and S4 need it. S2 does not need the compositor and can run alongside S1 as soon as the Twitch and Google apps exist. S3 needs S2's sign-ins for YouTube and Twitch chat. S5 and S6 come after S1.

```
S0 Foundation ──► S1 Look ──► S5 Vertical & pro ──► S6 Open
      │
      └──► S2 Connected ──► S3 Audience ──► S4 Engagement
```

Against the 2027-01-31 launch target, S0 to S3 are the launch-critical part: a branded stream with scenes, sign-in for Twitch and YouTube, and chat on screen. S4 to S6 can follow.

## How each phase is built

The same way as the studio work: a short design pass against the research, show it, build, verify in real browsers with fake devices (and here a local RTMP sink to check the actual stream), clean up test data, then commit without unrelated work. REST only, no new GraphQL.

## Open questions for the owner

1. Order: is S0 then S1 and S2 in parallel the right start, or should connected sign-in (S2) come before the look (S1)?
2. Egress hosting and CPU budget for the compositor (each live stream costs about 2 to 6 CPUs while live).
3. Which platform accounts can be used for testing (a Twitch test channel, a YouTube channel with live enabled).
