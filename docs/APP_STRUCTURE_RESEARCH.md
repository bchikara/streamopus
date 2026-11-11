# Outside the studio: research and proposed structure

Research done 2026-11-11 before redesigning the signed-in app around the studio (Shows, Calendar, Clips, Go live, Analytics, Profile, Settings), which the owner said "looks like a dashboard" and should feel like a tool. Three passes: what creators want outside the recording (reviews, feature boards, producer write-ups); how professional creative tools organise everything outside the canvas; and what users need from scheduling, clip review, go-live destinations and the show library.

Evidence limits: Reddit was unreachable; G2 and Capterra pages often returned 403 (search snippets used); many clip-tool "reviews" are competitor or affiliate posts and are marked as such below. Product docs are reliable for how tools are structured; they are not user opinion.

## What creators want outside the studio (ranked)

1. **Find the finished file and hand it to the editor.** "A producer cannot edit a file they cannot find"; export status is unclear; StreamYard has no bulk export. Riverside added collaborator share links and an all-tracks hand-off link. (robertplank.com workflow write-up; Riverside docs; hackceleration, competitor.)
2. **A library that stays organised:** folders, bulk move, drag and drop, archive or trash, search across old recordings including transcripts. Descript's most-voted requests ("Global media library" 174 votes, folders, bulk move, searchable folders); Riverside Trustpilot reviews say the workspace gets messy.
3. **No AI and upsell clutter.** Descript request "Less focus on AI tools" (37 votes): "The Underlord is actively just in the way at all times." Riverside reviewers complain about AI additions crowding the site. AI should appear only as a result in context ("6 clips ready"), never as tiles or banners.
4. **AI clips save time but need a fast human pass.** Clip boundaries need rework (Riverside Magic Clips on Capterra); edits aren't remembered between runs (G2); virality scores aren't trusted ("How do they know?", Opus Clip on Product Hunt). One competitor test: 47 of 76 clips publishable, 19 needed edits, 10 unusable.
5. **Booking guests without back-and-forth.** Creators already use Calendly or SavvyCal with the studio link, an intake form and reminders. Descript's "schedule recording sessions in advance" (77 votes, shipped) was praised for its automatic calendar invite; users want a unique link per guest.
6. **Posting and streaming that don't fail silently.** Disconnected social accounts and failed scheduled posts are the top Opus Clip scheduler complaint (mostly competitor sources); Facebook Page and multi-channel YouTube connections are StreamYard's biggest help topics; a Restream user saw "streaming" while nothing was live.
7. **A guest kit after release** (clip and assets to share), **show notes, titles and timestamps as drafts**, and **an episode status** (idea, booked, recorded, edited, published), which creators track today in Notion or Airtable. Thinner evidence.
8. **Billing and cancelling are the most common Trustpilot anger** for Riverside, StreamYard and Opus Clip: plan, usage and cancel must be easy to find.

## How tools (not dashboards) are organised

- **First screen is your recent work and a way to start**, not metrics: Figma Recents, Logic's project chooser, Descript's always-visible Record and New project, StreamYard's Create block.
- **Modes follow the workflow on one object:** Lightroom Library to Develop to Export; DaVinci Resolve's pages from Media to Deliver. The same thing stays in focus as you move through stages.
- **The library holds the work's own objects:** Final Cut's Library, Event, Project; Ableton's browser; Frame.io's saved-filter collections instead of fixed report pages. Keep list and grid views (Figma users asked for list view back).
- **Queues you clear, not pages you read:** Linear's inbox and My Issues; Things 3's Today and Upcoming.
- **A command palette for getting anywhere** (Linear, Arc), opening instantly with recents.
- **Setups, not settings:** OBS separates Profiles (output, destination, account) from Scene Collections (content); creators pick a kit.
- **Warning:** iOS 18 Photos replaced the plain library with a clever curated home and users pushed back until Apple restored it in iOS 26. Keep a plain, stable library one click away.

Anti-patterns: stat tiles and charts with no task; one sidebar page per backend entity (Calendar, Clips, Destinations, Analytics side by side); AI pushed unasked; feature-promo home screens.

## Verdict per current surface

