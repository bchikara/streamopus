# 04 · Live Chat & Audience Interaction

Researched 2026-11-11. Tags: **[docs]** = official platform developer docs, **[vendor]** = a competitor's own claim, **[user]** = reviews or forum posts, **[3p]** = third-party blog or library. Reddit was not checked.

## Summary

- Every serious competitor merges chat from all destinations into one feed. The real differences are **which platforms support reply and moderation** (YouTube, Twitch and Kick are deep; Facebook Pages is partial; LinkedIn is read and reply only; TikTok and Instagram mostly have no API) and **how reliable the feed is**. Users complain about dropped or late messages, not about missing features.
- YouTube is the binding constraint. Reading chat costs 5 quota units per call against a default of 10,000 units a day, whether you poll with `list` or stream with `streamList` ([docs](https://developers.google.com/youtube/v3/determine_quota_cost)). One streamList connection per broadcast plus a quota audit is required before scale.
- Twitch has stopped enforcing its "no merged chat on the Twitch video" rule, but the written guideline remains ([3p](https://upstream.so/blog/twitch-allows-unified-chat-simulcasting-rules/)). A merged chat panel for the host is safe. Showing a merged overlay on stream is a small policy risk.
- Cue's differentiator: chat that feeds the AI clip pipeline (chat-velocity "moments"), plus on-screen comments that are also written into the recording timeline.

## Per-platform chat capability

| Platform | Read | Send / reply | Moderate via API | On-screen use | Limits / notes |
|---|---|---|---|---|---|
| **YouTube** | `liveChatMessages.list` (poll) or `streamList` (server-streaming gRPC/HTTP, replays recent history, resumes with `pageToken`) [[docs]](https://developers.google.com/youtube/v3/live/docs/liveChatMessages/streamList) | `insert` (20 units) | Delete (20); `liveChatBans` permanent or temporary timeout, default 300 s (200 units) [[docs]](https://developers.google.com/youtube/data/live/reference/rest/v3/liveChatBans); add/remove moderators (200) [[docs]](https://developers.google.com/youtube/v3/determine_quota_cost) | Message types include `superChatEvent`, `superStickerEvent`, `newSponsorEvent`, `membershipGiftingEvent`, `pollDetails`, `tombstone`, `userBannedEvent` [[docs]](https://developers.google.com/youtube/v3/live/docs/liveChatMessages) | 10k units/day default. Polling every 10 s is about 1,800 units/hour [[3p]](https://lumio-docs-prod.pages.dev/developer-guide/youtube-api-quota). No slow-mode or blocked-words endpoint found. |
| **Twitch** | EventSub `channel.chat.message` is the preferred method. IRC is labelled "historical" [[docs]](https://dev.twitch.tv/docs/chat/) | Send Chat Message API (separate rate bucket) | Ban/timeout, delete, chat settings (slow, followers, emote modes), blocked terms, AutoMod, Shield Mode, warn, mods, pinned messages, polls, predictions, shoutouts [[docs]](https://dev.twitch.tv/docs/api/reference/) | Bits, subs and raids arrive via EventSub | 20 msgs/30 s (100 as broadcaster/mod). Going over means an ignore for 1 hour [[docs]](https://dev.twitch.tv/docs/chat/) |
| **Facebook Page** | Poll `/{live-video-id}/comments` or SSE `streaming-graph.facebook.com/{id}/live_comments` and `live_reactions` [[docs]](https://developers.facebook.com/documentation/live-video-api/interact-with-viewers) | Page replies work in Restream and Streamlabs [[vendor]](https://support.restream.io/en/articles/2379624-what-is-restream-chat) | Delete and block (StreamYard exposes these) [[vendor]](https://support.streamyard.com/hc/en-us/articles/13649000928020-How-to-Block-Viewers-Ban-Guests-and-Moderate-the-Chat) | Reactions stream | Error 613 rate limit. Missing `from` fields reported [[user]](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/50021726/facebook-streaming-graph-live-comments-works-partly). Profiles are read-only in Restream and Streamlabs; Groups are unsupported in StreamYard. |
| **LinkedIn** | Restream, StreamYard and OneStream read it [[vendor]](https://onestream.live/unified-chat/). Public docs only expose generic `socialActions/comments`. The Live Events API covers status and streams only [[docs]](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/live-video) | Reply works, but **viewers must refresh to see it** [[vendor]](https://support.restream.io/en/articles/2379624-what-is-restream-chat) | Reply and delete only, no hide [[3p]](https://www.postpeer.dev/blog/how-to-manage-linkedin-comments-with-api) | Text only | Requires LinkedIn partner (Live) approval |
| **Kick** | Webhook `chat.message.sent` (official public API, OAuth) [[3p]](https://skills.sh/goncy/skills/kick-api) | `chat:write` | `moderation:ban`; DELETE `/chat/:id` added Dec 2025 [[3p mirror of changelog]](https://kelaenderkoe.pages.dev/keep-https-docs.kick.com) | | Webhooks have dropped out before [[user]](https://github.qingwei-s.workers.dev/KickEngineering/KickDevDocs/discussions/312). Restream supports full read, reply and relay. |
| **X** | Restream reads and replies [[vendor]](https://support.restream.io/en/articles/2379624-what-is-restream-chat); Streamlabs is read-only [[vendor]](https://streamlabs.com/multistream/multichat) | Partial | None found | | No public live-chat API doc found |
| **TikTok** | No official API. Unofficial `tiktok-live-connector` relies on reverse engineering and a third-party signer and breaks when TikTok changes [[3p]](https://npmjs.com/package/tiktok-live-connector) | Session cookie only, with suspension risk | None | Gifts and likes (unofficial) | Restream: no TikTok chat at all |
| **Instagram** | Restream reads and replies [[vendor]](https://support.restream.io/en/articles/2379624-what-is-restream-chat). StreamYard: comments do not appear [[vendor]](https://streamyard.com/blog/streaming-software-for-instagram-live) | Partial | None | | |

## How leading products do it

- **Restream Chat** [vendor]: merged feed covering 12 sources. You can reply to all destinations or to one, and a relay bot copies comments across platforms. Chat exports as an anonymized CSV after the stream ([ideas board](https://ideas.restream.io/new-feature-requests/p/export-chat-messages)). Studio has a "Show on stream" chat overlay ([blog](https://restream.io/blog/chat-overlay-in-restream-studio/)).
- **StreamYard** [vendor]: Comments panel with click-to-feature, plus an automatic Chat Overlay on paid plans. Overlay sources are YouTube, LinkedIn, Twitch and others; Facebook Groups and Instagram are excluded ([help](https://support.streamyard.com/hc/en-us/articles/37760002843924-Display-Viewer-Comments-On-Screen-with-StreamYard-s-Chat-Overlay)). In-studio moderation covers **only three destinations** (YouTube: timeout and block; Facebook Page: delete and block). Comments from a guest's destinations cannot be moderated ([help](https://support.streamyard.com/hc/en-us/articles/13649000928020-How-to-Block-Viewers-Ban-Guests-and-Moderate-the-Chat)). Polls are on all plans ([help](https://support.streamyard.com/hc/en-us/articles/47802382745748-How-to-Use-Polls-in-StreamYard)). On-Air webinars let the host send a join link to a commenter so they come on screen ([blog](https://streamyard.com/blog/how-to-stream-qa-sessions)).
- **Streamlabs Multichat** [vendor]: read and post on YouTube, Twitch and Facebook Pages; read-only on Kick, X and Facebook Profiles; Ultra plan. Moderation is handled separately by Cloudbot ([page](https://streamlabs.com/multistream/multichat)).
- **Ecamm** [vendor]: Comments window covering Facebook, Instagram, YouTube, Twitch, Amazon Live and X, with per-platform badges and one-click promotion to an on-screen overlay ([support](https://support.ecamm.com/en/articles/6931862-streaming-with-ecamm-live)).
- **PRISM** [vendor]: a "PRISM Chat" source that renders merged chat on screen; Custom RTMP is excluded ([guide](https://guide.prismlive.com/desktop/guides/sources/prism-chat-source/using-prism-chat-source)).
- **OneStream** [vendor]: chat from Facebook Pages, YouTube, Kick, LinkedIn Pages and Twitch. Facebook Profiles can be read but not answered ([page](https://onestream.live/unified-chat/)).
- **Social Stream Ninja** [vendor]: free and open source, uses a browser extension to scrape 100+ sites including TikTok and Zoom. Feeds overlays, text-to-speech and polls ([site](https://socialstream.ninja)). It covers more platforms than any API-based tool, but only by scraping.
- **Bots** [3p]: Fossabot (Twitch, YouTube, Kick) is recommended most for moderation. Nightbot's Kick support is unclear, and Moobot is Twitch-only. None do real LLM moderation; they all use rules ([comparison](https://gyre.pro/blog/best-chatbot-to-use-for-streaming)). Castr: no unified-chat documentation found.

## User needs, ranked with evidence

1. **Reliable, low-latency feed.** "Have to restart Restream Chat… messages don't show up"; chat "drops connection… even though it says it's connected"; messages posted "in blocks of 5–10" [[user, Capterra/Software Advice]](https://www.softwareadvice.com/webinar/restream-profile/reviews/), [[Capterra]](https://www.capterra.com/p/184117/Restream/reviews/).
2. **All platforms in one place.** OBS users ask for merged chat because "no single plugin" does it [[user, OBS forum]](https://obsproject.com/forum/threads/plugin-for-chat-from-multiple-sources.139261/). Instagram, TikTok and Facebook Groups gaps are documented above.
3. **Moderation in one place.** StreamYard sends users back to the native platform for anything outside its three destinations [[vendor]](https://support.streamyard.com/hc/en-us/articles/13649000928020-How-to-Block-Viewers-Ban-Guests-and-Moderate-the-Chat).
4. **Reply that actually lands.** The LinkedIn refresh caveat [[vendor]](https://support.restream.io/en/articles/2379624-what-is-restream-chat), and replies limited by platform elsewhere.
5. **Chat after the show.** Restream's top-level ideas post on export (now shipped) [[vendor board]](https://ideas.restream.io/new-feature-requests/p/export-chat-messages). VOD chat-archive scrapers exist for Twitch [[3p]](https://apify.com/devilscrapes/twitch-vod-chat-archive).
6. **Vertical-stream chat.** No vendor documentation found. This is a gap Cue could fill rather than a demand with evidence behind it.

(G2 and Trustpilot complaints for StreamYard are mainly about broadcast lag, support and billing, not chat [[user]](https://www.trustpilot.com/review/streamyard.com).)

## Recommended design for Cue

Cue already has guest/backstage chat (`backend/src/socket/handlers/chatHandlers.ts`, `models/ChatMessage.ts`). Keep that separate, as a "Backstage" tab, from the new "Audience" tab.

**1. Ingest service (server-side, one per live session)**
- Adapters: YouTube `streamList` (one connection, reconnect with `pageToken`), Twitch EventSub WebSocket, Facebook SSE `live_comments`, Kick webhook, LinkedIn polling once partner approval comes through.
- Normalize every message to `{platform, author, badges, text, emotes, amount?, type, ts, platformMsgId}`. Fan out over the existing Socket.IO studio room and persist with the **recording-relative timestamp**.

**2. In-studio chat panel**
- Merged feed with a platform badge and a per-platform filter. Super Chats, Bits and gifts are pinned in a highlight lane. The host can pin messages and flag questions into a "Q" queue.
- Reply box: "All" or a single platform, disabled with a tooltip wherever the API can't post.

**3. On-screen comment**
- Click a message to show it as a lower-third card. Use the cue design system (dark card, `cue-lime` #C7F000 accent, platform badge) and offer 3 styles: card, bubble, ticker.
- Render into the canvas compositor so the comment appears in the stream, the recording and the clips.
- Auto-overlay is optional, with a per-destination "don't show other platforms' chat on Twitch" toggle to cover the Twitch guideline risk.

**4. Moderation**
- One menu (delete, timeout, ban) mapped to whatever each API supports, with the rest greyed out.
- Cue-side blocked words and link filter: hide from panel and overlay, and optionally delete on the platform.
- Twitch slow mode and AutoMod passthrough.
- Co-host "moderator" role inside Cue.
- Later: LLM toxicity and spam classifier on the normalized stream, suggest-only at first.

**5. Chat-driven moments**
- Compute message velocity in 10-second windows against a session baseline, weighted by unique chatters. Flag spikes and set clip start about 30 s earlier [[3p]](https://www.opus.pro/mcp/inspiration/clip-the-moments-your-live-chat-exploded).
- Super Chats, polls and featured comments also become markers.
- Feed the markers into the AI clip ranker. Export the chat replay as JSON/CSV and burn it into the VOD timeline.

**Risks**
- **YouTube quota:** 10k units/day caps you at roughly a few streams a day for the whole app. File the quota audit early and never poll with `list` [[docs]](https://developers.google.com/youtube/v3/determine_quota_cost).
- **LinkedIn and Facebook app review lead time:** weeks.
- **TikTok/Instagram:** no official path. Don't promise them; label them "coming" or use Social Stream Ninja-style capture at the user's own risk.
- **Kick webhooks are unstable:** add health checks and a "chat reconnecting" UI state.
- **Twitch guideline on merged overlays** [[3p]](https://upstream.so/blog/twitch-allows-unified-chat-simulcasting-rules/).
- **Twitch sending limits:** hitting them gets messages ignored for 1 hour [[docs]](https://dev.twitch.tv/docs/chat/).

## Phased recommendation

| Phase | Scope | Why |
|---|---|---|
| **P1** | YouTube + Twitch read, Audience panel, click-to-feature on-screen card, chat persisted with recording timestamps | Covers the core creator segments with the cleanest APIs. Feature parity with StreamYard's free tier. |
| **P2** | Reply (all or one), unified moderation menu, blocked words, highlight lane for Super Chats and Bits, Facebook Page SSE, Kick | Removes the "moderate in one place" complaint. |
| **P3** | Chat-velocity moments into the AI clips pipeline, chat export, Q queue, polls (Twitch native API, plus a Cue-rendered cross-platform poll), viewer call-in via join link | The differentiator: chat becomes clip and VOD data. |
| **P4** | LinkedIn (after partner approval), X, AI moderation assistant, auto-overlay styles for vertical layouts | Long-lead approvals and the riskier platforms. |

## Built (2026-12-01)

- P1/P2 parts done: merged feed (YouTube poll, Twitch IRC, watch page; Facebook Page comments by Graph polling behind `STREAM_CHAT_FACEBOOK`), click to feature, chat saved with the take at its take time (Library "Chat" tab, editor "Chat" panel, CSV/JSON export), moderation menu mapped to each API and greyed with the reason where it is not allowed (YouTube delete/timeout/ban, Twitch delete/timeout/ban via Helix, Facebook delete), per-workspace blocked words, highlight lane for Super Chats, Super Stickers, memberships, Bits and subs, one poller per session across server instances.
- Still to do from the design above: `streamList` instead of `list` polling, Twitch EventSub chat instead of IRC, reply to all platforms at once, Kick (webhooks need a public HTTPS backend), link filter, slow mode/AutoMod passthrough, chat-velocity moments. Nothing here has run against a real YouTube, Twitch or Facebook account yet.
