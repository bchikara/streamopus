# Studio redesign: user research and decisions

Reference for the light "tape" redesign of the green room and the studio (owner, 2026-11-12). Read this before changing either screen. Each decision below names the evidence behind it; if new evidence contradicts it, update this file first.

How it was gathered (2026-11-12): web searches; ~240 real user reviews read on Trustpilot (Riverside ~108, StreamYard ~96, Streamlabs 24, Zencastr 5) and AWS Marketplace (Riverside Teams, 10); the OBS ideas board's top ~60 ideas with vote counts (Fider API); GitHub issues in jitsi/jitsi-meet and element-hq/element-call sorted by reactions; ~36 Hacker News comment threads (Algolia API); vendor help centres and Google's web.dev case study. Limits: Reddit and G2/Capterra block automated reading, so gamers and webinar hosts are under-represented; GitHub reaction counts are small (single digits to ~25), so treat those as directional. Quotes came through a page reader; spot-check before quoting publicly.

## Who we design for

| User | What they need most | Evidence |
|---|---|---|
| Podcasters and their guests | Sound that just works without troubleshooting; per-speaker levels; separate local tracks; crash-safe recording | Guest time drains are "scheduling, complex setup, & long uploads" ([SquadCast](https://squadcast.fm/blog/respect-your-guest-s-time-while-recording-remote-podcast-interviews/)); wrong mic and echo are the classic failures ([Riverside help](https://support.riverside.com/hc/en-us/articles/5460377113501)); "watch levels for you and your guests" ([Quill](https://www.quillpodcasting.com/blog-posts/6-remote-podcasting-resources)); a browser crash must not wipe an interview ([talks.co](https://talks.co/p/best-software-for-podcast-interviews')) |
| Live streamers, incl. gamers | Fast scene switching (Starting soon, Live, BRB, Ending); chat on talking scenes; stream health and an alert when it drops; game audio and capture cards | Standard scene set and chat as essential ([Streamlabs essentials](https://streamhub.world/streamer-blog/software/1667-streamlabs-obs-essentials-alerts-widgets-and-layouts/)); OBS ideas: meters/monitor mix ~750 votes, multistream/ISO ~690, health/alerts ~150, scene organisation ~300; Mac browsers cannot share system audio, capture-card audio problems ([StreamYard](https://streamyard.com/blog/podcast-recording-software-for-gamers), [OBS forum](https://obsproject.com/forum/threads/audio-from-capture-card-is-a-crackly-fucking-mess-in-streams-recording-but-locally-fine.195199/)) |
| Conference and webinar hosts and guests | One click in, no account; mute, camera, share, leave; reactions that do not interrupt; a fair raise-hand queue | Every extra join step loses people; ~10% drop at a password field ([Sequel](https://sequel.io/blog/how-to-drive-webinar-attendance), [Contrast](https://getcontrast.io/learn/webinar-statistics)); 40% keep the camera off ([Bitrix24](https://www.bitrix24.com/resources/video-conferencing-across-different-regions.php)); 45% admit forgetting they were muted ([Zoom 2022](https://www.zoom.com/en/blog/how-you-used-zoom-2022/)); reactions (Jitsi #5217, 24), hand queue (Jitsi #8104, 14) |

## Top findings, ranked

1. **Status that lies is the #1 complaint, not clutter** (~18 reviews). "the local recorder never created a single file while the UI told me, for the full session, that it was recording" (Riverside, Trustpilot); "Streamlabs OBS was showing that I am live, but there was no livestream!"; "The software locks the mic on mute, but the settings don't show it set on mute."
2. **Mute confusion** (~36 HN comments, [Jitsi #8325](https://github.com/jitsi/jitsi-meet/issues/8325)): "Often, there's no way to tell at a glance if you're muted"; mute badges "too small and lack a background". The speaking-while-muted warning in Zoom and Meet is widely praised.
3. **Levels and monitoring** (OBS ~750 votes): "crucial to be able to see if the resulting volume is still within boundaries".
4. **Stream health and drop alerts** (OBS ~150 votes): "help users know when something either goes wrong (i.e. stream disconnected)".
5. **Layout changing on its own** (~8 reviews): "puts guests on the panel backstage"; "automatically cropped everything into a square frame".
6. **Freezes and refresh-to-recover mid-session** (~20 reviews, mostly StreamYard).
7. **Unlabelled, moving or hidden controls**: "a zillion buttons in front of me and didn't know what they did" (HN); raise hand "buried under Participants"; Script renamed to Teleprompter between sessions.
8. **Asked for**: hide self-view ([Jitsi #8477](https://github.com/jitsi/jitsi-meet/issues/8477), 25), raise-hand queue, reactions, host "mute everyone", focus on whoever is talking, live captions, a way for a guest to finish an incomplete upload, camera-optional participation.
9. **Disliked**: AI features and upsells pushed into the workspace; constant UI churn; complexity for simple recordings.
10. **Loved**: easy guest links ("super easy to send an invite"), customisable studio, easier than OBS.

## Decisions: green room (built, `a9bfbecc7`)

- One screen, one button; nothing required. Checks run by themselves: camera, mic with live meter, headphones (from the output device name, else one Yes/No), upload speed. A row speaks up only with a one-click fix: laptop mic, headphone-cord mic, or a capture card picked as the mic. Optional "Hear yourself" playback and "Test sound".
- Permission help only when the browser has not allowed the camera yet (Google: explain-first raised "Allow" by 14%, [web.dev](https://web.dev/case-studies/google-meet-permissions-best-practices)).
- Readable address `/studio/<show-name>`; green room and studio share it.

## Decisions: studio (built 2026-11-12 except where marked)

Layout: **stage first**. The people take the screen; one bottom dock; panels slide in from the right edge only when opened.

1. **Status you can trust** (finding 1). One status line at the top: "● Recording 12:04 · saving", driven by what the recorder actually captures (each 2 s chunk updates `lastCaptureAt`, `hooks/useCaptureHealth.ts`), not by a flag. If nothing is captured for 8 s it turns red: "Not capturing". When live, a stream-health chip, and a visible and audible alert if the stream drops.
2. **Unmistakable mute** (finding 2). Muted = red mic button labelled "Muted"; a large red mute badge on a dark plate on tiles; "You're talking while muted" nudge.
3. **Levels** (finding 3). A live meter on every tile and on your own mic button.
4. **Labelled controls that never move** (finding 7). Record · Mic · Camera · Share · Raise hand (guests) / People (host) · Reactions · More · Leave, each with icon and word; the set does not change between sessions or roles except where a role cannot use it.
5. **More menu**: hide self-view, Notes (one name for script and teleprompter, for good), speaker choice, settings.
6. **People panel**: raise-hand queue in order; host "mute everyone".
7. **Nothing changes the layout without the host** (finding 5). "Focus on speaker" is an opt-in layout, never automatic.
8. **Remove**: the "coming soon" Share entries (Presentation, Other sources), the separate speaker button (folded into the mic menu), duplicate Script/Teleprompter naming, any AI or upsell surface in the studio (finding 9).
9. **Later**: live captions; platform chat in the studio (needs S2 sign-ins); audio cue when the stream starts or stops.

### Where each decision lives (built)

| Decision | Code |
|---|---|
| 1 Status you can trust | `components/studio/StudioTopBar.tsx` (status line, live chip, drop banner), `hooks/useCaptureHealth.ts` (idle/starting/capturing/stalled; 8 s without a chunk = "Not capturing"), `hooks/useLiveStatus.ts` + backend `listEgress` (asks the egress worker, so a dead "ghost" stream is not shown as live; chime and banner when a stream drops; a host's own stop is not a drop) |
| 2 Unmistakable mute | `StudioControlBar.tsx` (red "Muted" button, "You're talking while muted" nudge from `hooks/useMutedSpeech.ts`), `VideoTile.tsx` (red Muted badge on the name pill) |
| 3 Levels | `VideoTile.tsx` TileLevel bars, mic button meter (`hooks/useAudioLevel.ts`) |
| 4 Labelled dock | `StudioControlBar.tsx`: Record · Mic · Camera · Share · Raise hand (guests) · React · More · Leave/End |
| 5 More menu | Notes, teleprompter, hide self view; speaker choice is in the mic menu; Settings and Get help are in the top bar's menu |
| 6 People panel | `ParticipantsSidebar.tsx` + `HandQueue.tsx`: hands in the order they went up, "Mute everyone" (host and producers; emits `participant:mute` per unmuted person, they unmute themselves) |
| 7 No automatic layout changes | unchanged: layouts only change when the host picks a scene |
| 8 Removed | coming-soon Share entries, separate speaker button, Script/Teleprompter double naming, old navbar |

Theme mechanics: inside the entered studio the page adds `tape-studio` to `<html>`; `globals.css` flips the `cue-*` colour channels to the light palette under that class, so older dialogs read correctly while each one is rebuilt by hand. New UI uses the tape classes directly (black outlines, `#C7F000`, `#FF3B1F`, `#F6F7F8`, `#4A4E55`). Tailwind scans `contexts/` too (the toast lives there and moves above the dock in the studio).

### Second pass (owner screenshots, 2026-11-12, built)

The owner flagged the first pass: panels floating with a gap and covering Invite, a shadowed invite card, scene chips under every stage, and old-style Chat, Sounds, Stream, Invite, Quick settings and Live stream screens. Owner then said: build, do not ask. Choices made (change them here if the owner redirects):

- **Panels dock** as a column between the stage and the rail (`Sheet docked`), under the top bar; nothing is covered, no shadow. The rail is in the page flow.
- **Scenes** left the stage: the rail's fourth tab is "Scenes" (what viewers see on top, scene list below, like OBS). Hotkeys work with it closed (`SceneHotkeys`).
- **Empty stage**: a quiet dashed seat "Waiting for your guests" with the two links; the Invite dialog is the two links only (the "email, not yet available" row is gone).
- **Chat**: tape header, outlined bubbles, pill composer; empty state says only the studio sees it.
- **Sounds**: outlined pads in two columns, "Add your own sound"; "Only me / Play to everyone" replaces "Preview / Go Live" (clashed with streaming).
- **Settings**: one dialog with video and audio quality (the only settings that change the recording). Removed: Quick settings, All settings (four coming-soon tabs), the title field, recording mode and transcript language (nothing read them).
- **Go live**: a centred dialog. The show's setup is picked automatically; destinations with on/off switches; "Add a destination" for this show only; one Go live / End stream button.
- **Backstage**: tape cards with a lime "Bring on"; "Not here yet" counts each name once and drops names that are here.
- **Home** with no shows: one line and "Start recording" (the sample-episode card and AI step are gone).
- Removed dead code: EndSessionModal (the dock's End menu ends for everyone), SampleShow.

### Third pass (owner screenshots, 2026-11-12, built)

- **Stage shows the program**: when a scene is on air, host and producers see it on the stage exactly as viewers get it (StreamYard/Restream model); a "Program / People" switch returns to the plain grid. Guests always see the grid. The Scenes panel no longer repeats the 16:9 picture.
- **Recording quality is real**: the camera now opens at the chosen quality (it was always 720p, so 4K and 1080p were only bitrates). The call's top layer is capped at 2.5 Mbps with simulcast. Settings shows what the camera actually gives ("3840×2160 at 30 fps"). Quality is remembered per computer.
- **Green room devices are used**: the studio opened the browser's default camera and mic, ignoring the green room's choice. Fixed; Settings can switch camera and mic (locked while recording, so a take never changes source).
- Sounds: "Stop for everyone" stops the sound locally too. People: Mute everyone hidden when alone. Dock: lime ring on the mic while you talk; connection as four bars and a word. Tiles: muted is a small red mic badge. Empty seat: a grey tile. Chat: one-tap backstage messages.

### Fourth pass (owner screenshots, 2026-11-12, built)

- **Mirror**: only your own view is mirrored (camera caret > Mirror my view, remembered per computer); guests and the backstage card show the true picture. The host can mirror a person (Scenes > arrange seats > Mirror); it is saved on the session (`seats.look.flip`) so the program, the stream and everyone's tiles follow. Person layers in the setup editor have Mirror (video only; the name tag stays readable). The OBS-style "Flip horizontal" transform would also flip text.
- **Dock**: camera and mic choice in the caret menus (with speakers under the mic), locked while recording; connection bars only appear when the connection is weak (calm by default); the Record caret is its own circle.
- **Green room**: every check mark explains itself on hover. "Chat support" and "How to connect" in Need help? do nothing yet: tracked as `help-chat-support`, `help-how-to-connect`.
- **Joining screen**: the light studio's silhouette with a status card (the old skeleton was invisible on white).

### Still open

- Check 4K with a real 4K camera (Playwright's fake camera reports 3840×2160 at 20 fps): CPU and file sizes on a normal laptop.
- Phone width and Safari (`rec-cross-browser`).
- Old-style screens outside the studio's main path: Visual effects, teleprompter/notes editor, reconnecting overlay, recording analytics dialog.

## Already built that answers the research

- Recording survives refresh, crash and guest drops (crash journal, auto-rejoin): findings 1, 6, 8.
- Guests finish uploads on the end screen; abandoned uploads finish when they reopen Cue: finding 8.
- Host waits for a dropped host instead of ending or promoting: finding 6.
- Host mute / camera off / remove: finding 8.
- Camera-optional join: finding 8.
