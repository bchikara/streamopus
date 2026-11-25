# Roles and permissions in browser live/recording studios (Riverside, StreamYard, Restream, Streamlabs Talk Studio, Zoom, Ecamm, vMix Call, Descript Rooms/SquadCast, Zencastr)

Research date: 2026-11-24. Method note: the Zendesk help centers for Riverside (support.riverside.com), StreamYard (support.streamyard.com) and Streamlabs returned HTTP 403 to direct fetches. Facts from those sites come from search-engine extracts of the official pages (URLs cited), not full-page reads. Zoom's KB (support.zoom.com), Descript help, and the Streamlabs content hub were read in full. Where only third-party sources exist, that is flagged.

## 1. Which roles exist, how each is invited, and what each can do (per product)

### Takeaway
The products split into two models. **Recording-first studios** (Riverside, Descript Rooms, Zencastr) have a dedicated, unrecorded **Producer** role that is invisible and silent by default and holds near-host controls. **Live-first studios** (StreamYard, Restream, Streamlabs Talk) have a **team-member co-host/co-producer** (account and sign-in required) who runs the show, while **guests** join by link with no account and control only their own camera and mic. Zoom has the most granular, best-documented model: host, co-host, alternative host, participant, and in webinars panelist and attendee.

### Cited Findings

