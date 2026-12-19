# Setups: what they are and what they hold

A **Setup** is a reusable go-live kit, the way OBS keeps profiles and scene collections: everything about how a show looks and where it goes, saved once and picked when going live. Research was done 2026-11-11 across podcasters, live streamers and gamers, and webinar, church and education hosts. The development plan is in [PLAN.md](PLAN.md).

## The research

| File | Covers | One-line takeaway |
|---|---|---|
| [01-platform-connections.md](01-platform-connections.md) | Signing in with each platform so destinations, titles, categories and health are automatic | Twitch, YouTube and Kick can be automated now (YouTube needs Google verification for production); Facebook, X and LinkedIn need app review or partner approval; TikTok, Instagram (mostly), Rumble, Trovo and Facebook Groups stay manual RTMP. |
| [02-scenes-layouts-templates.md](02-scenes-layouts-templates.md) | Layouts, grids, scenes, starter scenes, branding, templates, vertical | Everyone has converged on Brand kit + Scenes switched in one click. Users want more and saved layouts, vertical alongside horizontal, per-person placement, readable name tags, and templates that carry their media. |
| [03-widgets-overlays-plugins.md](03-widgets-overlays-plugins.md) | Lower thirds, banners, tickers, alerts, goals, chat box, polls, countdowns, QR/tips, plugins | Built-in widgets first (podcast, webinar and church needs), then a live event feed for gamer alerts and goals, then pasted widget URLs (StreamElements, Streamlabs) in a sandbox, then a plugin kit. |
| [05-themes-templates.md](05-themes-templates.md) | Themes and templates with Streamlabs as the reference | A template is a one-click kit (brand, scenes, widget styles). Cue builds them from colour tokens, so recolouring is instant and works on everything. |
| [07-streamlabs-editor-parity.md](07-streamlabs-editor-parity.md) | The Streamlabs Desktop and OBS editor, panel by panel, with a parity checklist | Catalogue of sources, add-existing step, right-click Transform menu, mixer per source; Cue adds thumbnails, safe areas and no local CPU. |
| [08-people-layouts-placement.md](08-people-layouts-placement.md) | How people are placed: grids, spotlight, fill vs fit, overlays over faces | Crop cameras to fill, choose the arrangement with the biggest faces, widen a short last row, and keep titles and banners off faces. |
| [04-live-chat-audience.md](04-live-chat-audience.md) | One chat across platforms, on-screen comments, replies, moderation, Q&A, chat-driven clip moments | Reliability matters most. YouTube's API quota is the binding limit. Cue's differentiator: chat becomes clip markers for the AI engine. |

## What a Setup holds

1. **Destinations:** connected accounts (YouTube, Twitch, Kick first) that create and configure the stream on their own, with manual RTMP and an encrypted stream key as the fallback for every platform. Built today: the manual RTMP part.
2. **Go-live details per platform:** title, description, category, tags, privacy and thumbnail, with presets and history.
3. **Look (Brand kit):** logo and its corner, colours, fonts, name-tag style, banner and ticker style, background, overlays, intro and outro clips. A brand can be shared by several setups (a network or church running several shows).
4. **Scenes:** a run of scenes, for example Starting soon (countdown, then auto-advance), Live conversation, Live screen share, BRB and Ending. Each scene has a layout (slots for people, screen share or media, plus a dynamic grid) for 16:9 and later 9:16, a background, overlays and an auto-advance rule.
5. **Widgets:** lower thirds, banner and ticker, featured comment, chat box, countdown, logo or sponsor rotator, QR or tip link; later alerts, goals, event list, polls and Q&A, captions; later pasted widget URLs and private plugins.
6. **Audience:** which chats to bring in, moderation rules (blocked words, links), what to highlight (Super Chats, Bits, gifts), whether chat on screen is automatic or click-to-feature.
7. **Quality and output:** 720p or 1080p, landscape, portrait or both.

Saved setup vs live state: what is changed during a show (current scene, who sits where, the banner on screen) never overwrites the saved setup unless the host chooses "Save to setup".

## What exists in Cue today

- **Setups v1:** name, default, quality, destinations with encrypted keys; the studio's Go live panel fills from a setup.
- **Live output:** LiveKit room composite egress with LiveKit's **default** layout (`backend/src/controllers/livekitController.ts`), so no layout, branding or widgets reach the stream yet. The local Docker setup has no egress service, so live output cannot be tested locally.
- **Canvas prototype:** `/studio/canvas-poc` with frames (scenes) of positioned video blocks, saved in the browser only. Useful as a start for the free-form layout editor later.
- **Chat:** guest and backstage chat inside the studio only; nothing from the platforms.
