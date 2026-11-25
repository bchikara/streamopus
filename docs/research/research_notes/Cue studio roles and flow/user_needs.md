# User needs: browser studio roles, guest experience, producer experience, scenes

Research date: 2026-11-24. Method note: reddit.com is blocked for the research crawler (API 400), and G2, Capterra, StreamYard help center and Riverside help center returned HTTP 403 when fetched directly. As a result, **this file has no direct Reddit quotes**. User voice comes from Trustpilot (page 1 only), G2 reviews mirrored on AWS Marketplace, one Zoom Community thread title, and one long-form producer review. Vendor docs, read through search snippets, describe how products are built. They are evidence of what vendors decided users need, not of user sentiment. Treat counts in this file as anecdote unless they are marked as aggregate.

## 1. What users praise and complain about in StreamYard, Riverside, Restream, Zoom, Ecamm, SquadCast/Zencastr around roles and studio flow

### Takeaway
The public review corpus I could reach praises "guests just click a link" simplicity far more often than it discusses roles. Complaints focus on reliability: uploads, missing guest tracks, glitches on weak connections, refresh and lock-ups, and UI churn. Role and flow problems are documented mostly by vendors' own troubleshooting pages (invite links mangled into audience links, Greenroom vs backstage confusion) and by one producer review that found it hard to switch roles.

