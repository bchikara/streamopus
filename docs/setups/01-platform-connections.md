# Setups: platform connections (research)

Researched 2026-11-11. Question: what it takes to replace "paste RTMP URL + key" with "Sign in with X" so that Cue creates and configures the stream itself, platform by platform. Every claim has a link. **[unverified]** marks claims taken from third-party or secondary sources, or from my own knowledge, that I did not re-check against official docs this session.

## Summary

- **Automatable now, self-serve:** **YouTube** (create the broadcast and stream, bind them, go live, read and write chat, check stream health) and **Twitch** (read the stream key, set title, category and tags, chat). **Kick** has a public OAuth API with a `streamkey:read` scope and `PATCH /channels` for title, category and tags.
- **Automatable, but app review or verification comes first:** **Facebook Pages and profiles** (Meta App Review for the Live Video API and `publish_video`), **YouTube** in production (Google sensitive-scope verification, plus a quota audit if 10k units/day is not enough), **X** (Livestream API; the access terms were not found).
- **Needs partner approval, may be refused:** **LinkedIn** (Live Events API program, use-case-bound terms), **Instagram** (Meta Live API, only for eligible accounts), **Trovo** (stream-URL endpoint limited to "specific clients").
- **Closed or manual only:** **Facebook Groups** (Groups API removed in April 2024), **TikTok** (keys are granted per account by TikTok; no public go-live API found), **Rumble** (RTMP key only; its "Live Stream API" is a read-only URL the user pastes in).

## Per-platform table

| Platform | Go-live automation | Metadata via API | Chat API | Health/status API | Approval needed | Effort |
|---|---|---|---|---|---|---|
| YouTube | Full: create, bind, transition | Title, description, privacy, schedule, latency, made-for-kids, DVR; thumbnail | Read (streamList) and write | `liveStreams.status.healthStatus` | Google OAuth verification; quota audit to go above 10k | M |
| Twitch | Read stream key (one fixed key per channel) | Title, category, tags, language, CCLs, branded flag | Read and send | Get Streams / EventSub | None (dev app registration) | S |
| Kick | Read key/URL (scope exists) | Title, category, up to 10 tags | Send and delete | Livestreams endpoints, webhooks | None found | S–M |
| Facebook Page/Profile | Full: `POST /{id}/live_videos` returns RTMPS URL | Title, description, privacy, scheduling | Comments via Graph | LiveVideo status | Meta App Review | M–L |
| Facebook Group | None (API removed) | — | — | — | Closed | Manual RTMP |
| Instagram | Official Live API only for eligible accounts | Unclear | Only via Page-linked connection | Unclear | Meta, partner-level **[unverified]** | L / manual |
| LinkedIn | Live Events API | Event-based | Unclear | Unclear | Partner program | L |
| X | Livestream API: sources and broadcasts | Unclear | Read and send | Monitor broadcasts | Unclear | M |
| TikTok | None public | — | — | — | Effectively closed | Manual RTMP |
| Rumble | None (key only) | None | Read-only URL | — | — | Manual RTMP |
| Trovo | Restricted endpoint | Unclear | Yes **[unverified]** | Unclear | "Specific clients" | Manual RTMP |

## Per-platform notes

