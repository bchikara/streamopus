# Open on people, hide the producer

Cue already has the right three roles: **host**, **producer** and **guest**. The server rules behind them are sound. The problems are in what each person sees first and in a few loose ends. The studio opens on the scene ("Program") view, which confuses newcomers. The producer link lets anyone in without an account. Scenes show up even in a plain podcast recording, where they do nothing. The best products agree on a simple pattern. Guests click a link, type a name, and control only their own camera and mic. Producers sit in an unrecorded "control room" with almost all host powers. Scenes are a tool for live shows, shown only to the people running the show ([Riverside](https://support.riverside.com/hc/en-us/articles/37999571584925), [Descript](https://help.descript.com/record/control-room)). Cue should copy that pattern and add two things most browser studios lack: private talkback and a clear "Not recorded" list. The code audit also found **four likely bugs** that need a real browser test. The worst two could leak a private talk onto a live stream, or leave the host's own recording silently off. The fix list below starts with your three notes (open on People, producer must sign in, guests keep name-only) and those bugs. Everything else comes after.

Note on sources: the code findings come from a read-only audit of the Cue repo. Nothing was run. File paths are given so an engineer can check them. Outside facts link to each vendor's help pages. Riverside's and StreamYard's help sites blocked direct reads, so some of their facts come from search-result extracts of their official pages.

## Three roles, one clear job each

The market has split into two camps. **Recording-first tools** (Riverside, Descript Rooms) have a separate producer who is not seen, not heard and not recorded by default ([Riverside](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer), [Descript](https://help.descript.com/record/roles)). **Live-first tools** (StreamYard, Restream, Streamlabs) use a signed-in team co-host instead ([StreamYard](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production), [Streamlabs](https://streamlabs.com/content-hub/post/talk-studio-co-host)). Cue does both recording and live, so it should borrow the best of each. Take the invisible producer from Descript. Take the "team member must sign in" rule from StreamYard.

**Host.** The owner of the session. Always on stage and always recorded. Sees everything. Runs everything. Only the host can end the session for everyone. Zoom uses the same rule: one host, and only the host ends the meeting ([Zoom](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)).

**Producer.** Sits behind the scenes. Not seen, not on stream, not recorded. Has nearly all host controls: bring guests on and off, start and stop recording, switch scenes, run the show graphics, mute or remove guests. **Must be signed in with a real account.** Riverside has the same split. Its signed-in "internal" producers get full power. Its link-only "invited" producers cannot start a recording or a live stream ([Riverside](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer)). Your rule is simpler: no account, no producer seat.

**Guest.** Joins with just a name. Controls only their own mic, camera, screen share (if allowed), raise hand, reactions and chat. Waits backstage until brought on. Never sees the controls. StreamYard says it plainly: guests "have no control over the stream. All they can access is their camera and microphone settings" ([StreamYard](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production)).

### How Cue matches this today

The server side already works this way. A person's role comes only from the session owner and the crew list, never from anything the browser sends (`backend/src/services/sessionAccess.ts:17-30`, `backend/src/socket/handlers/access.ts:12-38`). There are two links: a guest link and a producer link (`backend/src/controllers/sessionEntryController.ts:11-41`). Nobody can become host through a link.

The gap is the producer link. Today, a visitor who is not signed in types a name and gets a throwaway guest account on the spot. That happens on **either** link (`sessionEntryController.ts:123-166`). So someone with no account can open the producer link and get producer powers. That breaks your rule. The fix is small. The producer link should send signed-out visitors to sign in. It should also refuse throwaway guest accounts (the ones with `provider:'guest'`).

Producers also have a few powers hidden in the screen but allowed by the server: going live, screen share and editing scenes (`frontend/components/studio/StudioTopBar.tsx:144-146`, `StudioControlBar.tsx:335-336`, `HostView.tsx:425`). That is not a security hole. But it should be a choice you make on purpose, not an accident.

### Recommended role x capability matrix

"Today" shows Cue now. "Recommended" is the target. Items marked "decide" are open decisions for you (see the last section).

| Capability | Host | Producer (signed in) | Guest (name only) | Today vs recommended |
|---|---|---|---|---|
| Join | Owner account | Producer link + real account | Guest link + name | Producer link takes signed-out visitors today. **Change** |
| Seen / heard on stream | Yes | No | Only when on stage | Same |
| Recorded | Yes | No | Only when on stage | Same |
| See People tiles | Yes (default view) | Yes (default view) | On-stage people only | Default is Program today. **Change** |
| See Program / scene view | Yes, one click away | Yes, one click away | No (decide: optional "what viewers see") | Same, plus option |
| Bring guests on / backstage | Yes | Yes | No | Same |
| Start / stop recording | Yes | Yes | No | Same (but see bug 2) |
| Go live / stop stream | Yes | Decide (recommend yes, with host's saved setups) | No | Server allows producer, screen hides it |
| Switch scenes, Show graphics | Yes | Yes | No | Same |
| Edit scenes (open Setups) | Yes | Decide (recommend no for now) | No | Host only |
| Mute / ask to unmute / remove guests | Yes | Yes | No | Same |
| Mute / remove producers | Yes | No | No | Same |
| Private talk to a guest | Yes (not while recording) | Yes | No | Same, plus fix bug 3 |
| Talk to host (talkback) | n/a | Yes, push-to-talk (decide) | No | Host always hears producer today |
| Guest rules (chat, screen, unmute) | Yes | Yes | No | Same |
| Invite links, reset links | Yes | Yes | No | Same |
| Share screen | Yes | Decide (recommend off) | If allowed | Producer button hidden |
| Chat | Yes | Yes | Yes, unless turned off | Same |
| End session for everyone | Yes | No | No | Same |
| Shown in "Not recorded" list to all | n/a | Yes | n/a | **New** |

## Open the studio on people, not on the scene

Your note is right, and the research backs it. Today the studio opens on Program because the toggle defaults to `'program'` (`frontend/components/studio/views/HostView.tsx:100`). The People view, with the tiles and the hover actions (Talk, Backstage, Mute, Remove), is one click away (`HostView.tsx:270-303`).

Browser studios mostly hide the idea of "program vs preview". They show one stage, a backstage strip and a list of saved scenes. A two-screen preview and program setup shows up only in pro desktop tools like OBS and vMix ([OBS](https://obsproject.com/kb/obs-studio-overview), [vMix](https://www.vmix.com/help24/VideoCall.html)). Riverside shows its Scenes panel only to hosts and producers ([Riverside](https://support.riverside.com/hc/en-us/articles/37999571584925)). Interview users mention layouts mostly when they break ("Sometimes the picture in picture works and sometimes it doesn't") ([G2 via AWS](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=54)). Video podcasts are mainstream, though: 37% of Americans 12+ watched one in the last month ([Edison Research](https://www.edisonresearch.com/the-podcast-consumer-2025/)). So the look should be good by default without the user touching scenes.

### When scenes should appear

The rule: **scenes matter only when something composed is being made.** That means a live stream, or a "program recording" (the finished, mixed video). Separate per-person tracks ignore scenes (`frontend/hooks/useGuestRecordingTrigger.ts`, `backend/src/services/programRecording.ts:78-80`). Riverside and Descript treat layout as a hint for the edit, not part of the live recording ([Descript](https://help.descript.com/record/quality), [Riverside](https://support.riverside.com/hc/en-us/articles/22596801513373)).

| Situation | Scenes panel | Program view | "Send to air" prompt |
|---|---|---|---|
| Recording only, no program recording | Hidden (or tucked in "More") | Not offered | Hidden |
| Recording with program recording on | Shown to host and producer | Available, not the default | Shown |
| Getting ready to go live | Shown; Go-live checks ask for a scene | Available; suggest a quick look | Shown |
| Live | Shown | Available; People stays default | Shown |
| Guest, any time | Never | Never (unless you choose the optional viewer preview) | Never |

Today the "Send to air" pin shows during any recording, even when nothing composed is being made (`backend/src/services/stageState.ts:130-153`). That will confuse podcasters. Hide it unless program recording or a live stream is on.

## Three flows, step by step

### Recording-only podcast

This is the most common case. Vendors build for a solo host or two co-hosts with one or two guests. They treat the producer as an add-on: Riverside puts it on its top plan, and Descript caps producers at 3 to 10 ([Descript](https://help.descript.com/record/control-room)). One reviewer's pattern sums it up: "We typically record just the two of us but have guests occasionally" ([Trustpilot](https://www.trustpilot.com/review/riverside.fm)).

Host creates the session and shares the guest link. The guest opens it, types a name and passes the green room device check. The guest lands **backstage**, seeing and hearing the stage but not heard. The host sees them in the People view and the backstage strip and clicks **Bring on**. The host clicks **Record**. Every on-stage person records their own tracks on their own device. The screen shows one clear state line: "Recording". Scenes stay out of sight. The host clicks **Stop**. Each person then sees "Uploading your tracks, keep this tab open (73%)" until it is safe to close. That last step matters. Upload failures are the top complaint in Riverside reviews ("blank guest screens in a few places where their files didn't upload") ([G2 via AWS](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=132)).

### Live show

The common order across StreamYard, Restream, Ecamm and Zoom runs like this ([StreamYard](https://support.streamyard.com/hc/articles/6342816437268), [Restream](https://support.restream.io/en/articles/8107860-getting-started-with-scenes), [Ecamm](https://support.ecamm.com/en/articles/4494648-interview-mode-faq)). Build scenes and branding ahead of time in Setups. Guests arrive backstage. The host or producer does a tech check, using a private talk where needed. Open the Go-live panel, pick the destinations and a starting scene, and run the checks. Optionally show a countdown or intro scene. **Go live.** Bring guests on and switch scenes. Fire lower thirds, banners and comments from the Show panel. Send guests backstage when their part ends. Show an outro scene. **Stop stream.**

In Cue, the studio still opens on People. The Program view and the Scenes panel come forward when the Go-live panel opens. A guest sees a plain "LIVE" state. Cue's guest top bar already has a Live chip (`frontend/components/studio/guest/GuestTopBar.tsx:65-85`).

### Interview run by a producer

This is where Cue can stand out. The host focuses on talking to the guest. The producer handles everything else.

The producer signs in, opens the producer link and lands in the control room. Their own small preview reads "Off stage, not recorded". Cue already has this (`frontend/components/studio/views/ProducerSelf.tsx:16-44`). Guests arrive. The producer sees each guest's device report on the backstage cards, talks to them privately and fixes problems. When the host is ready, the producer brings the guest on and starts recording, or goes live if you allow it. During the show, the producer cues the host by **push-to-talk** or a private chat note. They also handle mutes, scenes and graphics. Afterwards the producer watches the upload progress for every person.

Descript is the model here. Producers "push-to-talk to all participants or to individuals". They are listed under "Not Recorded" so talent knows who is listening ([Descript](https://help.descript.com/record/control-room)). StreamYard uses an @mention that pops a banner on the person's screen as a cue card ([StreamYard](https://support.streamyard.com/hc/en-us/articles/4644588357012-Using-Private-Chat-Direct-Messages)). Riverside, StreamYard and Restream document **no** private audio talkback to the host ([Riverside](https://support.riverside.com/hc/en-us/articles/5252621451805-The-producer-role-Details)).

## What syncs to whom

Cue sends most shared state in one bundle called `stage-state`. It goes to everyone in the studio, guests included, and a copy goes to the stream renderer (`backend/src/services/stageState.ts:46-65`, `:195-210`). That design is simple and good. Two things need work. Guests receive more than they need, such as producer IDs, scene lists and private talks. And live-stream status is not pushed at all. Each screen asks every 8 seconds (`frontend/hooks/useLiveStatus.ts:7-21`).

| State | Host | Producer | Guest | Stream renderer | Today | Recommended change |
|---|---|---|---|---|---|---|
| Who is on stage, seat order, framing | Yes | Yes | On-stage people only | Yes | Full list to all | Fine; trim guest copy later |
| Backstage guests and device reports | Yes | Yes | No | No | Control room only | Same |
| Live scene and scene list | Yes | Yes | No | Active scene only | Sent to guests, not shown | Stop sending scene list to guests |
| Show graphics (lower third, countdown, ticker) | Yes | Yes | Optional viewer preview | Yes | Guests receive, never shown | Tie to the "what viewers see" decision |
| Private talks | Both people in the talk | Yes | Only the guest in the talk | **Never** | Sent to all; renderer ignores talks (bug 3) | Send to the people in the talk only; keep off air |
| Guest rules | Yes | Yes | Own rules | No | All | Same |
| Recording on/off + timer | Yes | Yes | Yes | n/a | Pushed | Same, but fix bug 2 |
| Live on/off | Yes, with detail | Yes, with detail | "Live" only | n/a | Asked every 8 s | Push on change |
| Producers present | Yes | Yes | Yes, as a "Not recorded" list | No | Sent as IDs only | Show the list to guests |
| Chat | Yes | Yes | Yes | No | All | Same |
| Raise hand, reactions | Yes | Yes | Yes | No | All | Same |
| Studio Mode "next scene" | That tab only | That tab only | No | No | Not shared | Share between host and producer |
| Program vs People toggle | That tab only | That tab only | n/a | n/a | Default Program | Default People |

## Gaps against the best products

| Area | Best in class | Cue today | Gap |
|---|---|---|---|
| Producer sign-in | Riverside: signed-in producers get full power, link-only producers are limited ([Riverside](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer)) | Producer link accepts signed-out visitors | **High.** Require sign-in |
| Producer visibility | Descript "Not Recorded" list visible to all ([Descript](https://help.descript.com/record/control-room)) | Producer hidden; guests are not told | Medium |
| Talkback | Descript push-to-talk to all or one person; vMix per-guest audio buses ([vMix](https://www.vmix.com/help24/vMixCallAudio.html)) | Private talk to guests exists; host always hears producer; no push-to-talk | Medium; could be a selling point |
| Cue cards | StreamYard @mention banner ([StreamYard](https://support.streamyard.com/hc/en-us/articles/4644588357012-Using-Private-Chat-Direct-Messages)) | Chat only | Low to medium |
| Scenes hidden from guests | Riverside: hosts and producers only ([Riverside](https://support.riverside.com/hc/en-us/articles/37999571584925)) | Hidden in the screen, but data still sent to guests | Low |
| Scenes only when useful | StreamYard and Restream scenes are a live tool ([Restream](https://support.restream.io/en/articles/8107860-getting-started-with-scenes)) | Program is the default even for podcasts | **High.** Open on People |
| Guest sees the show | Ecamm offers guests an optional program feed ([ProVideo Coalition](https://www.provideocoalition.com/ecamm-live-says-adios-to-skype-via-its-new-interview-mode-beta/)); Riverside guests see layout changes ([Riverside](https://support.riverside.com/hc/en-us/articles/22596801513373)) | Guests see plain tiles only | Decide |
| Backstage hidden from guests | StreamYard guests see only on-stream people ([StreamYard](https://support.streamyard.com/hc/en-us/articles/360043291612-Guest-instructions)) | Same | None |
| Who goes live | Zoom: host only; Streamlabs: co-host only with host present ([Zoom](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033), [Streamlabs](https://streamlabs.com/content-hub/post/talk-studio-co-host)) | Server allows producer; screen hides it; panel shows producer's own setups | Decide, then make it consistent |
| Changing roles mid-session | Descript: allowed, but not while recording ([Descript](https://help.descript.com/record/roles)) | Only a guest-to-producer promotion via the link | Low |
| Wrong-link mistakes | Riverside reviewer: "easy to send the wrong one" ([Streaming Media](https://www.streamingmedia.com/Producer/Articles/ReadArticle.aspx?ArticleID=148815&PageNum=2)) | Two links | Sign-in on the producer link limits the damage |
| Clear state | Reviewer confused by a red dot that looked like recording ([G2 via AWS](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=165)) | REC and Live chips exist | Add one plain state line per role |
| Upload progress after the call | Riverside: guests must keep the tab open ([G2 via AWS](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=163)) | Not checked in this audit | Verify |
| Two-person scene preview | OBS Studio Mode only ([OBS](https://obsproject.com/kb/obs-studio-overview)) | Studio Mode exists, one tab only | Share it (a rare browser feature) |

## Likely bugs that need a real browser test

The audit found these by reading code. None was run. Each needs a check in a real browser before anyone fixes it.

| # | Likely bug | Why it matters | How to confirm | Where |
|---|---|---|---|---|
| 1 | **Private talk goes out on the live stream.** During a stream with no recording, the host can start a "private" talk. The stream renderer still plays the host's mic because the host is always on stage. | Viewers hear a private chat | Go live without recording; host starts a talk; listen to the stream | `stageHandlers.ts:73-76`, `useStageRoom.ts:68-81`, `routing.ts:56` |
| 2 | **Producer presses Record, host's own recording does not start.** Guests start recording, and the host's REC light turns on, but the host's recorder exits early. | Host track missing from the episode | Producer starts a take; check the host's uploaded tracks | `useGuestRecordingTrigger.ts:160-168`, `useHostSession.ts:269-304` |
| 3 | **A socket-only reconnect never rejoins the studio.** The code listens for `reconnect` on the socket. In socket.io v4 that event fires on the manager instead. | After a short network blip, the person silently stops getting stage, chat, recording and moderation updates | Drop only the socket connection; watch whether stage changes still arrive | `ResilientStudioContext.tsx:340-372`, `SocketContext.tsx:144-152` |
| 4 | **The Go-live panel forgets the stream after a refresh.** It shows the setup form instead of Stop. The same happens when a producer opens it. | Nobody can stop the stream cleanly | Go live, refresh, open the panel | `LiveStreamPanel.tsx:80-226` |
| 5 | Producer's Go-live panel lists the **producer's own** setups, not the host's | Stream goes to the wrong destinations | Open the panel as producer | `LiveStreamPanel.tsx:315`, `tape/setups/api.ts:44` |
| 6 | Producer's Program view lacks the host's extra cameras and screen layers | Producer watches an incomplete picture | Compare host and producer Program views | `HostView.tsx:131`, `LiveKitManager.ts:422-423` |
| 7 | Host's own screen share is not in the host's local recording (guests' shares are) | Missing screen track | Host shares screen while recording | `useHostSession.ts:286-289` |
| 8 | A returning guest on a new device gets a new identity and lands backstage, leaving an old seat behind | Host has to bring them on again | Guest rejoins from a second browser | `participantHandlers.ts:257-263`, `BackstageStrip.tsx:58-65` |
| 9 | Leave warning tells host and producer the session "will end for all participants". It does not: the host gets a grace period, and a producer leaving ends nothing. | Scary, wrong copy | Read the prompt | `useHostSession.ts:199-209` |
| 10 | Server "chat refused" message has no listener; the join-request ("knock") flow is dead code | Silent failures, clutter | Code check | `chatHandlers.ts:31`, `participantHandlers.ts:89-132` |
| 11 | Private talks live in server memory only, so a restart or a second server loses or splits them | Talks vanish | Restart the backend mid-talk | `stageState.ts:20-24, 71-91` |

One more testing note. One browser profile holds one login. You cannot test host, producer and guest in tabs of the same profile. Use separate profiles or private windows (`frontend/lib/auth/rememberToken.ts:8-14`).

## Prioritized change list

| Priority | Change | Why |
|---|---|---|
| P0 | Studio opens on **People** for host and producer; Program one click away | Your note; matches every browser studio |
| P0 | **Producer link requires a real signed-in account.** Signed-out visitors go to sign in. Throwaway guest accounts are refused. | Your note; Riverside's security split |
| P0 | Guests keep joining with only a name; keep a guest who is signed in from being forced through sign-in | Your note; guests praise "just click a link" ([G2 via AWS](https://aws.amazon.com/marketplace/reviews/reviews-list/prodview-oue7wnkgqg6vs?page=54)) |
| P0 | Confirm and fix bugs 1 to 4 (talk leak, host recorder, socket rejoin, Go-live panel) | They break live shows or lose recordings |
| P1 | Hide scenes and "Send to air" in recording-only sessions with no program recording | Removes the biggest newcomer confusion |
| P1 | One plain state line per role: "Backstage, not heard", "Recording", "LIVE on YouTube" | State confusion is a known complaint |
| P1 | "Not recorded" list shows producers to guests | Trust; Descript pattern |
| P1 | Decide who goes live, then make the screen and server agree. If producers can, the panel uses the host's setups (fixes bug 5). | Removes a hidden mismatch |
| P1 | Push live on/off instead of asking every 8 seconds | Faster, more reliable state |
| P1 | Upload progress and "safe to close" for every person | Top review complaint |
| P2 | Producer push-to-talk to the host, to one guest or to all | Few browser studios offer this |
| P2 | Producer Program view shows the host's scene sources (bug 6) | Accurate monitoring |
| P2 | Optional "See what viewers see" for guests | Ecamm pattern |
| P2 | Stop sending guests the scene list, private talks and producer details | Less data leaves the control room |
| P2 | Fix the leave warning, the chat-refused listener and the returning-guest seat (bugs 8 to 10) | Polish |
| P3 | Shared Studio Mode "next scene" between host and producer | Pro feature; rare in browsers |
| P3 | @mention cue-card banner | StreamYard pattern |
| P3 | Change a role mid-session (not while recording); remove the dead knock flow | Fewer wrong-link problems |
| P3 | Move talks out of server memory before running more than one backend | Scale safety |

## Decisions for you

**Producer camera, mic and talkback.** Today the producer's camera is sent but nobody watches it, which wastes upload. Their mic is always heard by the host. Recommendation: producer camera off by default. Mic sent only while holding push-to-talk, with a choice of host, one guest or everyone. The producer is never heard on air. This follows Descript ([Descript](https://help.descript.com/record/control-room)). It avoids Riverside's trap, where a producer who turns on their camera is seen by "anyone watching a live stream" ([Riverside](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer)). The question for you: should the host hear the producer all the time, as now, or only on push-to-talk?

**Do guests see the stream view?** Options: plain tiles only (today, like StreamYard), or an optional "What viewers see" toggle (like Ecamm). Recommendation: tiles by default, with the toggle added in P2.

**Who can go live?** Zoom lets only the host do it. Streamlabs lets co-hosts do it only while the host is present ([Streamlabs](https://streamlabs.com/content-hub/post/talk-studio-co-host)). Riverside lets signed-in producers do it. Recommendation: signed-in producers can go live and stop, using the host's saved destinations, only while the host is in the studio. Only the host ends the session.

**Can producers edit scenes or share their screen?** Recommendation: not yet. Picking scenes is enough. A producer's screen share puts content on air, which Riverside flags as a surprise ([Riverside](https://support.riverside.com/hc/en-us/articles/5252621451805-The-producer-role-Details)).

**Host talks while recording.** Today the host cannot start a private talk while recording, and every talk ends when recording starts. Should producers be able to talk to backstage guests during a take? Recommendation: yes, because backstage guests are not recorded.

**What happens when the host drops.** Today, after a grace period, the take stops and the session ends. Nobody is promoted (`backend/src/services/hostPresence.ts:8-45`). Should a signed-in producer keep the show running? Streamlabs ends the stream after about 5 minutes without the host ([Streamlabs](https://streamlabs.com/content-hub/post/talk-studio-co-host)).

**How many producers, and on which plan?** Descript allows 3 to 10. Riverside puts producers on its top plan. Recommendation: allow producers on every paid plan, with a small cap. Locking them behind the top plan is a weak point competitors leave open.

## Conclusion

Cue's hard part, the server rules, is already right. What is left is mostly what each person sees first and a handful of loose wires. That makes this a cheap, high-impact round of work. Your three notes, plus the four likely bugs, cover most of what newcomers and live-show users would trip on.

The bigger chance is the producer. Most browser studios treat the producer as a silent co-host with text chat. Push-to-talk, a visible "Not recorded" list and a shared next-scene preview would give Cue a control room that only desktop tools like vMix offer today. It would still keep the "just type your name" guest experience that reviewers praise most.
