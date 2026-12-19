# Scenes, Layouts and End-to-End Flows in Live/Recording Studios

Scope: StreamYard, Riverside, Restream Studio, Ecamm Live, Streamlabs (Talk Studio + Desktop/Collab Cam), OBS + VDO.Ninja, vMix (+ vMix Call), Zoom Webinars, Descript Rooms. Researched 2026-11-24. Several official help centers (support.streamyard.com, support.riverside.com) returned HTTP 403 to automated fetches, so some StreamYard and Riverside facts come from search-result excerpts of those official pages instead of full reads. Those are marked "(excerpt)".

## 1. Scenes vs layouts: how each product structures them, who switches, who sees the change

### Takeaway
Every browser studio now has two levels. A **layout** is how the people on stage are arranged (single, split, grid, PiP, screen-share). A **scene** is a saved, named snapshot of everything on stage: who is on, the layout, media, overlays and banners. The host, co-host or producer switches it with one click. The change goes straight to the stream/recording and to guests in the studio. There is no preview step, except in the desktop switchers (OBS Studio Mode, vMix).

### Cited Findings
**StreamYard**
- Scenes launched as a dedicated "Scenes" tab. A scene is a pre-planned stage setup: you assign cameras, guests and media, set their positions and layout, and add overlays, banners or video clips. During the live show you bring a prepared scene on screen "with a single tap" instead of adding elements one by one. The launch post gives no exact date ("a year ago" as of fetch) and does not mention a preview — [StreamYard product update](https://new.streamyard.com/flawlessly-plan-and-execute-every-part-of-your-livestream-with-scenes-3aIzDy)
- StreamYard's own blog (updated 2026-01-10) defines a scene as "a pre-configured arrangement that captures everything you add to the stage". A layout controls how on-stage participants are arranged ("side-by-side, picture-in-picture, spotlight, etc."). You can switch layouts inside one scene, or make several scenes with different layouts. "Up to eight custom layouts can be created" — [StreamYard blog](https://streamyard.com/blog/how-to-manage-multiple-scenes-in-streaming-software)
- Scenes are tied to a **brand**, so "the same set of scenes is available in any studio for that brand". Once you exit the studio, "on-stage participants' live audio/video and media presentations do not carry over", so scenes work as per-episode setups. Paid plans have reusable studios with persistent links, so a producer can join and run the same studio each time — [StreamYard blog](https://streamyard.com/blog/how-to-manage-multiple-scenes-in-streaming-software)
- Preset layouts include "Single" (highlights one participant), and custom layouts can be built and saved — [StreamYard blog: custom layouts](https://streamyard.com/blog/4-ways-to-use-custom-layouts) (excerpt)
- Help article "How to use Scenes" exists but returned 403 — [StreamYard Help](https://support.streamyard.com/hc/en-us/articles/35584990192404-How-to-use-Scenes)

**Riverside**
- The Scenes panel sits bottom-left of the studio. It has a default "Dynamic scene" plus Scene 1 and Scene 2. You build named scenes ahead of time and "switch between them live with a single click during your recording, live stream, or webinar". Scenes can be renamed, duplicated, reordered and locked, and switched with keyboard shortcuts — [Riverside Help: Set scenes in the studio](https://support.riverside.com/hc/en-us/articles/37999571584925) (excerpt); [Riverside University video](https://riverside.com/university-videos/build-and-switch-studio-scenes-with-one-click)
- **The Scenes panel is visible only to hosts and producers, not guests or the audience.** Scenes stay after a refresh or rejoin within the same studio — [Riverside Help](https://support.riverside.com/hc/en-us/articles/37999571584925) (excerpt)
- The Layouts control (bottom centre) offers picture-in-picture, 2/3–1/3 splits and screen-share layouts. Hosts and producers can change the layout during a session, and "the changes made are visible to both guests in the Riverside studio and viewers on live stream destination platforms" — [Riverside Help: Change your layout in the studio (hosts and producers)](https://support.riverside.com/hc/en-us/articles/22596801513373) (excerpt)
- Layouts chosen in the studio "are preserved as scene changes in the Riverside Editor", which speeds up post-production — [Riverside Help: layouts](https://support.riverside.com/hc/en-us/articles/22596801513373) (excerpt); [Riverside University: studio layouts](https://riverside.com/university-videos/studio-layouts). **Conflict:** a transcript of a Riverside saved-scenes video says studio scenes currently "apply just to your studio and do not carry over into your editor" — [GoTranscript of Riverside video](https://gotranscript.com/public/saved-scenes-streamline-riverside-studio-production). So layout changes carry into the editor, but saved scenes may not.

**Restream Studio**
- There are three scene types: Camera, Media (videos, screen share, presentations) and Countdown (timers for intros and transitions). Each scene can hold graphics, captions, QR codes and notes. A Studio holds up to 40 scenes, scenes auto-save across sessions, and you can drag to reorder them — [Restream Help: Getting started with scenes](https://support.restream.io/en/articles/8107860-getting-started-with-scenes)
- Switching is manual while live. Video and countdown scenes can **auto-advance** ("Switch to next scene" when playback ends). During playback, all participants and other sources are muted and hidden — [Restream Help](https://support.restream.io/en/articles/8107860-getting-started-with-scenes)
- Guests appear in the **Sources** menu when they join. The host toggles them on or off screen and can assign each guest to "All Scenes" or only to specific scenes. Guests then fill the placeholders prepared for them — [Restream Help: manage guests](https://support.restream.io/en/articles/9297598-how-to-manage-your-guests-in-studio) (excerpt)
- Preset layouts include "Spotlight" (full-screen media), and you can drag and drop each feed. Up to 10 participants fit on screen — [Restream Help: customize layouts](https://support.restream.io/en/articles/10085860-customize-your-layouts-in-studio) (excerpt)

**Ecamm Live (macOS desktop)**
- Scenes are the core building block. Ecamm recommends setting up scenes ahead of time with **guest placeholders** for Interview Mode guests — [Ecamm Help: Interview Mode](https://support.ecamm.com/en/articles/4487302-ecamm-interview-mode) (excerpt); [Ecamm: Using scenes](https://support.ecamm.com/en/articles/3323951-using-scenes)
- Guests are brought on air with blue "+" buttons. "Assign → Return to Greenroom" takes a guest off air and removes their audio from the broadcast — [Ecamm Interview Mode FAQ](https://support.ecamm.com/en/articles/4494648-interview-mode-faq)

**Streamlabs Talk Studio**
- Layout options sit at the bottom of the editor, and each added source adds new layout choices. "Hide on stream" removes a source. A co-host "will be able to invite guests, control design elements, adjust layouts, add an intro/outro video" — [Streamlabs: Talk Studio getting started](https://streamlabs.com/content-hub/post/talk-studio-getting-started) (excerpt); [Streamlabs: new layouts](https://streamlabs.com/content-hub/post/talk-studio-new-layouts-on-talk-studio-customize-your-stream)
- Guest limits: Standard up to 5, Pro up to 11 (including co-hosts) — [Streamlabs Talk Studio](https://streamlabs.com/talkstudio) (excerpt)

**OBS + VDO.Ninja**
- OBS scenes are local. VDO.Ninja provides guest feeds as browser sources: `?scene&room=X` renders a room mix (`&scene=0` auto-adds all room videos, `&scene=1` starts empty), and `&solo` pulls one guest. For fixed layouts, combine one `&scene=0` source with separate `&solo` sources — [VDO.Ninja: &scene](https://docs.vdo.ninja/advanced-settings/mixer-scene-parameters/scene); [&solo](https://docs.vdo.ninja/advanced-settings/upcoming-parameters/and-solo); [active speaker layouts](https://docs.vdo.ninja/guides/active-speaker-layouts-in-obs)
- In OBS Studio Mode the left canvas is **Preview** (edit the non-live scene) and the right is **Program** (live). A Transition or Quick Transition button or hotkey moves Preview to Program — [Wikipedia: OBS Studio](https://en.wikipedia.org/wiki/OBS_Studio); [OBS KB Overview](https://obsproject.com/kb/obs-studio-overview); [OBS forum](https://obsproject.com/forum/threads/studio-mode-hotkey-transitions.74420/post-316947)

### Inferences
- Across the browser studios (StreamYard, Riverside, Restream, Talk Studio), a scene switch is **live-on-click**. Nothing in the docs mentions a preview of the next scene; Restream's "preview area" is only for choosing layouts. A program/preview model exists only in OBS and vMix.
- Riverside is the clearest documented case of control surfaces hidden from guests: only hosts and producers see the Scenes panel, but everyone sees the result.
- Ecamm and Restream let you pre-assign guests to scenes. Ecamm uses placeholders, Restream uses per-guest "All scenes / specific scenes". Scenes become templates that guests "fall into" when they join.

### Gaps
- No full-text official confirmation of what StreamYard records when scenes change (it is composed, so presumably the scene appears in the cloud recording). Help page blocked (403).
- Streamlabs Desktop Collab Cam scene mechanics: no documentation found beyond "guests join via invite link".

## 2. Recording-only podcasts/interviews: do scenes matter? What is recorded? What does the host see?

### Takeaway
In recording-first tools (Riverside, Descript Rooms), the real deliverable is **separate local tracks per person**, recorded on each device and uploaded progressively. A layout chosen in the studio is mostly a hint for the edit (Riverside carries layouts into the editor as scene changes). The host sees ordinary participant tiles plus upload/recording status.

### Cited Findings
- Riverside records on each device first, then uploads to the cloud ("Unlike other platforms that save your recordings directly to the cloud, Riverside saves it on your device first") — [Riverside recording page](https://riverside.com/recording)
- You can download "separate video tracks and audio tracks from each participant", and tracks are auto-synced — [Riverside blog: multitrack](https://riverside.com/blog/multitrack-podcast-recording); [Riverside in-person](https://riverside.com/use-cases/in-person)
- Riverside's Mac app supports in-person multicam (a mic and camera per person, separate tracks) plus remote guests by link — [Riverside Help: in-person and hybrid](https://support.riverside.com/hc/en-us/articles/30009945147165) (excerpt)
- Studio layout choices "are preserved as scene changes in the Riverside Editor" — [Riverside Help](https://support.riverside.com/hc/en-us/articles/22596801513373) (excerpt)
- Producers can manage the technical side of recordings and live streams **without being recorded**. A producer has no start/stop recording button, which is reserved for the host — [Riverside: producers](https://riverside.com/solutions/producers); [Riverside University: producer mode](https://riverside.fm/university-videos/producer-mode) (excerpt)
- Descript Rooms records a separate audio and video track per participant (WebM VP8/Opus), with optional lossless WAV per participant. Recording happens on each machine and is "progressively uploading to Descript during the session". After the session everything lands in a Recordings folder, with each feed on its own track — [Descript Help: recording specs](https://help.descript.com/record/quality); [Descript Rooms FAQ](https://help.descript.com/record/rooms-faq); [Descript Rooms](https://www.descript.com/rooms)
- Descript's Season 7 release pairs Rooms with "automatic multicam" (layout chosen in the edit, not live) — [Descript blog](https://descript.com/blog/article/descript-season-7-rooms-zoom-automatic-multicam) (title only; details not retrieved)
- StreamYard also offers per-participant local recordings. Separate cloud audio tracks are limited to higher tiers (StreamYard's own article) — [StreamYard blog](https://streamyard.com/blog/collaborative-podcast-recording-software-streamyard) (excerpt)
- vMix and Ecamm are desktop switchers that record the composed program. vMix additionally records ISO per input on higher editions (general knowledge, not verified this session; see Gaps).

### Inferences
- For recording-only sessions, scenes matter mainly as **edit metadata** or as a nicety for the host. The key UX elements are each person's track health and local-upload progress, plus a "do not close the tab until upload finishes" state.
- Product split: tools whose output is the composed program (StreamYard, Restream, Ecamm, OBS, vMix) make the scene choice permanent in the recording. Tools whose output is per-person tracks (Riverside, Descript) push layout into post-production.

### Gaps
- Descript Rooms live view: no docs found on whether the host can change on-screen layout during recording. Rooms appears to be tile-only.
- vMix MultiCorder/ISO and Ecamm ISO recording were not verified from sources this session.

## 3. Live show / webinar flow: pre-show, going live, guests on/off stage, overlays, ending

### Takeaway
The common flow is: guests join via a link, then a **green room/backstage** (seen and heard by the host only), then the host does a tech check and private chat, then a countdown or intro scene, then "Go live". The producer moves guests on and off stage by toggle or "Add to stage", fires banners, lower thirds and comments, switches scenes, then runs an outro scene and "End stream". Zoom Webinars uses practice session/backstage instead of a green room.

### Cited Findings
**Pre-show / green room**
- StreamYard: guests first enter a backstage area. "They can see and hear everything happening on-stage, but will not be visible or audible on stream or to any other studio participants." "Add to stage" makes them visible and audible to viewers — [StreamYard Help: How many people](https://support.streamyard.com/hc/en-us/articles/360043298652) (excerpt); [StreamYard Greenroom](https://support.streamyard.com/hc/articles/6342816437268) (excerpt)
- StreamYard **Greenroom** (optional, a separate tier): guests wait there. Hosts and co-hosts can start private 1:1 video calls with Greenroom guests, but only while the host is backstage, not on screen. A button moves guests to the studio backstage, which still does not put them on the stream. In Greenroom, "Can guests see the stage/what's happening on stream? No, not at this time." Up to 25 guests across Greenroom and studio — [StreamYard Help: Using the Greenroom](https://support.streamyard.com/hc/articles/6342816437268) (excerpt)
- Ecamm: guests start in the greenroom, "not visible in the broadcast, and cannot be heard by viewers". Up to 10 guests on Apple Silicon, 4 on Intel. Guests join by browser link with no install. Requires Pro — [Ecamm FAQ](https://support.ecamm.com/en/articles/4494648-interview-mode-faq)
- Ecamm's launch post: the green room lets guests see the show, live comments and viewer count — [Ecamm blog (2020)](https://ecamm.com/blog/?p=1255) (excerpt; older)
- Streamlabs Talk Studio: guests join in one click with no account. You "preview their cameras and add them to your stream whenever you're ready", which is the nearest thing to a backstage — [Streamlabs Talk Studio](https://streamlabs.com/talkstudio) (excerpt)
- Restream: joined guests sit backstage in Sources and are toggled on screen. Guests can set up their own camera/mic, virtual background, screen share and file presentation, then "Once you click Present on your file, the host can show it on the stream" (the host decides what airs) — [Restream Help: guest](https://support.restream.io/en/articles/9184240-what-you-can-do-as-a-guest-in-restream-studio)
- Restream **Countdown** scenes handle intros and transitions, and video/countdown scenes can auto-advance to the next scene — [Restream Help](https://support.restream.io/en/articles/8107860-getting-started-with-scenes)
- Zoom Webinars: without a practice session or Backstage, "as soon as the host or an alternative host joins, the webinar is live to your audience". A practice session must be enabled in web settings. A webinar can't be stopped and restarted once attendees are in — [Zoom Community](https://community.zoom.com/t5/Zoom-Events-and-Webinars/Can-you-re-enter-practice-session-after-a-webinar-has-started/m-p/180174) (community, not official)
- Zoom **Webinar Backstage**: a pre/post-show area where panelists wait, watch and hear the live session, and rejoin the stage. Hosts and co-hosts move panelists in and out from either area. From backstage you cannot start the recording, chat with attendees or spotlight. Historically it required a Zoom Events license — [Zoom Community](https://community.zoom.com/t5/Zoom-Events-and-Webinars/Backstage-Area-for-Zoom-Webinar/m-p/122431); official article "Using Webinar Backstage" (support.zoom.us 4710061514381) not retrieved
- A university guide example: the practice session opens 30 minutes early, with only host, co-hosts and presenters, and presenters muted until their turn — [Culverhouse panelist guide](https://technology.culverhouse.ua.edu/wp-content/uploads/sites/16/2020/10/Instructions-for-Zoom-Webinar-Presenters.pdf)

**During the show**
- Riverside producer mode covers device settings, live chat, **lower thirds** and **live call-ins** — [Riverside University: producer mode](https://riverside.com/university-videos/how-to-use-producer-mode-on-riverside) (excerpt; page now redirects)
- Restream shows audience messages from connected channels on the right of the studio — [Restream Help](https://support.restream.io/en/articles/9184240-what-you-can-do-as-a-guest-in-restream-studio)
- StreamYard scenes bundle banners, overlays and clips so one tap swaps the whole set — [StreamYard update](https://new.streamyard.com/flawlessly-plan-and-execute-every-part-of-your-livestream-with-scenes-3aIzDy)
- Ecamm: "Return to Greenroom" takes a guest off stage and kills their broadcast audio — [Ecamm FAQ](https://support.ecamm.com/en/articles/4494648-interview-mode-faq)

### Inferences
- The canonical step order: (1) build scenes and brand before the show; (2) guests arrive into green room/backstage; (3) private tech check via private chat or 1:1 call; (4) countdown or intro scene; (5) Go Live; (6) add guests to stage and switch scenes; (7) banners, lower thirds and comments on screen; (8) move guests back to backstage; (9) outro scene; (10) End broadcast. Recording usually starts with Go Live in composed tools.
- Zoom's model is coarser: whole-room states (practice vs live) plus a backstage, with no scene concept.

### Gaps
- Exact current StreamYard "End broadcast" and post-show (guests kept backstage?) behaviour was not retrieved.
- Official Zoom Backstage doc not retrieved. 2025–2026 licensing may have changed.

## 4. Interview with a producer: how the producer runs things

### Takeaway
Browser studios give the producer a **non-recorded seat** with full layout, scene and overlay control and a **private chat** (StreamYard @-mention banners, Restream private chat, Riverside live chat). They do not give true audio talkback or a preview bus. Real talkback and preview/program exist only in vMix (solo/bus talkback) and OBS Studio Mode.

### Cited Findings
- StreamYard private chat is "visible only to people in the studio and never to viewers". Hosts can message individuals, the whole studio or Greenroom. An **@mention appears as a prominent banner on the participant's screen**, which helps when someone is focused on the stream. This works as a cue-card mechanism — [StreamYard Help: Private Chat Direct Messages](https://support.streamyard.com/hc/en-us/articles/4644588357012-Using-Private-Chat-Direct-Messages) (excerpt)
- StreamYard Greenroom: hosts can start private 1:1 video calls with waiting guests, but only while backstage — [StreamYard Greenroom](https://support.streamyard.com/hc/articles/6342816437268) (excerpt)
- A StreamYard producer seat has historically used up an on-screen seat ("only nine openings for remote guests"); 2020-era report — [Streaming Media](https://www.streamingmedia.com/Articles/Editorial/Featured-Articles/Elevating-Remote-Production-in-the-Cloud-145056.aspx?pageNum=2) (older)
- StreamYard (2025) introduced a "People" tab with tools for managing guests — [StreamYard update](https://new.streamyard.com/meet-the-new-people-tab-plus-smarter-tools-for-managing-guests-oimju) (title only)
- Riverside producers control layouts and scenes and are not recorded. Only the host has start/stop — [Riverside producers](https://riverside.com/solutions/producers); [Riverside producer mode](https://riverside.fm/university-videos/producer-mode) (excerpt)
- Restream guests get a private chat that viewers can't see — [Restream Help](https://support.restream.io/en/articles/9184240-what-you-can-do-as-a-guest-in-restream-studio)
- Streamlabs Talk Studio co-host: invites guests, controls design, adjusts layouts, adds intro/outro — [Streamlabs](https://streamlabs.com/content-hub/post/talk-studio-getting-started) (excerpt)
- vMix Call talkback: in **Headphones** return mode the guest hears whatever the operator hears, minus their mic. Soloing lets the producer talk to guests privately. "A producer's microphone and guests are muted with solo turned on, creating a private conversation … the audience can't hear until they are unmuted." Buses A–G allow a "virtual green room" (guests talk on Bus A, then switch to Master to go on air) — [vMix Help: Audio and Talkback](https://www.vmix.com/help24/vMixCallAudio.html)
- OBS Studio Mode: stage the next scene in Preview, then Transition to Program. Some community requests ask for two-operator setups where one edits scenes while the program runs — [OBS forum](https://obsproject.com/forum/threads/2-person-obs-switch-program-without-touching-preview-so-one-can-edit-scenes-while-the-program-goes-on.132513)

### Inferences
- In browser studios, a "producer" usually means: an invisible seat, control of stage and scenes, private text chat, and moving guests between green room and stage. "Cue cards" are simulated with private-chat banners (StreamYard @mention). There is no documented audio-only talkback to the host in StreamYard, Riverside or Restream.
- A browser product could stand out with a "next scene" preview and a producer-to-host whisper, which are pro features (vMix, OBS) with no browser equivalent.

### Gaps
- Not verified: whether Riverside offers a producer-to-host private audio channel. Not found.
- Restream producer role details were not retrieved.

## 5. What guests see during a live show

### Takeaway
Results vary. StreamYard on-stage and backstage guests see the stage, but Greenroom guests do not. Riverside guests see the layout result but not the scene controls. Ecamm historically offered guests a program feed. vMix Call and VDO.Ninja deliberately send a **return feed** (the program output) to guests. Zoom panelists see the meeting gallery, and backstage panelists watch the live session.

### Cited Findings
- StreamYard backstage guests "can see and hear everything happening on-stage" but are not visible to the stream. Greenroom guests cannot see the stage ("No, not at this time") — [StreamYard Help](https://support.streamyard.com/hc/en-us/articles/360043298652) (excerpt); [Greenroom](https://support.streamyard.com/hc/articles/6342816437268) (excerpt)
- Riverside layout changes are "visible to both guests in the Riverside studio and viewers on live stream destination platforms". The scene controls are hidden from guests — [Riverside Help](https://support.riverside.com/hc/en-us/articles/22596801513373) (excerpt); [scenes](https://support.riverside.com/hc/en-us/articles/37999571584925) (excerpt)
- Ecamm Interview Mode "gives the guests/co-hosts the option to see the program feed of the show", so they can comment over graphics or pre-recorded video. The green room shows the show, comments and viewer count (2020 beta; current behaviour unconfirmed) — [ProVideo Coalition (2020)](https://www.provideocoalition.com/ecamm-live-says-adios-to-skype-via-its-new-interview-mode-beta/); [Ecamm blog](https://ecamm.com/blog/?p=1255)
- vMix Call return video: Output 1, Output 2–4 (4K/Pro), or None. The same setting applies to all guests. Audio return is Master, Headphones or Bus A–G, always with auto mix-minus so guests never hear themselves — [vMix Help: Call setup](https://img.vmix.com/help/VideoCallSetup.html) (excerpt); [vMix Help: Audio](https://www.vmix.com/help24/vMixCallAudio.html)
- A vMix forum report says "None" still sent the output. vMix staff said selecting None **when creating the Call input** works (a WebRTC limitation) — [vMix forum](https://forums.vmix.com/posts/m68538-Cannot-turn-off-Return-feed-to-guest)
- VDO.Ninja "let guests see your OBS scene" steps: OBS browser source uses `?scene&room=X`; set OBS Virtual Camera to Program (or a dedicated Guest Return scene); the director opens `?director=X` and sends the virtual camera as their video; guests use `?room=X&broadcast`, so they see the director's (program) video instead of each other's cameras but still hear one another. Don't send the OBS audio mix back, or guests hear a delayed copy of themselves. A direct return gives the least delay in small rooms. Each guest adds an upload, and `&meshcast` trades a little delay for scale. Alternatives: WHIP/WHEP, a YouTube/Twitch player, or screen-sharing an OBS projector — [VDO.Ninja guide](https://docs.vdo.ninja/guides/let-guests-see-your-obs-scene)
- Restream guest docs describe their own preview plus a private chat and audience chat. They do not say whether guests see the composed output — [Restream Help](https://support.restream.io/en/articles/9184240-what-you-can-do-as-a-guest-in-restream-studio)
- Zoom backstage panelists can "view and hear the live session" — [Zoom Community](https://community.zoom.com/t5/Zoom-Events-and-Webinars/Backstage-Area-for-Zoom-Webinar/m-p/122431)

### Inferences
- In browser studios the guest's view is usually the **studio canvas rendered locally** (near-zero latency), not the delayed platform stream. In desktop switchers it is a **WebRTC return feed** of the program output (low latency), and the docs warn explicitly about echo (mix-minus).
- Whether guests "see themselves as viewers see them" is clearly yes in Riverside (documented), and yes for StreamYard backstage/on-stage guests. Greenroom guests are blind to the stage.

### Gaps
- No current documentation of StreamYard/Restream guest view latency or of exactly what is rendered for them (canvas vs tiles).
- Talk Studio guest view not documented.

## 6. How program vs preview is presented to non-technical users in browser studios

### Takeaway
Mostly it isn't. Browser studios collapse program/preview into a single "stage". The off-air "preview" equivalent is the **backstage strip** of people and media plus a list of **saved scenes**. Riverside hides scene controls from guests, and Restream labels the off-air area as "Sources/backstage". Only OBS (Studio Mode) and vMix expose two monitors with an explicit Transition/Cut.

### Cited Findings
- OBS Studio Mode: a Preview canvas (left, editable) and a Program canvas (right, live), with Transition/Quick Transition — [Wikipedia](https://en.wikipedia.org/wiki/OBS_Studio); [OBS KB](https://obsproject.com/kb/obs-studio-overview)
- StreamYard: one stage; elements are "added to stage" from backstage; scenes are applied in one tap; no preview mentioned — [StreamYard update](https://new.streamyard.com/flawlessly-plan-and-execute-every-part-of-your-livestream-with-scenes-3aIzDy); [StreamYard Help](https://support.streamyard.com/hc/en-us/articles/360043298652) (excerpt)
- Restream: scenes listed like a presentation ("build your stream flow like a presentation"), plus a preview area for choosing layouts and hover preview windows per scene. Switching is manual and immediate — [Restream Help](https://support.restream.io/en/articles/8107860-getting-started-with-scenes)
- Riverside: scenes switch "with a single click" or keyboard shortcuts; the panel is visible to host and producer only — [Riverside Help](https://support.riverside.com/hc/en-us/articles/37999571584925) (excerpt)
- vMix: return video to guests can be Output 1 vs Outputs 2–4, so guests can get a feed separate from program — [vMix Call setup](https://img.vmix.com/help/VideoCallSetup.html) (excerpt)

### Inferences
- The browser-studio mental model is **"slides" (scenes) + "stage" (live) + "backstage" (not live)**. Scene thumbnails act as a weak preview. Explicit Preview→Program is reserved for pro tools, which suggests non-technical users are served by "what's on stage is live" plus an "on air" indicator.
- An opportunity: a hover/peek preview of the next scene, as Restream's scene thumbnails partly do, without a second canvas.

### Gaps
- No browser studio found with a documented two-canvas preview/program mode in 2025–2026. This could not be verified exhaustively because of 403s on the StreamYard and Riverside help centers.
