# Large meetings (tracker `live-large-meetings`)

Teams/Zoom-style meetings with hundreds of people on video. Phase 1 (this document) needs no cloud servers: it is the room mode, the client's media efficiency, the host's controls and a composite recording, measured on one machine. Phase 2 is the LiveKit Cloud load test at 100/300/500 publishers (section 6).

## 1. What was built

**Meeting mode, next to show mode.** A session's kind is chosen when it is made (Today's "Start a meeting", or Kind: Meeting in the booking form, which can also start with the waiting room on). In a meeting there is no stage: everyone is a participant who may unmute and share video, subject to the host's rules. Everyone joins with the mic and camera they chose in the green room (owner decision 2026-12-18). In a meeting that already has 25 or more people, those switches start off, as a starting state only (`lib/meeting/large/joinDefaults.ts`). A refresh or rejoin skips the green room and uses the last choice made in the meeting, which is kept current, so a mic turned off (or muted by the host) stays off. It reuses the meetings stack: live transcript, notes, assistant, follow-ups.

**UI** (light tape look; references: Zoom gallery/speaker view and Participants panel, Teams lobby and hand order, Meet's People and reactions, Discord voice vs stage):
- Paged gallery: 25 a page on a wide desktop (`MEETING_PAGE_SIZE`), 16 on a laptop, 9 on a tablet, 4 or 6 on a phone; page arrows and "2 / 7". Order is stable (you, the pinned or spotlit person, raised hands in order, then join order); speaking never moves people between pages.
- Speaker view: the featured person (pinned, else spotlit, else whoever talks) big, a strip of the latest speakers. A presented screen takes the stage.
- Pin (yours only) and Spotlight (host, for everyone).
- Raise hand with a queue: People lists hands in the order they went up, numbered; the tile shows its place; the host lowers.
- People panel: counts (in the meeting, with video, muted, waiting), search, the first 100 matches.
- Host and co-hosts: Mute all, Stop all video, per person mute / ask to unmute / stop video / spotlight / remove, Lock meeting, Waiting room with Admit, Deny and Admit all, plus a banner (never a modal) when someone knocks, and Record. Guests' unmute and screen rules (Guests can) apply.
- Reactions float up the side of the room with the sender's name (at most eight at once), so none is lost on another page.

**Recording.** One composite file: the presented screen with the person talking in a corner, or the person talking full frame; never a file per camera. Drawn by LiveKit Egress with Cue's /egress page in its `meeting` layout, which receives only that screen, that camera and the latest voices. Off until the host presses Record; the room's chip turns red and says so for everyone.

Code: backend `utils/meetingRoom.ts`, `services/meetingLobby.ts`, `services/meetingRecording.ts`, `controllers/meetingRoomController.ts`; frontend `lib/meeting/large/` (speakers, gallery, plan), `lib/streaming/subscriptions.ts`, `components/studio/meeting/large/`, `components/stage/MeetingComposite.tsx`. Details: backend/CLAUDE.md "Large meetings, phase 1".

## 2. Media efficiency: what each browser receives

Every client connects with auto-subscribe off and receives only what one plan says (`lib/meeting/large/plan.ts`, applied by `lib/streaming/subscriptions.ts`):

| Track | Received when | Layer |
|---|---|---|
| Camera | the person is on the visible gallery page, or featured / in the strip in speaker view | page of up to 4 tiles: high; up to 9: medium (360p); more: low (180p). Speaker view: featured high, strip low |
| Screen share | it is the presented screen | high |
| Microphone | the person holds one of the N voice slots (N = `MEETING_TOP_SPEAKERS`, 5) | - |
| Screen audio | with the presented screen | - |
| Anything else | never | - |

Paging is what changes subscriptions: the page you leave is unsubscribed, the new page subscribed at its layer. Publishing uses simulcast (180p, 360p, full capped at 2.5 Mbps / 30 fps, `captureSize.ts CALL_PUBLISH`) and dynacast (a layer no subscriber wants is not encoded). The room keeps `adaptiveStream` on, but the studio draws MediaStreams in its own `<video>` elements rather than `track.attach()`, so LiveKit cannot see which tiles are visible; the meeting therefore sets each layer itself (`setVideoQuality`) and enables the track explicitly.

## 3. Audio: the latest N speakers, and the limits of doing it on the client

LiveKit's server measures every published microphone (the audio-level RTP header extension) and sends each client the room's active speakers whether or not that client is subscribed to them (`RoomEvent.ActiveSpeakersChanged`). The client keeps N voice slots (`lib/meeting/large/speakers.ts`):

- someone who starts speaking takes a free slot, or the slot of the holder who has been quiet longest, never of someone speaking right now;
- a holder keeps the slot while quiet, so a conversation among up to N people never re-subscribes or clips;
- with all N speaking at once a new voice waits until one goes quiet;
- people who left drop out.

What the client can do: cap its own downlink and decode work at N audio streams instead of one per person, and keep regular speakers subscribed so they are never cut.

What it cannot do:
- **The first syllables of a new speaker are late.** The server must first notice them (its speaker updates come a few hundred milliseconds apart; `audio.update_interval` in LiveKit's config), then one subscribe round trip (signalling to the SFU, then the first packets). Not yet measured; it is on the phase 2 list (section 6). Across regions it grows with the round trip.
- **More than N people talking at once** (laughter, a crowd answering "yes"): only the N in the slots are heard.
- **The server still receives every unmuted microphone** and still sends every client the speaker list, participant list and track list for everyone. Per-client signalling grows with the room (O(N)), the server's work with O(N x N).
- **True selective forwarding is the media server's job.** Choosing the loudest N per listener needs the decoded audio levels of every stream at the moment packets arrive; only the SFU sees that without first paying to receive the streams. Doing it in the SFU removes the subscribe round trip (no clipping) and the per-client track churn. LiveKit's server does speaker detection but, as far as we know, has no per-listener "forward only the loudest N" switch; if LiveKit Cloud offers one at the time of phase 2, it replaces the client slots (to confirm with LiveKit, section 6).
- Muted people send nothing (the browser mutes the track), so 300 people with mics off cost close to nothing; the meeting defaults keep it that way.

## 4. Who may do what (security)

- Host controls are checked on the server against the caller's role in that session's own access list: REST `controllers/meetingRoomController.ts` (anyone not on the session gets 404, a guest 403), socket events in `socket/handlers/attendeeHandlers.ts` and `moderationHandlers.ts` (`mayUse`, `authorise`). A producer (co-host) moderates guests; only the host moderates a producer; nobody moderates the host.
- The waiting room holds no seat: a knocker is not on the crew, so the studio page, the LiveKit token and the studio socket refuse them exactly as they refuse a stranger. Admit is the only way onto the crew and only the host or a co-host can call it. A denied person cannot knock again in that meeting; a removed person is refused at the link. The knock status endpoint tells the caller only their own status and says nothing to someone who never knocked. A locked meeting refuses someone new before a guest identity is even made.
- Fixed after the security review (2026-12-17):
  - A knock that asks for a co-host seat (through the producer link or a producer invite) is checked again when admitted. The plan must still have a producer seat free, and the producer link must be the same one (the knock keeps only a sha256 of its token) or the invite must still stand; otherwise they come in as a guest. The host's list marks who would come in as a co-host.
  - Denied people move out of the waiting list, so denials never fill its cap of 500. Deny all clears the list.
  - The join link counts per connection: 60 new guest identities an hour and 20 knocks per 15 minutes. Guest identities are counted when one is made, even if the answer is then a refusal.
- Unmuting after Mute all is enforced by the guest's own studio while "Guests can unmute themselves" is on (as before, services/guestPermissions.ts); with it off, a guest's mic stays off until the host asks. Screen sharing is enforced by the media server's grant.

## 5. Measured on this machine

**Read these as a floor.** The machine was a shared 10-core laptop running other agents' stacks. Load average was 5 to 33 during the valid runs and reached 184 to 203 later, when the remaining runs timed out. LiveKit was `livekit-server` 1.x on its own ports, no TURN. The publishers were simulated by `lk perf load-test` (simulcast video, VP8/H.264, default "high" resolution). The client was one headless Chrome signed in as the host, in the Cue meeting room. Script: `scripts/load/large-meeting.mjs` (CPU = whole browser process tree, cumulative CPU time over wall time, 100% = one core; inbound = sum of `bytesReceived` on every subscribed receiver over 20 s).

| Run | People shown | Publishers seen | Browser CPU | LiveKit CPU | Inbound | Video subscribed | Audio subscribed |
|---|---|---|---|---|---|---|---|
| 20 publishers, plan, 1600x1000 (25 a page) | everyone (21 tiles, low layer) | 20 | 39% | 10% | 3.2 Mbps | 20 | 0 (video-only bots) |
| 20 publishers, "subscribe all" | same: all 20 already on the page | 20 | 46% | 15% | 3.2 Mbps | 20 | 0 |
| 50 publishers, plan, 1600x1000 | page 1: 24 others | 42 (8 bots never connected under load 33) | 107% | 33% | 6.1 Mbps | 24 | 0 |
| 50 "subscribe all", 50 on a 9-tile page, 30 with audio | timed out (load average 184+) | | | | | | |

From the e2e run (`e2e/large-meeting.spec.ts`, 8 people: host, 2 guests, 5 simulated publishers with audio and simulated speaker changes, host window 600x420 = 4 a page, 2 pages):
- The host received video only from the visible page: at most 3 others on page 1 and at most 4 on page 2. The two sets did not overlap, so paging changed the subscriptions.
- At most 5 audio streams were received.
- Mute all muted a guest who had unmuted. A raised hand showed in People in order, with its number, and was lowered by the host.
- The waiting room run: knock, no LiveKit token (403) or studio (403/404) while waiting, admit from the banner, deny, and lock.

What this says, with care:
- Video is capped by the page, not the room. At 50 publishers the client received 24 cameras at the low layer: about 255 kbps each, 6.1 Mbps in all. A room of 300 or 500 people on the same page costs about the same in media; the extra cost is signalling and the participant list (section 3).
- The 107% CPU at 50 is mostly decoding 24 low-layer streams plus a busy machine. It is over one core but within a laptop's budget. On a phone the page is 4 to 6 tiles, which keeps decode small.
- Not measured yet (the machine was saturated): the "subscribe all at full layer" baseline at 50, the 9-tile page at 50, audio slot churn with 30 simulated speakers, and the first-syllable delay. All are in phase 2.
- The recording composite was not run: there is no LiveKit Egress worker on this machine. The code path (egress layout `meeting`, Cue's /egress MeetingComposite) is type-checked only.

## 6. Phase 2: LiveKit Cloud load test at 100 / 300 / 500 publishers

Goal: know where the meeting breaks on real infrastructure before anyone books a 300-person meeting. Owner prerequisites: a LiveKit Cloud project (key and secret), and a budget for one afternoon of load (simulated publishers bill as participant minutes).

**Setup**
- One Cue stack pointed at the Cloud project (`LIVEKIT_WS_URL`, key, secret), deployed as in docs/DEPLOY.md: API, worker, and the web app with `EGRESS_TEMPLATE_URL` set so the meeting recording uses Cue's composite.
- Publishers: `lk perf load-test --video-publishers N --audio-publishers 10 --simulate-speakers --num-per-second 10 --room <meeting session id>`, run from 2 to 4 cloud VMs in the same region as the Cloud project, so the generators are not the bottleneck.
- Observers: `scripts/load/large-meeting.mjs` on three kinds of machine: a desktop (25 a page), a laptop at 1280x800 (16 a page) and a phone-size window (4 a page). Each runs in `plan` and `all` modes.
- Real people: 5 to 10 people on real laptops and phones, in other regions, for the subjective checks below.

**Runs:** 100, 300 and 500 publishers. At each size:
1. Video on for everyone; then 80% muted with the camera off (the realistic large meeting).
2. Paging through the gallery every 10 s.
3. Speaker view with a presented screen.
4. Record on for 5 minutes, then download and watch the file.

**Measure**

| What | How | Pass |
|---|---|---|
| Client downlink, CPU, subscriptions | `large-meeting.mjs` per observer | Downlink at most 8 Mbps on a desktop page and 2 Mbps on a phone. CPU at most 150% on a desktop. Video subscriptions at most the page size, audio at most N |
| Time to see a new page | timestamp on the page click to first frame on every tile (add to the script) | at most 1.5 s |
| First-syllable delay | a scripted publisher speaks a beep train after silence; the observer records arrival | at most 400 ms in-region (else lower `audio.update_interval` or ask LiveKit about server-side selection) |
| Join time, signalling | time from "Join now" to the gallery; socket and LiveKit join counts in the API logs | at most 5 s at 500 |
| Cue API and socket | API CPU, `broadcastStage` time on hand raise and mute all, `existing-participants` payload size | stage broadcast at most 500 ms at 500 people |
| Server side | LiveKit Cloud dashboard: tracks forwarded, room bandwidth, node count | no node saturation warnings |
| Recording | egress CPU and the file: switches to the speaker within about 1 s, screen readable | watchable, A/V in sync |

**Expected work this will find, to plan for:**
- Signalling at 300+:
  - `join-studio` sends `existing-participants` (the whole list) to each joiner, and `participant-joined` goes to everyone.
  - Every hand raise and mute rebroadcasts the whole stage state to everyone.
  - Likely fixes: page the participant list over REST, send deltas, and send hand and mute changes as small events instead of the full stage.
- The client's participant map: it is rebuilt on every update, which is O(N) per update. Move it to a keyed store per person (the studio already has `useParticipantIds`).
- Server-side loudest-N audio: if the first-syllable delay fails, ask LiveKit whether Cloud can select audio by level per subscriber. Otherwise, cap open mics with the host's "Unmute themselves" rule.
- Beyond about 500 with everyone on camera: offer a webinar split (a few presenters on video, the rest watch the HLS feed), which Cue already has (view-only audience).

## 7. Phase 2, local part (built 2026-12-18; the LiveKit Cloud runs above still need the owner's account)

**Breakout rooms in meetings** (`components/studio/meeting/MeetingBreakouts.tsx`, on the webinar breakouts' rules in `backend/src/utils/breakouts.ts`). References: Zoom and Teams (a room is a full meeting with the same gallery and controls, labelled with its name and time left), Zoom's moving transition, broadcast banner and 60 s closing bar, Meet's side panel with the timer.
- The host and co-hosts open "Breakout rooms" in the header: make N rooms, assign automatically or by hand, or let people choose; a timer; a message to every room; visit a room and come back; move a person; Bring everyone back (60 s countdown) or close now.
- Each room is its own LiveKit room (`<session>--breakout-rN`) and the same meeting room moves into it: paged gallery, top-N voices (the meeting's receive plan runs in rooms too), dock, transcript. A calm chip says "Design · 4:05 left · Not recorded"; the gallery count says "in this room". The main room's gallery leaves out the people away (views carry `away`, ids only).
- Rules that still apply: the waiting room and lock (a knocker has no seat, so no breakout token either); the recording: Record is refused while rooms are open and rooms refuse to open while the meeting records (`services/breakouts.ts recordingBlocksRooms`).
- Transcript per room: a line said in a room carries the room and who was in it then (`audience`, never sent). It is pushed only to those people and the crew room; the live and after-call transcript, notes, action export, live assistant, search, follow-up email, agent items and memory give a guest only the main room and the rooms they were in (`utils/meetingRoomLines.ts`). Someone moved into a room reads it from then on, never earlier (Zoom). A reader not in every room gets notes read by rules from their own lines (fail closed: written notes may draw on any room); the host and the co-hosts of that meeting (saved on the meeting when rooms open and when it ends, so a later promotion gives nothing) read every room everywhere (meeting page, notes, agent items, memory; owner decision 2026-12-18) and get the notes as written, with each item's room and a "Breakout rooms: Design (Ana, Ben); Ops (Cara)." sentence.

**25+ quiet start, tested for real**: `e2e/large-meeting-quiet.spec.ts` seats 24 people by the meeting link with a studio socket each (`e2e/support/presence.ts`), so the server's own count sees 25; nothing in production counting changed.

**Signalling at 300+** (section 6's list):
- Stage state as numbered copies and patches (`utils/stagePatch.ts`, `services/stagePatches.ts`, client `lib/studio/stagePatch.ts`): in a meeting each socket gets one whole numbered copy, then only the fields that changed in its own copy (a hand raise sends the hand list and the clock). The last copy lives in the studio store, so every server patches from the same one; a client whose number does not match asks for the whole state again. Shows still get the whole state.
- The client's participants: one entry is written per change (`KeyedStore.setKey`), the whole map is built lazily once per read, and the joiner's list of everyone is one change (`lib/studio/participantMerge.ts mergeAll`), not one copy per person. join-studio reads the connected sockets once.
- Still O(N) and left for the Cloud run to size: the joiner's `existing-participants` list itself (one message per join), the server's per-guest projection on each stage change, and readers that take the whole participants map (the meeting room's people list) at render.

## 8. Not done yet

- A meeting's recording is not yet linked from the meeting's own Library page: the file goes to the show as a recording, and the meeting page still says "Transcript only. No audio or video was saved." even when the host recorded.
- A repeating series does not carry the booking form's waiting-room choice yet.
- The LiveKit Cloud runs at 100/300/500 (section 6).