**Riverside**
- Roles: host, guest, producer, audience. Invite links are separate per role: guest, producer, audience — [Riverside University: how to send invites for audience, guest and producer modes](https://riverside.fm/university-videos/how-to-send-invites-for-audience-guest-and-producer-modes)
- Producers handle guests and audio "without being seen or heard". They can start and stop recording, and only appear on camera or mic if they turn those on. Their screen shares still reach the audience and the recording — [Join studio as a producer](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer); [The producer role: Details](https://support.riverside.com/hc/en-us/articles/5252621451805-The-producer-role-Details)
- If a producer turns their camera on, "you can be seen by all other participants, including audience members and anyone watching a live stream" — [Join studio as a producer](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer)
- There are two kinds of producer. **Internal producers** are members of the Riverside account who sign in, get host access to the studio, and pick "Producer" from the name dropdown when they join. **Invited producers** join from an invite link or email without logging in. Invited producers are locked out of controls such as starting a recording or setting up a live stream, and can request access from the account owner — [Join studio as a producer](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer); [The producer role: Details](https://support.riverside.com/hc/en-us/articles/5252621451805-The-producer-role-Details)
- Plan gating: joining as an internal producer needs Grow, Webinar or Business. Inviting producers needs Business only — [Join studio as a producer](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer). The Business page describes producer mode as "join any session to handle all the technical needs… without appearing in the recording" — [riverside.com/business](https://riverside.com/business)
- Producers can adjust most studio settings and help the host monitor. They can use studio chat and public chat — [The producer role: Details](https://support.riverside.com/hc/en-us/articles/5252621451805-The-producer-role-Details)
- Producers or hosts can help a participant change their mic, camera or speaker remotely, but this device prompt only works when the guest joined in a web browser — [Help a participant change their mic, camera, or speaker](https://support.riverside.com/hc/en-us/articles/5449895709085-Help-a-participant-change-their-mic-camera-or-speaker)
- Backstage: a host can move a participant backstage, which turns that participant's audio and video off for the other guests. The host and producer see a preview with a badge. Producers themselves cannot be moved backstage — [Move participants backstage](https://support.riverside.com/hc/en-us/articles/19287830081053-Move-participants-backstage)
- Live: clicking "Go live" starts the live stream and the recording, and "Stop" stops both. Producers can run live streams from the browser — [Live stream: Start and stop a live stream](https://support.riverside.com/hc/en-us/articles/6904680983453-Live-stream-Start-and-stop-a-live-stream)
- Audience: an audience public access link lets anyone with it join to watch — [Manage audience studio access](https://support.riverside.com/hc/en-us/articles/5288280956061-Manage-audience-studio-access). A third-party tutorial (Nov 2025, not official) says audience members are not recorded, see and hear the studio only once recording starts, and become a recorded participant if the host accepts their call-in — [cotovan.com](https://cotovan.com/post/riverside-roles-guest-producer-audience/)
- Chat: if public chat is disabled, "producers, guests, and hosts can still communicate with each other via the studio chat" — [Enable public chat](https://support.riverside.com/hc/en-us/articles/18650773146397-Enable-public-chat)
- Hosts can also host without being recorded — [Can I host a studio but not be recorded?](https://support.riverside.com/hc/en-us/articles/5458525218077-Can-I-host-a-studio-but-not-be-recorded)
- Guests can see and hear others before recording, share their screen and use chat, but cannot start or stop recording (third-party) — [cotovan.com](https://cotovan.com/post/riverside-roles-guest-producer-audience/)

**StreamYard**
- Team roles: the Business plan uses Admin, Creator and Cohost, and cohosts do not use a paid seat — [StreamYard Business Plan Roles and Permissions](https://support.streamyard.com/hc/en-us/articles/4406259283476-StreamYard-Business-Plan-Roles-and-Permissions). The Teams article and blog use Owner, Admin and Co-host — [StreamYard Teams](https://support.streamyard.com/hc/en-us/articles/4407682883348-StreamYard-Teams); [Teams blog](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production)
- Owner can create and delete live streams. Admin can invite members, assign roles and host streams, but has no billing access and cannot create or delete the team. Co-host "can help you produce your show… can only add graphics/banners/guests on screen" and cannot create or upload anything in the studio. Team invitees accept an email and must log in — [Teams blog](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production)
- A role table says cohosts can add and remove speakers and manage videos and screen shares. Cohosts have no video library access, which only Admins have — [Business Plan Roles and Permissions](https://support.streamyard.com/hc/en-us/articles/4406259283476-StreamYard-Business-Plan-Roles-and-Permissions) (search extract; table is about 2.5 years old)
- **No dedicated "producer" role** appears in StreamYard documentation. StreamYard's own blog suggests adding a live stream producer as an "admin" — [Teams blog](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production)
- Guests join with an invite link and see a branded welcome page — [How do I invite guests](https://support.streamyard.com/hc/en-us/articles/4405100913428). Guests "have no control over the stream. All they can access is their camera and microphone settings." They can type in private chat but cannot manage comments, banners, brand assets or speakers — [Teams blog](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production)
- Guests cannot show comments or banners on stream, cannot see participants who are backstage (only those on stream), and cannot control graphics or layouts — [Guest instructions](https://support.streamyard.com/hc/en-us/articles/360043291612-Guest-instructions)
- Greenroom (Teams/Business): a backstage area for up to 25 guests across Greenroom and studio, plus 1 host/producer. Only hosts and co-hosts can make private 1:1 calls with Greenroom guests, and a host can call a guest only while the host is backstage, not on screen. Greenroom guests can chat privately with other guests — [Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom) (about 800 days old)
- Private chat: a host can message one participant by clicking their name in the People tab, or message the whole studio or the Greenroom — [Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom)

**Restream Studio**
- Guests get an invite link from **Sources** in Studio. They land backstage and the host decides when they go on screen — [How to invite guests in Studio](https://support.restream.io/en/articles/8540529-how-to-invite-guests-in-studio)
- Guest caps: one support article says 5 guests on Free and 9 on paid plans. The Studio page says 6 on screen on Free and 10 on paid, probably counting the host — [How to invite guests](https://support.restream.io/en/articles/8540529-how-to-invite-guests-in-studio); [restream.io/studio](https://restream.io/studio)
- "Co-producers" can run the show with you on Professional plans and higher — [restream.io/studio](https://restream.io/studio)
- Guests can add their own channels to a Studio stream — [How to add guest channels](https://support.restream.io/en/articles/8540565-how-to-add-guest-channels-to-my-studio-stream)

**Streamlabs Talk Studio**
- Co-host invite flow: Team > Invite Member > email, and the invite expires in 24 hours. The co-host must already have an account that uses the same login method as the host's. Co-hosts cannot add more co-hosts. **The host must be present for co-hosts to go live**, and if the host is absent, Disconnection Protection ends the stream after about 5 minutes — [Talk Studio Co-Host](https://streamlabs.com/content-hub/post/talk-studio-co-host)
- Guests join by invite link and wait in a queue on the left. The host moves them on with "Show on stream", and a guest's mic is not heard until then. Guests cannot invite or remove other guests — [Talk Studio Co-Host](https://streamlabs.com/content-hub/post/talk-studio-co-host); [Talk Studio Getting Started](https://streamlabs.com/content-hub/post/talk-studio-getting-started)
- The getting-started guide gives co-hosts more power: inviting guests, controlling design elements, adjusting layouts, adding an intro or outro video, and making configuration changes — [Talk Studio Getting Started](https://support.streamlabs.com/hc/en-us/articles/19531124395803-Talk-Studio-Getting-Started)
- Guest caps conflict: Standard 5 and Pro 11 on the plans and co-host pages, but Pro up to 24 (15 on screen) in the getting-started guide — [Talk Studio Plans](https://streamlabs.com/talk-studio/plans); [Getting Started](https://streamlabs.com/content-hub/post/talk-studio-getting-started)
- Local recording captures the host, guests and co-hosts — [Talk Studio Local Recording](https://streamlabs.com/content-hub/post/talk-studio-local-recording)

**Zoom Meetings** (official KB, read in full)
- Roles are host, co-host, alternative host and participant. There is only one host — [Zoom KB0064033 Roles in a meeting](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)
- Record: host, co-host and alternative host can use cloud and local recording. Participants can record locally only if the host allows it. Livestream (Facebook, YouTube, Twitch, custom): **host only**, or an alternative host while acting as host. Co-hosts cannot livestream — [KB0064033](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)
- Mute others, mute all, ask to unmute, remove, spotlight: host, co-host and alternative host. Participants can only mute themselves. Screen share: all roles, though the host can disable it for participants. End meeting: host only. Assign roles (host, co-host, alternative host, captioner): host only — [KB0064033](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)
- Chat: host and co-hosts can change who participants can chat with. Participants can chat but not save the chat — [KB0064033](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)
- Co-hosts cannot start a meeting and cannot be assigned ahead of time. Alternative hosts can start the meeting. An alternative host who is demoted to co-host when the host joins loses the ability to livestream — [KB0064033](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)

**Zoom Webinars**
- Roles are host (one), co-host, alternative host, panelist (up to 50 including the host) and attendee (view-only, can use Q&A and chat, and can be unmuted by the host). Muting attendees, promoting them to panelist and changing attendee view are limited to host and co-host. The host can disable panelists' video, screen share and recording. These sources are university summaries of Zoom docs — [UW-Madison KB](https://kb.wisc.edu/remote-instruction/page.php?id=108111); [Indiana KB](https://www.kb.indiana.edu/d/aodf); [SHSU Zoom Webinar roles](https://shsu.edu/dept/it@sam/tech-tutorials/zoom-webinars/roles)
- Practice session: panelists who join early enter it automatically and attendees cannot join. The host clicks "Start Webinar" from the banner, and the practice session cannot be re-entered after going live — [ETH Zoom Webinar documentation](https://ethz.ch/content/dam/ethz/associates/services/Service/IT-Services/files/catalogue/multimedia/video-conference/Zoom_Webinar_Documentation.pdf); [Zoom community](https://community.zoom.com/webinars-19/can-you-re-enter-practice-session-after-a-webinar-has-started-1950)
- Webinar **Backstage** (Webinars Plus and Zoom Events licenses) is a space before, during and after the session for hosts, co-hosts and panelists, aimed at "moderators, production assistants… behind-the-scenes personnel". Backstage chat stays backstage, people backstage can answer live Q&A, and screen share there is visible only backstage. Hosts and co-hosts can move panelists in and out. **Starting a recording, chatting with attendees and spotlighting a panelist cannot be done from backstage** — [Zoom KB0059405 Enabling or disabling webinar backstage](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0059405)
- Alternative hosts must be licensed users on the same account for standard webinars. For Webinars Plus and Zoom Events, anyone can be an alternative host — [UW-Madison KB](https://kb.wisc.edu/remote-instruction/page.php?id=108111)

**Ecamm Live (Interview mode)**
- Guests join through a browser link with no download or login. Guests and co-hosts can share their screen, see comments, and optionally **see the show's program feed** — [ProVideo Coalition](https://www.provideocoalition.com/ecamm-live-says-adios-to-skype-via-its-new-interview-mode-beta/)
- Interview mode is a Pro feature. Guest count is 4 in an older episode, and up to 10 in a 2026 third-party review that is not confirmed officially — [iag.me](https://iag.me/podcasts/how-to-use-interview-mode-in-ecamm-live/); [creatorstackclub.com](https://www.creatorstackclub.com/software/ecamm-live)
- Skype integration was retired. Ecamm suggests NDI for Teams, and Ecamm for Zoom pulls Zoom participants into scenes — [Ecamm support: Skype](https://support.ecamm.com/en/articles/10843166-what-to-do-if-you-ve-been-using-skype-with-ecamm)
- Ecamm is a single-operator Mac app. The host does all production, and no remote producer role was found.

**vMix Call**
- Guest limits by edition: HD 1 guest, 4K 4, Pro 8. Guests join at vmixcall.com with a generated password or a direct link in Chrome, Firefox or iOS Safari — [vMix Call help](https://www.vmix.com/help24/VideoCall.html) (official page, but old)
- The operator chooses each guest's **return video** (Output 1, Outputs 2–4 on 4K and Pro, or None) and **return audio** (Master, Headphones, or Buses A–G), all with Auto Mix-Minus. Buses are the mechanism for talkback to a specific guest — [vMix Call help](https://www.vmix.com/help24/VideoCall.html); [vMix forums](https://forums.vmix.com/posts/t20447-Cannot-turn-off-Return-feed-to-guest)
- A common setup returns a multiview of all guests plus graphics — [vMix forums](https://forums.vmix.com/posts/t28486-Tally-on-vMix-Call-return-feed)

**Descript Rooms** (official, read in full) **and SquadCast**
- Roles are Host, Co-host, Producer, Guest and Viewer. The Editor who launches the Room is Host, and can choose to enter as Producer instead. Others join as Guest unless the Room was scheduled as "Anyone with the link", in which case they join as Host. Invite links can be preset to Guest, Co-host, Producer or Viewer on paid plans — [Roles in Descript Rooms](https://help.descript.com/record/roles); [Create a Rooms session](https://help.descript.com/hc/en-us/articles/30293678303885-Create-a-Rooms-session-and-invite-participants)
- Start and stop recording: Host, Co-host and Producer. Recorded and seen: Host, Co-host and Guest. Producers are heard only through push-to-talk. Viewers are not seen, heard or recorded. Changing roles: Host, Co-host and Producer, **and not while recording** — [Roles in Descript Rooms](https://help.descript.com/record/roles)
- Hosts can let Drive members or project viewers host and record scheduled Rooms without the owner present — [Roles in Descript Rooms](https://help.descript.com/record/roles)
- SquadCast (now under Descript): guests need no account, only the invite link, and pass through a Green Room — [Joining a SquadCast session](https://help.descript.com/hc/en-us/articles/23106391761421-Joining-a-SquadCat-session-as-a-Host-or-Guest)

**Zencastr**
- Up to 6 participants including the host. Guests need no account, join by link and check devices in a green room. The host can remove guests and mute their audio or camera from the room list — [Zencastr: start recording as a host](https://support.zencastr.com/en/articles/17720774-how-to-start-recording-with-zencastr-as-a-host)
- A "Producer Mode" or producer role exists, but the plan tier conflicts across third-party sources: Pro in one, Scale or Business in another — [vidpros.com](https://vidpros.com/riverside-vs-zencastr/); [rewardio.com](https://rewardio.com/zencastr-review/)

### Role x capability table

Key: Y = yes, N = no, ? = undocumented, (c) = configurable by host.

| Product / role | Invite and sign-in | On cam/mic, recorded | Stage on/off, backstage | Layouts, overlays, banners | Rec start/stop | Go live/stop | Mute/remove others | Change others' devices | Invite others | Chat | Sees |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Riverside host** | Account | Y / Y (can opt out) | Y (move to backstage) | Y | Y | Y | Y | Y (browser guests) | Y | Studio and public | All |
| **Riverside producer (internal)** | Account member, signs in | Off by default, not recorded. Screen share is recorded | ? (cannot be backstaged) | Most settings | Y | Y | Y (volume, waiting room) | Y | ? | Studio and public | Host view |
| **Riverside producer (invited)** | Link or email, no login, Business plan | Same as above | ? | Limited | **N** | **N** | ? | ? | N | Studio | ? |
| **Riverside guest** | Link, no account. Phone needs app | Y / Y | N | N | N | N | N | N | N | Studio | Participants |
| **Riverside audience** | Public link | N / N (call-in can be promoted) | N | N | N | N | N | N | N | Public chat | Live session |
| **StreamYard owner/admin** | Team, login | Y | Y | Y | Y | Y | Y | ? | Y | Private, studio, Greenroom | All, including backstage |
| **StreamYard co-host** | Team email, login | Y | Y (add/remove speakers) | Graphics and banners, no uploads | ? | ? | ? | ? | Y (guests) | Y | ? |
| **StreamYard guest** | Invite link, no account | Y | N | N | N | N | N | Own only | N | Private chat | Only on-stream people, not backstage |
| **Restream co-producer** | Professional plan+ | ? | ? | ? | ? | ? | ? | ? | ? | ? | ? |
| **Restream guest** | Link from Sources | Y | Lands backstage, host promotes | ? | ? | N | ? | ? | ? | ? | ? |
| **Talk Studio co-host** | Email invite, account with the same login method | Y | ? | Design and layouts (per guide) | ? | Only with host present | ? | ? | Guests, not co-hosts | ? | ? |
| **Talk Studio guest** | Link, then queue | Mic silent until on stream | N | N | N | N | N | N | N | Y | ? |
| **Zoom meeting host** | Licensed | Y | Waiting room, spotlight | — | Cloud and local | Y (only role) | Y | Ask to unmute only | Y | Y, sets permissions | All |
| **Zoom co-host** | Promoted in-meeting | Y | Spotlight | — | Cloud and local | **N** | Y | Ask | — | Y, sets permissions | All |
| **Zoom participant** | Link | Y | N | — | Local if allowed | N | Self | N | — | Y (c) | All |
| **Zoom webinar panelist** | Panelist link | Y (c) | Backstage if licensed | — | (c) | N | N | N | N | Y | All |
| **Zoom webinar attendee** | Registration or link | N (host can unmute) | N | — | N | N | N | N | N | Q&A and chat (c) | Webinar view |
| **Descript producer** | Producer link, no Drive seat | Not seen or recorded, push-to-talk | Admin controls | ? | Y | — | Admin controls | Y (view/adjust AV) | Change roles | Chat and DMs | Same view as host |
| **Descript viewer** | Viewer link | N | N | N | N | — | N | N | N | Text chat | Recording Room |
| **Descript guest** | Link, no account | Y / Y | N | N | N | — | N | N | N | Public and DM | Participants |
| **Ecamm interview guest** | Link, no login | Y | N | N | N | N | N | N | N | Sees comments | Program feed (optional) |
| **vMix Call guest** | Link or password | Y | N | N | N | N | N | N | N | ? | The operator's chosen return output, or none |

### Inferences
- A two-tier producer, where an internal producer gets full power and an invited, link-only producer gets restricted power, is the Riverside pattern. It balances security against the ease of inviting a freelancer.
- "Guest sees only on-stage people, not backstage" (StreamYard) and "producer is not in the recording" (Riverside, Descript) are the most consistently documented defaults.

### Gaps
- StreamYard's full current role matrix (record and go-live rights per role) could not be read; the page returned 403.
- Restream co-producer powers are undocumented beyond the plan gate.
- Streamlabs' guest CAN and CANNOT table did not render.

## 2. Producers: on camera, talkback, private chat, separate view, record or live, sign-in

### Takeaway
Descript Rooms is the clearest producer design. Producers sit in an unrecorded **Control Room**, talk through **push-to-talk** to everyone or to individuals, and have **DMs**, host-equivalent controls and the same view as the host, with no Drive seat needed. Riverside producers are off camera and mic by default and not recorded. Internal producers can record and go live; invited, no-login producers cannot. No documented private talkback was found in Riverside, StreamYard, Restream or Talk Studio. Zoom approximates a producer with webinar Backstage, and vMix with per-guest audio buses.

### Cited Findings
- Descript: Producers and Viewers are in the Control Room, are never recorded, and are listed under "Not Recorded" in the People tab so everyone can see who is present. Producers push-to-talk to all participants or to individuals. No one on stage sees or hears a producer unless the producer uses push-to-talk or chat. Viewers cannot use talkback. The Control Room has no separate interface: producers see the same layout and tools as hosts and have the same admin controls. Producers can leave comments during recording. Chat and DMs are on paid plans. Caps are 3 producers or viewers on Hobbyist and Creator and 10 on Business and Enterprise, with none on Free — [Descript Control Room](https://help.descript.com/record/control-room)
- Descript: if the Control Room is full, someone using a producer link joins as a guest and **gets recorded** — [Create a Rooms session](https://help.descript.com/hc/en-us/articles/30293678303885-Create-a-Rooms-session-and-invite-participants) (via search extract). Producers don't need Drive membership — [Control Room](https://help.descript.com/record/control-room)
- Riverside: producers are not seen or heard unless they enable their camera or mic, and their screen share goes to the audience and the recording. Internal producers sign in; invited producers don't, and cannot start recording or set up a live stream — [Join studio as a producer](https://support.riverside.com/hc/en-us/articles/12999448781469-Join-studio-as-a-producer)
- Riverside chat for producers is studio chat plus public chat. No dedicated producer-only talkback was found in search — [The producer role: Details](https://support.riverside.com/hc/en-us/articles/5252621451805-The-producer-role-Details)
- StreamYard: there is no producer role; the suggested workaround is to make the producer an admin. Private 1:1 Greenroom calls with guests are the closest thing to talkback, available to hosts and co-hosts while backstage — [Teams blog](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production); [Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom)
- Zoom webinar Backstage serves off-screen staff. Its chat stays backstage, but recording, attendee chat and spotlight are not possible from there — [KB0059405](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0059405)
- vMix: per-guest return audio from Buses A–G with auto mix-minus is how operators route private talkback to a guest — [vMix Call help](https://www.vmix.com/help24/VideoCall.html)

### Inferences
- Descript's "producer heard only via push-to-talk, everyone can see that a producer is present" is the most transparent and privacy-respecting pattern.
- Riverside's "producer can turn the camera on, and then everyone, including the live audience, sees them" is a footgun worth guarding against.

### Gaps
- Whether Riverside producers have talkback to individual guests, or a separate producer-only view, was not found.
- Whether a Riverside internal producer must be on a paid seat was not confirmed.

## 3. Co-host vs producer, multiple hosts or producers, and what happens when the host leaves

### Takeaway
A co-host is on stage, recorded, and gets most host controls. A producer is off stage, unrecorded and has similar controls. Zoom allows only one host but many co-hosts; only the host (or acting alternative host) can livestream or end the meeting. Descript caps producers at 3 or 10 by plan. Host departure is only explicitly documented for Streamlabs Talk Studio: co-hosts cannot stream without the host, and the stream ends after about 5 minutes.

### Cited Findings
- Descript: co-hosts are seen and recorded, can start and stop recording and can assign roles. Producers have the same admin controls but are not seen or recorded — [Roles](https://help.descript.com/record/roles); [Control Room](https://help.descript.com/record/control-room)
- Zoom: one host, unlimited co-hosts promoted in-meeting. Co-hosts can do almost everything except end the meeting, assign roles, livestream or start the meeting — [KB0064033](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033)
- Zoom webinars: up to 50 panelists including the host — [UW-Madison KB](https://kb.wisc.edu/remote-instruction/page.php?id=108111)
- Talk Studio: the host must be present for co-hosts to go live, and Disconnection Protection ends the stream after about 5 minutes without the host. Co-hosts cannot add co-hosts — [Talk Studio Co-Host](https://streamlabs.com/content-hub/post/talk-studio-co-host)
- StreamYard Greenroom capacity is listed as "25 guests + 1 Host/Producer in the studio" — [Using the Greenroom](https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom)
- Descript scheduled Rooms can let Drive members or project viewers host and record without the owner present — [Roles](https://help.descript.com/record/roles)

### Inferences
- The industry norm is a single owner with a delegated co-host or producer, plus explicit rules about who may end the session.

### Gaps
- Zoom's KB page does not say what happens when the host leaves. From general knowledge rather than a source read here, Zoom passes host to a co-host, but that was not verified in this research.
- Host-leaves behaviour for Riverside, StreamYard and Restream was not found.

## 4. What guests can and cannot do, and what they see (including mobile)

### Takeaway
Guests universally join by link with no account and control only their own devices, plus screen share and chat in most products. What guests see varies widely. StreamYard guests see only on-stream people (not backstage) and cannot show banners. Ecamm guests can optionally see the composed program feed. vMix guests see whatever output the operator returns. Riverside and Descript guests see participant tiles. On mobile, Riverside requires its app to record, and StreamYard works in browser on Android Chrome and iOS Safari, with an iOS Guest App required when local recording is on.

### Cited Findings
- StreamYard guests: camera and mic settings only, plus private chat. No control over comments, banners, brand or speakers. They cannot see backstage participants — [Guest instructions](https://support.streamyard.com/hc/en-us/articles/360043291612-Guest-instructions); [Teams blog](https://streamyard.com/blog/streamyard-teams-easier-live-stream-production)
- Ecamm guests can see comments and optionally the program feed of the show — [ProVideo Coalition](https://www.provideocoalition.com/ecamm-live-says-adios-to-skype-via-its-new-interview-mode-beta/)
- vMix guests receive the operator-chosen return video, or None (a 2019 forum report says None still returned the main output) — [vMix forums](https://forums.vmix.com/posts/t20447-Cannot-turn-off-Return-feed-to-guest)
- Talk Studio guests wait in a queue with their mic silent until "Show on stream" — [Talk Studio Getting Started](https://streamlabs.com/content-hub/post/talk-studio-getting-started)
- Restream guests land backstage until the host puts them on screen — [How to invite guests in Studio](https://support.restream.io/en/articles/8540529-how-to-invite-guests-in-studio)
- Riverside backstaged guests have audio and video off to others — [Move participants backstage](https://support.riverside.com/hc/en-us/articles/19287830081053-Move-participants-backstage)
- Riverside mobile: to record on a mobile device, guests download the iOS or Android app, which the invite link opens — [Join a studio as a guest](https://support.riverside.com/hc/en-us/articles/5252042203037-Join-a-studio-as-a-guest)
- StreamYard mobile: hosts and guests can join on a phone or tablet. Android needs Chrome. iOS needs Safari or the StreamYard Guest app (video needs iOS 12.2+). If local recordings are enabled, iOS users must use the Guest App — [Does StreamYard work on phones?](https://support.streamyard.com/hc/en-us/articles/360043733791-Does-StreamYard-work-on-phones); [Inviting a guest on a phone](https://support.streamyard.com/hc/en-us/articles/360051855952-How-Do-I-Invite-A-Guest-Who-is-Using-their-Phone-iPhone-or-Android); [StreamYard Guest app](https://apps.apple.com/us/app/streamyard-guest/id1610111143)
- Zoom attendees are view-only, with Q&A and chat, and can be unmuted by the host. Attendees cannot join the practice session — [UW-Madison KB](https://kb.wisc.edu/remote-instruction/page.php?id=108111); [ETH doc](https://ethz.ch/content/dam/ethz/associates/services/Service/IT-Services/files/catalogue/multimedia/video-conference/Zoom_Webinar_Documentation.pdf)

### Inferences
- An optional "see program" toggle for guests (the Ecamm pattern) plus a backstage that is invisible to guests (the StreamYard pattern) is a sensible default combination.

### Gaps
- Whether guests in Riverside, StreamYard or Restream see banners and overlays rendered on their own screen, and whether they get "LIVE" or "REC" indicators, was not found in official docs.
- No official source was found for the Riverside mobile guest UI features (screen share, chat on the phone).