### Cited Findings
**Aggregate signals (review platforms)**
- StreamYard on Trustpilot: 4.2/5 from 523 reviews. Page 1 had no reviews about guests joining or producer roles. Complaints were platform-level ("I have to refresh often. Lock-ups..." from GrimGriz, May 2026; "Comments are not showing up from LinkedIn - this is an ongoing issue" from Sep 2026) — [Trustpilot StreamYard](https://www.trustpilot.com/review/streamyard.com)
- Riverside on Trustpilot: 3.9/5 from 570 reviews. Ratings are polarized: 70% 5-star and 18% 1-star. Trustpilot's AI summary says some reviewers report "technical glitches, errors, and crashes during recording sessions" (a paraphrase, not a quote) — [Trustpilot Riverside](https://www.trustpilot.com/review/riverside.fm)

**Praise for guest simplicity (Riverside, G2 via AWS Marketplace, 2026)**
- "none of my guests ever have any issues with understanding how it works" (Kristina S., Sep 23, 2026) — [AWS Marketplace / G2 Riverside reviews p.54](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=54)
- "We typically record just the two of us but have guests occasionally and it's always a seamless experience." (Steve Scarfo, Nov 18, 2026) — [Trustpilot Riverside](https://www.trustpilot.com/review/riverside.fm)
- "It has really helped making recording multiple guests at multiple locations very easy." (Kyle Wilson, Nov 2026). The same reviewer said: "the user interface changing so quickly can sometimes slow me down a little bit." — [Trustpilot Riverside](https://www.trustpilot.com/review/riverside.fm)

**Complaints (Riverside, G2 via AWS Marketplace)**
- One reviewer says browser-based setup "can be a bit finicky depending on the guest's device or connection" — [AWS Marketplace / G2 Riverside reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=132)
- Guest uploads need babysitting: "sometimes you need to leave the browser open to finish the uploads", and guests may have to come back to a link later — [AWS Marketplace / G2 Riverside reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=163)
- A monthly interviewer reported that the last two shows had "blank guest screens in a few places where their files didn't upload or sync properly". Another reviewer said their "camera footage was completely gone" in the editor — [AWS Marketplace / G2 Riverside reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=132)
- "can sometimes be very glitchy, especially during live recordings or when a guest has weak internet" — [AWS Marketplace / G2 Riverside reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=163)
- A UI ambiguity about recording state: as soon as you join a studio, a red record indicator appears on the browser tab, "making it seem like you're recording even if you're not" — [AWS Marketplace / G2 Riverside reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=165)
- "Sometimes the picture in picture works and sometimes it doesn't." (Chelsea M., Sep 22, 2026) and "I couldn't find where my video was" (BalaVishnu R., Nov 4, 2026) — [AWS Marketplace / G2 p.54](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=54)
- One G2 user says guests sometimes struggle to join from tablets and recommends a laptop or PC (from a search snippet) — [AWS Marketplace / G2 Riverside reviews](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=59)

**Role and flow friction in vendor docs**
- Riverside's support page: email clients or calendar events can rewrite a studio invite link into an **audience link**, which leaves the guest invisible in the studio. The page lists "Studio isn't live yet" and "Private studio" as the error symptoms. The fix is to paste the link as plain text — [Riverside support: Guests can't enter the studio](https://support.riverside.com/hc/en-us/articles/10190820974621-Guests-can-t-enter-the-studio-with-the-studio-invite-link)
- Riverside producer review (Streaming Media Producer, Sept 2021, so older): "I can't find an easy way to switch a producer to a guest (or vice versa)... it's easy to send the wrong one and then have to provide a new link." Also: "Guests unfamiliar with the platform think that they are seeing and sending low-quality video" because the preview is capped at 480p and defaults to 240p — [Streaming Media Producer](https://www.streamingmedia.com/Producer/Articles/ReadArticle.aspx?ArticleID=148815&PageNum=2)
- StreamYard: when Greenroom is enabled, guests go to a separate Greenroom instead of the studio backstage. A 2026 third-party review warns readers not to confuse the two. Greenroom is limited to the Teams and Business plans — [StreamYard: Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom); [digioffly review 2026](https://digioffly.com/streamyard-review/)
- StreamYard reviews list the main criticisms as guest caps and tier limits (6 on-screen on Free, 10 on Core, 15 backstage on Advanced) and "Less flexible than OBS for complex scenes and sources". These are mostly affiliate-style sources — [creatoreconomytools](https://creatoreconomytools.com/tool/streamyard); [talks.co](https://talks.co/p/streamyard-vs-riverside/)

### Inferences
- In the review corpus, reliability (guest tracks uploading, no glitches on weak connections, no refresh needed) dominates complaints. Role design is a second-order concern, except where it breaks the session through wrong links, wrong roles or invisible guests.
- Invite links that encode role (studio vs audience vs producer) are a known failure point. Both Riverside docs and the producer review flag sending the wrong link. A single link with role assigned or changed live by the host would remove a whole class of support issues.
- Ambiguity about recording or live state (the red tab dot) is reported as confusing, so state indicators need to be unambiguous.

### Gaps
- No Reddit quotes (crawler blocked). No G2 or Capterra pages for StreamYard, Restream, Ecamm, SquadCast or Zencastr could be fetched (403). Restream Studio, Ecamm Live interview/guest mode and Zoom webinar role complaints are uncovered by sourced quotes.
- No frequency counts by complaint category. Trustpilot was read on page 1 only.

## 2. What producers say they need

### Takeaway
The producer pattern the market has converged on is someone who is in the room, invisible and unrecorded, has full admin controls, and can talk privately to talent. Descript's Control Room is the most complete implementation, with push-to-talk to individuals and DMs. Riverside's producer is unrecorded, but it is Business-plan-only and has no documented talkback. StreamYard offers private chat and 1:1 Greenroom calls, but sourced talkback is absent. Users do ask for "be in the meeting but not in the gallery" (the Zoom community thread references Riverside's producer mode as the model).

### Cited Findings
- A Zoom Community thread title, "Can I exclude / hide myself from gallery view? Similar to producer mode in Riverside?", shows Zoom users asking for an invisible producer seat and naming Riverside's feature as the benchmark (the thread body could not be retrieved) — [Zoom Community](https://community.zoom.com/t5/Zoom-Meetings/Can-I-exclude-hide-myself-from-gallery-view-Similar-to-producer/m-p/160806)
- Riverside: producers "do not appear in the all participant cloud recording, nor do they have an individual cloud recording track". With camera and mic off they are not seen by guests or audience, but they can still monitor and use studio chat. The producer role is Business plan only. A caveat: if a producer shares their screen, uses the Media Board or shares a presentation, that content is recorded as separate tracks — [Riverside: Participant roles](https://support.riverside.com/hc/en-us/articles/5211966178461); [Riverside: producer role details](https://support.riverside.com/hc/pt-br/articles/5252621451805); [Join studio as producer](https://support.riverside.com/hc/en-us/articles/12999448781469); [The Podcast Host review](https://www.thepodcasthost.com/recording-skills/riverside-fm-review/)
- Riverside also documents "Move participants backstage", which lets a producer or host stage-manage guests — [Riverside support](https://support.riverside.com/hc/en-us/articles/19287830081053)
- The 2021 producer review: "The host and guest video gets recorded, and the producer's video does not." An "audience" link lets someone "watch along without their video being shown." The reviewer also complained: "I don't have a way to reliably create backup video recordings." Talkback is not mentioned — [Streaming Media Producer](https://www.streamingmedia.com/Producer/Articles/ReadArticle.aspx?ArticleID=148815&PageNum=2)
- Descript Rooms Control Room: producers "run the show without appearing in it". Producers have "the same admin controls that Hosts and Co-hosts have". They use **push-to-talk** to all participants, to individuals in the Recording Room or to Viewers, plus chat and DMs. "No one on stage can see or hear a Producer" unless the producer uses push-to-talk or chat. Producers and Viewers are listed in a "Not Recorded" section of the People tab, so talent knows they are present. Limits are 3 Producers/Viewers on lower paid plans and 10 on Business/Enterprise — [Descript: Control Room](https://help.descript.com/record/control-room); [Descript: push to talk](https://help.descript.com/record/push-to-talk)
- StreamYard: only hosts and co-hosts can make private 1:1 calls with Greenroom guests. Guests can use the studio's private text chat, which is never shown to viewers. Guests cannot see other participants backstage, only those on stream — [StreamYard: Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom); [work-management.org review](https://work-management.org/marketing/podcast/streamyard-review/)
- A 2023 StreamYard training document for an association says private chat "does not allow one-on-one conversation with individuals in the broadcast session". This conflicts with the newer Greenroom 1:1 calls, so the document may be outdated — [ACAP StreamYard Instructions 2023](https://www.acapcommunity.org/wp-content/uploads/2023/06/2.3.7.4-StreamYard-Training-Document-REVISED-23June2023.pdf)
- Reviews suggest a panel streaming to several networks benefits from a separate chat moderator. Others claim a solo creator can run a multi-guest StreamYard show "with zero technical background" — [digioffly 2026](https://digioffly.com/streamyard-review/); [creatorstackclub](https://www.creatorstackclub.com/software/streamyard)
- Async also ships a "producer mode" — [Async help: What is producer mode](https://help.async.com/en/articles/11824348-what-is-producer-mode)

### Inferences
- The baseline producer need set (invisible, unrecorded, admin powers, can move people on and off stage, can chat) is now table stakes across Riverside, Descript and Async. The differentiators are **private audio talkback to one person** (only Descript documents it) and **not gating the producer role behind the top plan** (Riverside gates it).
- Descript's approach of showing producers to talent in a "Not Recorded" list addresses a trust issue: talent should know who is listening.
- A screen share or media from a producer leaking into the recording (Riverside's caveat) is an edge case to design for. Producer actions that put content on air should be explicit.

### Gaps
- No first-hand producer quotes from Reddit or forums asking for talkback, banner control or cueing. The need is inferred from the features vendors ship and from the Zoom thread title.

## 3. What confuses first-time guests

### Takeaway
Sourced guest confusion centers on four things: (a) links that put the guest in the wrong role or say "studio isn't live yet"; (b) not knowing whether they are being recorded or live (the red tab indicator); (c) a low-res preview that makes guests think they look bad; (d) device and browser limits (tablets, non-Chrome). Upload completion after the call ("keep this tab open") is a recurring post-session confusion for recording tools.

### Cited Findings
- Mangled invite links put guests into audience mode, invisible to the host, with the errors "Studio isn't live yet" and "Private studio" — [Riverside support](https://support.riverside.com/hc/en-us/articles/10190820974621-Guests-can-t-enter-the-studio-with-the-studio-invite-link)
- A red record indicator appears on the tab as soon as someone joins, making it look like recording has started — [AWS Marketplace / G2](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=165)
- Guests think they are sending low-quality video because of the 240p/480p preview — [Streaming Media Producer](https://www.streamingmedia.com/Producer/Articles/ReadArticle.aspx?ArticleID=148815&PageNum=2)
- Guests must leave the browser open until uploads finish, or return to a link later — [AWS Marketplace / G2](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=163)
- Tablets are unreliable for joining, and a laptop or PC is recommended — [AWS Marketplace / G2](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=59)
- Historically, local recording was Chrome-desktop-only. Other browsers could send video but "that beautiful local recording is not an option" (2021) — [Streaming Media Producer](https://www.streamingmedia.com/Producer/Articles/ReadArticle.aspx?ArticleID=148815&PageNum=2)
- StreamYard guests cannot see the stage or what is airing while in the Greenroom — [StreamYard: Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom)
- Counter-signal: several 2026 reviewers say guests have no trouble ("none of my guests ever have any issues") — [AWS Marketplace / G2 p.54](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=54)

### Inferences
- Guests need one unambiguous state line ("Backstage, not recorded" / "Recording" / "LIVE on YouTube"), a "what viewers see" preview, and a reassuring note that their preview is not the final quality.
- Sign-in should not be required for guests. Any account state, such as a guest who is also logged in as a different user, should not hijack the guest role. No sourced complaint was found for the "wrong account" case specifically, so this is an inference from the role-link failures above.
- After the session there should be an explicit "Uploading your tracks, keep this tab open (73%)" state with a safe-to-close confirmation.

### Gaps
- No sourced data on accidental leaves, reconnect UX, or mobile-guest share. No sourced quotes on "joined from wrong account/browser" were found.

## 4. Scenes and layouts: do podcasters and interviewers care, or only live streamers? Which defaults?

### Takeaway
The evidence is thin, but the reviews that discuss layouts treat StreamYard's simple preset layouts, banners and overlays as a strength. The main stated limitation is that they are "less flexible than OBS for complex scenes", which matters to power streamers. Recording-first podcasters in Riverside reviews mention layouts only when they misbehave (picture-in-picture). Simple presets with good defaults fit interviewers. Complex scenes are a live-streamer, power-user need.

### Cited Findings
- StreamYard reviews praise built-in banners, overlays, backgrounds and comment display, and say switching layouts and reordering the backstage lineup "never breaks the flow" (vendor-style claim) — [creatoreconomytools](https://creatoreconomytools.com/tool/streamyard); [talks.co](https://talks.co/p/streamyard-vs-riverside/)
- "Less flexible than OBS for complex scenes and sources" — [creatoreconomytools](https://creatoreconomytools.com/tool/streamyard)
- Riverside user: "Sometimes the picture in picture works and sometimes it doesn't." — [AWS Marketplace / G2 p.54](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=54)
- StreamYard user (Trustpilot, May 2026): "Lock-ups, and this thing with the 'where the cameras go' bar..." (truncated), apparently about layout placement controls — [Trustpilot StreamYard](https://www.trustpilot.com/review/streamyard.com)
- StreamYard user: "I was not able to find my elements and history." (Nov 2026) — [Trustpilot StreamYard](https://www.trustpilot.com/review/streamyard.com)

### Inferences
- Defaults that serve interviewers: auto layout by participant count (solo, then side-by-side, then grid), active-speaker emphasis, a name lower-third on by default, and a single "screen share + speakers" layout. Scenes (saved compositions) are an advanced, opt-in tool for live shows.
- Saved elements (banners, logos) must persist and be findable across sessions. Losing them is a reported complaint.

### Gaps
- No sourced reports of layout or banner changes failing to reach guests or the output (the "sync" problem). I found no evidence either way. Producers may report it on Reddit, which was blocked.
- No data on what share of podcasters use layouts at all.

## 5. Team sizes and recording-only vs live share

### Takeaway
I found no reliable survey data on solo vs host+producer vs co-host team sizes, or on the share of recording-only vs live sessions in browser studios. Adjacent aggregate data shows video podcasting is mainstream. User anecdotes suggest "two hosts plus occasional guests" is a common Riverside pattern.

### Cited Findings
- Edison Research, Podcast Consumer 2025 (aggregate): 51% of the US 12+ population has ever watched a video podcast, 37% in the last month and 26% in the last week — [Edison Research](https://www.edisonresearch.com/the-podcast-consumer-2025/); [Podnews](https://podnews.net/press-release/podcast-consumer-2025)
- Ofcom UK 2025 (aggregate): 29% of podcast listeners prefer to watch when video is available — [Ofcom Audio report 2025](https://www.ofcom.org.uk/siteassets/resources/documents/research-and-data/data/statistics/2025/audio-report-2025/audio-report-2025.pdf?v=397444)
- Spring 2025 survey of 603 weekly US podcast consumers: 58% primarily audio and 42% actively watch video — [Podnews: State of Video Podcasting 25](https://podnews.net/press-release/state-of-video-podcasting-25)
- Sweetfish State of Video Podcasts 2025: 61% of the top 150 podcasts post video regularly. This is a vendor report with a small, top-skewed sample — [Sweetfish](https://www.sweetfishmedia.com/blog/the-2025-state-of-video-podcasts)
- Anecdote: "We typically record just the two of us but have guests occasionally" — [Trustpilot Riverside](https://www.trustpilot.com/review/riverside.fm)
- Producer seat limits signal what vendors expect: Descript allows 3 Producers/Viewers on lower plans and 10 on Business; Riverside's producer role is Business-only — [Descript Control Room](https://help.descript.com/record/control-room); [Riverside roles](https://support.riverside.com/hc/en-us/articles/5211966178461)

### Inferences
- Gating producers to top plans (Riverside) and capping them at 3 (Descript) suggests vendors see dedicated producers as a minority, mostly on pro or business teams. The default flow should be optimized for a solo host or two co-hosts plus 1-2 guests, with the producer as an add-on role.
- Because demand for video podcasts is high, recording-first users need the visual output (layouts, framing) to be decent by default, even if they never go live.

### Gaps
- No public dataset on remote vs in-person podcast recording share, solo vs guest formats, or live vs recorded share inside StreamYard, Riverside or Restream. Vendor-internal reports (Riverside, Restream, Buzzsprout) were not surfaced in searches.