| Surface | Verdict |
|---|---|
| Home (call sheet) | Keep as the "desk": start, up next, needs you, recents. No metrics or promos. |
| Shows | The centre of the app: Show, then Episode (session, takes, tracks, clips, notes, guest kit). Search, archive, bulk move, list and grid. |
| Calendar | Not a page. "Schedule session" becomes an action that sends a calendar invite with the guest link and prep checklist; upcoming sessions show on the desk and in each show. Works alongside Calendly. |
| Clips (grow) | Not a top-level silo. A review queue inside each episode (keep, trim, skip, edits remembered), plus the desk's "needs you". Publish is a step on selected clips. |
| Go live (hosting) | Not a page. Connections live in the account menu; choosing destinations and titles is a pre-live step; health shows inside the studio. |
| Analytics | Drop for now. Creators check their podcast host and platforms; evidence for in-tool analytics is thin. |
| Profile and Settings | An account menu: profile, connections, plan and billing (easy to cancel). |

## Sources

- https://www.robertplank.com/podcast-workflow-calendly-riverside/
- https://feedback.descript.com/feature-requests/p/less-focus-on-ai-tools-more-focus-on-improving-audio-video-editing
- https://feedback.descript.com/feature-requests/p/global-media-library-with-semantic-search
- https://feedback.descript.com/feature-requests/p/invite-scheduling-podcasts-with-rooms
- https://descript.canny.io/feature-requests/p/folders-in-my-workspace
- https://descript.canny.io/feature-requests/p/move-projects-in-bulk
- https://descript.canny.io/feature-requests/p/searchable-folders
- https://findstack.com/products/descript/reviews?page=2
- https://uk.trustpilot.com/review/riverside.fm?page=8
- https://www.trustpilot.com/review/streamyard.com
- https://www.capterra.com/p/10004414/Riverside/reviews/
- https://www.producthunt.com/products/opus-clip/reviews
- https://www.eesel.ai/blog/opusclip-reviews
- https://bigvu.tv/blog/opus-clip-tested-2026-where-ai-wins-40-percent-discard/ (competitor)
- https://hackceleration.com/labs/switch/streamyard (competitor)
- https://savvycal.com/articles/how-to-schedule-podcast-guests (vendor)
- https://support.riverside.com/hc/en-us/articles/9411972620829
- https://support.riverside.com/hc/en-us/articles/20730261663133-Projects-Overview
- https://support.streamyard.com/hc/en-us/articles/5723120703892
- https://support.streamyard.com/hc/en-us/articles/360052481192
- https://ideas.restream.io/new-feature-requests/p/thumbnail-editing-for-scheduled-events
- https://obsproject.com/forum/threads/bitrate-madness-and-frame-drops-when-streaming-to-youtube.181380/
- https://www.thepodcasthost.com/business-of-podcasting/podcraft-polls-may-2025/
- https://help.figma.com/hc/en-us/articles/30926159906967-FD4B-Tour-the-file-browser-and-customize-your-profile
- https://help.descript.com/descript-tour/drive-view
- https://helpx.adobe.com/lightroom-classic/help/workspace-basics.html
- https://support.apple.com/guide/final-cut-pro/ver91709d39/mac
- https://www.ableton.com/en/live-manual/12/working-with-the-browser/
- https://blog.frame.io/2024/04/09/frame-io-version-4-beta-is-here/
- https://linear.app/docs/conceptual-model
- https://obsproject.com/kb/Profiles
- https://www.macrumors.com/2024/11/21/apples-photos-app-overhaul-controversial/
- https://techcrunch.com/2025/06/09/after-user-backlash-apple-brings-back-tabs-to-the-photos-app-in-ios-26/
- https://forum.figma.com/share-your-feedback-26/bring-back-list-view-for-your-files-38938/index3.html

## Second pass: do other creators agree? (2026-11-11)

The first pass leaned on podcasters and video creators. Two more passes covered gamers and live streamers, and webinar, education, business, church and agency hosts. They disagree in important places.