### YouTube
- **Flow:** `liveStreams.insert` returns the ingest address and stream name. Then `liveBroadcasts.insert`, then `bind`, then `transition` (testing to live to complete), or `enableAutoStart`/`enableAutoStop` instead of manual transitions. Writable fields include title, description, privacyStatus, `selfDeclaredMadeForKids` (set at insert), DVR and monitor stream. DVR and monitor settings cannot change once the broadcast is in testing or live ([liveBroadcasts](https://developers.google.com/youtube/v3/live/docs/liveBroadcasts)). Category exists as `snippet.categoryId`; tags are set on the video, so they likely need `videos.update` **[unverified]**.
- **Quota:** 10,000 units/day by default, resetting at midnight Pacific. The liveBroadcasts and liveStreams methods cost 1 unit each. `liveChatMessages.list` costs 5, `liveChatMessages.insert` costs 20, `thumbnails.set` costs 50 and `videos.update` costs 50 ([quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)). Polling chat with `list` is the quota hog, so use [`liveChatMessages.streamList`](https://developers.google.com/youtube/v3/live/docs/liveChatMessages/streamList) (gRPC server streaming, resumable via `nextPageToken`). Going above 10k needs the [quota/compliance audit](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits) **[process unverified]**.
- **Health:** the `liveStreams` resource reports `status.streamStatus` and `status.healthStatus` ([liveStreams](https://developers.google.com/youtube/v3/live/docs/liveStreams)) **[fields from my own knowledge]**.
- **OAuth:** YouTube scopes are sensitive. Sensitive-scope verification "typically takes 3-5 business days" ([Google](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)). A CASA security assessment applies to *restricted* scopes ([restricted](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)). Developer reports conflict on whether YouTube apps get flagged for CASA ([forum](https://discuss.google.dev/t/casa-assessment-required-but-instruction-email-not-received/266520)). Apps in "Testing" status get refresh tokens that expire after 7 days **[unverified]**.
- **Multiple channels:** one Google login can own several Brand Account channels, and the user picks one at consent. StreamYard documents brand-channel selection, a "wait up to 24 hours" after enabling live, and permission failures on managed brand accounts ([StreamYard](https://support.streamyard.com/hc/en-us/articles/5405822273940-Connect-a-YouTube-Channel), [errors](https://support.streamyard.com/hc/en-us/articles/31424610623508-I-m-getting-an-error-message-when-connecting-to-YouTube), [OBS forum](https://obsproject.com/forum/threads/live-streaming-not-enabled-on-yt-account-error-message.174356/)).

### Twitch
- `Get Stream Key` requires `channel:read:stream_key` ([ref](https://dev.twitch.tv/docs/api/reference/streams#get-stream-key)). `PATCH /helix/channels` requires `channel:manage:broadcast`. It sets title (140 chars max), `game_id`, language, delay (0–900 s, Partners only), up to 10 tags of 25 chars each with no spaces (AutoMod-checked), up to 6 content-classification labels, and `is_branded_content` ([ref](https://dev.twitch.tv/docs/api/reference/channels#modify-channel-information)). Twitch has no "create broadcast" step: the stream goes live when ingest starts.
- **Chat:** [Send Chat Message](https://dev.twitch.tv/docs/api/reference/chat#send-chat-message), read via EventSub. **Rate limits:** a token bucket with `RateLimit-*` headers ([guide](https://dev.twitch.tv/docs/api/guide/)). The 800 req/min figure is a community report **[unverified]**.
- **Tokens:** short-lived access tokens plus refresh tokens ([refresh](https://dev.twitch.tv/docs/authentication/refresh-tokens/)). Lifetimes **[unverified]**.

### Kick
- **Public API:** `api.kick.com/public/v1` ([docs](https://docs.kick.com/)). `PATCH /channels` with `channel:write` accepts `stream_title`, `category_id` and `custom_tags` (10 max). The `GET /channels` schema includes `stream.key` and `stream.url`, and the `streamkey:read` scope is described as "Read a user's stream URL and stream key" ([channels](https://docs.kick.com/apis/channels.md), [livestreams](https://docs.kick.com/apis/livestreams.md)). Which scope actually returns the key is **unverified**; test it.
- **Chat and tokens:** chat send and delete plus moderation endpoints exist. Refresh tokens were made "reusable" on 2025-11-25 (changelog on [docs.kick.com](https://docs.kick.com/)).

### Facebook (Pages, Profiles, Groups)
- **Go live:** `POST /{page-or-user-id}/live_videos?status=LIVE_NOW` returns `secure_stream_url` (RTMPS). End the stream with `end_live_video=true` ([getting started](https://developers.facebook.com/docs/live-video-api/getting-started)). Scheduling now uses `status=SCHEDULED_UNPUBLISHED`; `planned_start_time` returns an error ([page live_videos](https://developers.facebook.com/docs/graph-api/reference/page/live_videos), [scheduling](https://developers.facebook.com/documentation/live-video-api/guides/scheduling)).
- **Eligibility:** since 2024-06-10, the account must be at least 60 days old and the Page or professional-mode profile must have at least 100 followers (error subcodes 1363120 and 1363144) ([getting started](https://developers.facebook.com/docs/live-video-api/getting-started)).
- **Permissions:** `publish_video`; the Live Video API feature requires App Review ([features](https://developers.facebook.com/docs/features-reference/live-video-api)). The Page-level permissions (`pages_show_list`, `pages_manage_posts`, `pages_read_engagement`) are **unverified**.
- **Groups:** the Groups API (`publish_to_groups`) was deprecated in v19, and third-party apps were removed from Groups on 2024-04-22 ([Restream](https://support.restream.io/en/articles/9041527-facebook-groups-api-changes), [StreamYard](https://support.streamyard.com/hc/en-us/articles/25259285705492-Stream-to-a-Facebook-Group)). Profiles and Pages were unaffected ([Ecamm](https://ecamm.com/blog/?p=3556)).
- **Tokens:** long-lived user tokens last about 60 days, and Page tokens derived from them do not expire **[unverified]** ([tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)). Vendors report that disconnects come from password changes, removed permissions and the reconnecting user not being a Page admin ([Switchboard](https://kb.switchboard.live/articles/9506172529943-how-to-re-authorize-a-destination-in-switchboard), [Planable](https://help.planable.io/articles/1889349-page-disconnected-troubleshooting)).

### Instagram
- **No self-serve API.** Restream's Meta connection requires a public Creator or Business account with 1,000+ followers, at least 60 days old, linked to a Facebook Page the user manages. Chat comes through only on that path ([Restream](https://support.restream.io/en/articles/6379108-stream-to-instagram)).
- **Fallback:** a per-broadcast key from Instagram Live Producer, which changes every broadcast and gives no chat ([Restream](https://support.restream.io/en/articles/18180232-stream-to-instagram-with-a-stream-key)).
- **Follower rule:** Meta raised the go-live minimum to 1,000 followers in August 2025 ([Engadget](https://www.engadget.com/apps/instagram-public-accounts-with-less-than-1000-followers-can-no-longer-go-live-133049758.html)).

### LinkedIn
- **Live Events API:** since 2023-06-30 "all partners may request access" through developer.linkedin.com. The Development tier is about 100 requests/day per API; Standard needs approval ([release notes](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/live-video/release-notes), [Live Events APIs](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/live-video)). Use is restricted to the declared use case (program terms, seen only on a mirror **[unverified]**).
- **Eligibility and fallback:** the member or Page must also be eligible for LinkedIn Live. The fallback is a custom-RTMP event ([LinkedIn help](https://www.linkedin.com/help/linkedin/answer/128901)).
- **Tokens:** access tokens last 60 days, and partner refresh tokens 365 days **[unverified]** ([refresh tokens](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens)).

### X / Twitter
- **Livestream API:** manages persistent RTMPS sources and broadcasts (create, publish, monitor, end) plus live chat. Scopes are `broadcast.read` and `broadcast.write`. Protected accounts cannot broadcast, and `/2/users/:id/...` routes are removed on 2027-01-01 ([intro](https://docs.x.com/livestream-api/introduction), [getting started](https://docs.x.com/livestream-api/getting-started)).
- **Unknowns:** access tier, cost and settable metadata were not found, so the paid-tier requirement is **unverified**. Media Studio RTMP requires Premium according to Socialive **[unverified]** ([Socialive](https://support.socialive.us/support/solutions/articles/67000686130-livestream-to-x-twitter-media-studio-via-rtmp)).

### TikTok
- **No public go-live API found.** TikTok approves keys per account. Since 2025-07-07, access through third-party tools requires at least 50% gaming content ([Restream](https://support.restream.io/en/articles/6721574-stream-to-tiktok)). Streamlabs reports access being revoked across third-party tools ([Streamlabs](https://support.streamlabs.com/hc/en-us/articles/35259691237147-TikTok-Live-Streaming-Access-Revoked-No-Violations)).
- **StreamYard:** treats TikTok as Custom RTMP ([StreamYard](https://support.streamyard.com/hc/en-us/articles/360051974452-Create-a-Live-Stream-on-TikTok)).

### Rumble
- **RTMP only.** Rumble supports a static stream key ([static key](https://rumble.support/help/static-stream-key-instructions)).
- **"Live Stream API":** an unauthenticated URL containing the user's key, used for reading chat and status ([Rumble](https://rumblefaq.groovehq.com/help/how-to-use-rumble-s-live-stream-api)). StreamYard uses it to pull comments into the studio ([StreamYard](https://support.streamyard.com/hc/en-us/articles/360055258692-Can-I-stream-to-Rumble-TV-with-StreamYard)).

### Trovo
- **Restricted access.** The open platform has OAuth ([APIs](https://developer.trovo.live/docs/APIs.html)). "Get Live Stream Urls" (added October 2021) is limited to specific clients ([changelog](https://developer.trovo.live/docs/Change%20Log.html)). Treat Trovo as manual RTMP.

## How competitors do it

- **StreamYard:** OAuth for YouTube (with Brand-channel selection), Facebook and LinkedIn. Custom RTMP for TikTok, Rumble and Facebook Groups.
- **Restream:** OAuth for most platforms. Stream-key fallbacks for Instagram and TikTok, and Custom RTMP for Rumble, which needs a paid plan and does not sync the title ([Restream Rumble](https://support.restream.io/en/articles/9322994-stream-to-rumble)).
- **Streamlabs:** TikTok depends on TikTok granting access.
- **Ecamm:** Facebook Profiles and Pages only after the Groups change.
- **OBS:** a built-in YouTube OAuth integration **[unverified detail]**.

## Recommended order for Cue

1. **Twitch:** no review, about one day of work. Read the key and push title, category and tags. Fallback: manual key.
2. **YouTube:** start Google verification now, since it takes days. Build create, bind and auto-start, plus `streamList` chat and health polling. Budget quota per stream: roughly 10–20 units without chat writes. Fallback: manual key from YouTube Studio.
3. **Kick:** public API; confirm the stream-key scope first. Fallback: manual key.
4. **Facebook Pages and profiles:** submit Meta App Review early, with a screencast. Fallback: Live Producer key, which is per broadcast unless the user sets a persistent key **[unverified]**.
5. **X:** apply and check pricing. Fallback: Media Studio RTMP.
6. **LinkedIn:** apply to the Live Events program; expect weeks or more and a possible denial. Fallback: custom-RTMP event.
7. **Manual RTMP only:** Instagram (until eligible), TikTok, Rumble (optionally ingest the chat URL), Trovo and Facebook Groups.

Keep the existing encrypted RTMP destination as the universal fallback. Model OAuth destinations as `{platform, accountId, channelId/pageId, tokens}` and resolve the ingest at go-live time.

## Risks

- **Review timelines** at Google, Meta and LinkedIn are outside Cue's control, and LinkedIn and Trovo may refuse access.
- **YouTube quota:** chat polling with `list` at 5 units per call can exhaust 10k/day at scale.
- **Token churn:** Meta tokens expire after about 60 days, Google tokens stop working after 7 days while the app is in "Testing", and password changes and permission removals cause silent disconnects. Cue needs a "reconnect" UI and a pre-flight token check before going live.
- **Eligibility errors:** YouTube's 24-hour enablement wait, Facebook's 60-day/100-follower rule, Instagram's 1,000-follower rule and TikTok's gaming rule. Surface these as clear messages.
- **Policy churn:** X is moving routes on 2027-01-01, TikTok's rules change often, and Meta removed Groups with little notice.
- **Security:** OAuth refresh tokens are long-lived credentials; encrypt them like the stream keys are today.