| Surface | Podcasters | Gamers and streamers | Webinars, education, churches, agencies |
|---|---|---|---|
| Home | Agree | Agree; Start = one click with the last setup; Needs you leads with clips to save before the Twitch VOD expires (7, 14 or 60 days; 2025 100-hour highlight cap, GamesRadar/Tubefilter) | Agree; Up next matters more (weekly sessions) |
| Library | Shows and episodes | Streams and VODs first; shows are optional grouping | A show is a series; each session needs a replay link viewers can open (Zoom forum: replays stuck in registration loops) |
| Schedule | An action that sends an invite | A public recurring schedule pushed to Twitch, YouTube and Discord (today done by bots like Streamcord) | Recurring schedules are core; unattended auto-start for volunteer church teams (BoxCast reviews) |
| Clips | Review queue | Review queue; AI must understand the game (Eklipse Trustpilot: clipped knockouts, missed the fights) | Review queue (mostly vendor evidence) |
| Go live | Pre-live action | Saved setups: per-platform title, category, tags, thumbnail presets, destinations, layout, connection health (Streamlabs/Restream docs; Restream Trustpilot on missing tags and categories) | Destinations saved per brand or client; LinkedIn Page-admin rules |
| Analytics | Drop | Small per-stream recap (average and peak viewers, followers gained) and a cross-platform trend; sponsors ask for average concurrent viewers (Twitch UserVoice ~150 analytics ideas) | Per-session report: registered vs attended, unique and peak viewers, watch time, CSV/CRM export (Livestorm G2; StreamYard On-Air docs) |
| Settings | Account menu | Account menu | Agencies need a visible client or brand switcher (StreamYard Spaces, Restream brand folders) |

Also called out: streamers punish bloat and upsell nags (Streamlabs Capterra: "too bloated, way too CPU heavy"); multistream reliability (Restream Trustpilot: "Constantly breaking. Disconnects with Kick and Twitch"); educators need editable captions and delivery to an LMS; town halls need private streams and moderated Q&A.

## Revised proposal (all segments)

1. **Home:** one-click Start with the last setup (record or go live), Up next (recurring included), Needs you (clips to review with expiry, failed posts, uploads), recent work.
2. **Library:** every session (recording, stream, class, service) in one list; Shows are optional series that group sessions and carry the recurring schedule. A session opens to: recap (the numbers that fit its kind), files and editor hand-off, clips queue, publish (replay page, YouTube export, captions).
3. **Setups:** reusable kits (OBS profile idea): destinations and their health, per-platform title, category and tag presets, layout and brand. Go live picks a setup.
4. **Account menu:** profile, plan and billing (easy to cancel).
5. Global ⌘K. Later: workspace switcher for agencies; registration, replay pages, editable captions, LMS delivery, private streams, Q&A; sponsor or media-kit export.

No standalone Calendar, Clips, Go live or Analytics pages: analytics is a recap on each session and a trend on each show; scheduling is a recurring schedule on a show that publishes outward (guest invites, Twitch schedule, Discord, YouTube and LinkedIn events).

Thin evidence: gamers using browser studios at all (no gamer reviews of StreamYard-style tools found), agencies, VTubers, IRL streamers, moderation needs.

Second-pass sources: https://www.gamesradar.com/games/a-really-sad-day-for-speedrunning-the-worlds-fastest-gamers-brace-for-brace-for-a-new-twitch-storage-limit-on-all-highlights-and-uploads · https://www.tubefilter.com/2025/02/20/twitch-highlights-100-hours-limit/amp/ · https://www.trustpilot.com/review/eklipse.gg?page=5 · https://streamlabs.com/content-hub/post/streamlabs-desktop-multistream-quick-setup-guide · https://support.restream.io/en/articles/6505602-streaming-software-how-to-go-live · https://www.trustpilot.com/review/restream.io?page=5 · https://www.trustpilot.com/review/restream.io?page=6 · https://www.capterra.com/p/228751/Streamlabs/reviews · https://twitch.uservoice.com/forums/924712-creator-dashboard/category/376450-channel-analytics · https://docs.streamcord.io/schedules/ · https://www.streamscheme.com/the-ultimate-post-stream-checklist/ · https://prochurchmedia.com/boxcast/ · https://g2.com/products/livestorm/reviews · https://support.streamyard.com/hc/en-us/articles/4402024723476 · https://community.zoom.com/webinars-19/zoom-webinar-recordings-stuck-in-registration-loop-1649 · https://podcastpontifications.com/helpful-info/streamyard-business/ · https://edtech.unc.edu/service/panopto/panopto-faq/ · https://www.trustradius.com/reviews/on24-2024-05-21-11-31-11 · https://pcusa.org/news-storytelling/news/2022/11/20/measuring-and-understanding-online-worship-metrics · https://www.linkedin.com/help/learning/answer/128001
