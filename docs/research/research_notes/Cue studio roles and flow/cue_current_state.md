# Cue studio today: roles, media, sync and identity (code audit, branch redesign-foundation, 2026-11-24)

Read-only audit of `/Users/vipul/Desktop/Project/Opus`. Every source is a repo-relative `path:line`. Nothing was run; claims marked "inference" are reasoning from code, not runtime observation.

## 1. Roles: how each is created and joined, the capability matrix, and UI vs server mismatches

### Takeaway
There are three roles (host = session owner, producer, guest), decided only by the server from `Session.userId` and `Session.crew`. People enter through one of two tokenised links; a visitor who is not signed in gets an account-free guest user created on the spot. The server gate is consistent (`host` / `runsSession` = host or producer). The UI mostly matches it, but there are several mismatches. Producers are allowed to start and stop streams on the server but the UI hides it. Approving join requests is host-only on both sides, and the request flow itself is dead code. Several server events have no UI at all (`update-layout`, `update-audio-settings`), and producers cannot set a scene's screen sources or edit setups.

### Cited Findings
**Role resolution**
- Role is `host` when `session.userId === userId`, otherwise the crew entry's role, otherwise no access. The studio page, LiveKit token and uploads all use this one function — [backend/src/services/sessionAccess.ts:17-30](backend/src/services/sessionAccess.ts)
- Socket handlers read the role from the signed-in socket plus that session's access list, never from the payload, cached 10 s per socket. `runsSession` = host or producer, `hostsSession` = host only — [backend/src/socket/handlers/access.ts:12-38](backend/src/socket/handlers/access.ts)
- The studio page asks `GET /api/sessions/:ref` for `{session, role}`. 401 sends you to sign-in, 403/404 shows "You are not on this session yet". Role then picks `HostView`, `ProducerView` (= `HostView role="producer"`) or `GuestView` (= `GuestStudio`) — [frontend/app/studio/[sessionId]/page.tsx:61-97](frontend/app/studio/[sessionId]/page.tsx), [:160-164](frontend/app/studio/[sessionId]/page.tsx); [frontend/components/studio/views/ProducerView.tsx:7-10](frontend/components/studio/views/ProducerView.tsx); [frontend/components/studio/views/GuestView.tsx:15-17](frontend/components/studio/views/GuestView.tsx)
- The green room is shown first. Passing it sets `sessionStorage cue:entered:<id>` (per tab), so a refresh skips the green room. Leaving inside the app clears it — [frontend/app/studio/[sessionId]/page.tsx:28-30](frontend/app/studio/[sessionId]/page.tsx), [:110-127](frontend/app/studio/[sessionId]/page.tsx)

**Links, tokens and guest accounts**
- There are two links: `shareToken` (guest link) and `producerToken` (producer link, created the first time someone asks). The guest link seats people as guests unless their email is on the invite list as a producer. Nobody can become host by a link — [backend/src/controllers/sessionEntryController.ts:11-26](backend/src/controllers/sessionEntryController.ts), [:36-41](backend/src/controllers/sessionEntryController.ts), [:63-86](backend/src/controllers/sessionEntryController.ts)
- `addToCrew`: an existing host or producer keeps that role. An existing guest is promoted if they open the producer link (never demoted). Anyone new is pushed onto `crew` with the role — [backend/src/controllers/sessionEntryController.ts:45-61](backend/src/controllers/sessionEntryController.ts)
- Not signed in: a name is required, and a `User` with `provider:'guest'`, email `guest-<hex>@guest.cue.invalid` and no password is created. It is then signed in with the usual cookies and an `accessToken` is returned — [backend/src/controllers/sessionEntryController.ts:123-131](backend/src/controllers/sessionEntryController.ts), [:157-166](backend/src/controllers/sessionEntryController.ts), [:178](backend/src/controllers/sessionEntryController.ts)
- People who were removed are refused at entry (403 "The host removed you") — [backend/src/controllers/sessionEntryController.ts:168-171](backend/src/controllers/sessionEntryController.ts)
- Resetting a link (host or producer) replaces it. The old link stops working at once — [backend/src/controllers/sessionEntryController.ts:95-121](backend/src/controllers/sessionEntryController.ts)
- Join page: when signed in it shows only "Continue as <name>". When signed out it shows a name field and "Join now", plus "Sign in to join". On success it stores the token (`rememberToken`) and pushes `/studio/<id>` — [frontend/app/join/[token]/page.tsx:74-100](frontend/app/join/[token]/page.tsx), [:144-179](frontend/app/join/[token]/page.tsx)
- Routes: `GET /api/sessions/join/:token` (public), `POST /join/:token/enter` (optional auth, rate limited), `GET/POST /:id/invite-links(/reset)`, `POST /:id/check` (green-room device report), `GET/POST /:id/show` — [backend/src/routes/sessionRoutes.ts:26-53](backend/src/routes/sessionRoutes.ts)

**Server capability matrix (socket and REST)**
| Action | Event / route | Host | Producer | Guest | Source |
|---|---|---|---|---|---|
| Read stage state | `stage:get` | yes | yes | yes | [stageHandlers.ts:36-40](backend/src/socket/handlers/stageHandlers.ts) |
| Bring on / send backstage | `stage:set` (target must be crew guest) | yes | yes | no | [stageHandlers.ts:42-53](backend/src/socket/handlers/stageHandlers.ts) |
| All present guests on | `stage:all-on` | yes | yes | no | [stageHandlers.ts:55-67](backend/src/socket/handlers/stageHandlers.ts) |
| Private talk | `talk:start` | yes, refused while recording | yes | no | [stageHandlers.ts:69-84](backend/src/socket/handlers/stageHandlers.ts) |
| End own talk | `talk:end` | yes | yes | yes | [stageHandlers.ts:86-90](backend/src/socket/handlers/stageHandlers.ts) |
| Swap seats / framing | `stage:swap`, `stage:look` | yes | yes | no | [stageHandlers.ts:93-125](backend/src/socket/handlers/stageHandlers.ts) |
| Send to air / switch scene / slide | `scene:publish`, `scene:set`, `slide:set` | yes | yes | no | [stageHandlers.ts:129-165](backend/src/socket/handlers/stageHandlers.ts) |
| Device report to control room | `backstage:status` | any member | any | yes (UI sends only for guests) | [stageHandlers.ts:168-172](backend/src/socket/handlers/stageHandlers.ts) |
| Mute mic/cam, remove | `participant:mute`, `participant:remove` | guests + producers | guests only | no | [moderationHandlers.ts:32-41](backend/src/socket/handlers/moderationHandlers.ts), [:54-66](backend/src/socket/handlers/moderationHandlers.ts), [:91-110](backend/src/socket/handlers/moderationHandlers.ts) |
| Ask to unmute | `participant:ask-unmute` (guest targets only) | yes | yes | no | [moderationHandlers.ts:68-77](backend/src/socket/handlers/moderationHandlers.ts) |
| Guest rules | `guests:set` | yes | yes | no | [moderationHandlers.ts:79-89](backend/src/socket/handlers/moderationHandlers.ts) |
| Start/stop recording | `start-recording`, `stop-recording` | yes | yes | no | [recordingHandlers.ts:29-101](backend/src/socket/handlers/recordingHandlers.ts) |
| Markers | `marker:add/remove` | yes | yes | no | [markerHandlers.ts:18-54](backend/src/socket/handlers/markerHandlers.ts) |
| Sounds playback relay | `media:*`, `media-stream-*` | yes | yes | no | [playbackHandlers.ts:7-83](backend/src/socket/handlers/playbackHandlers.ts) |
| Chat send | `chat-message` | yes | yes | yes unless `guestCan.chat=false` | [chatHandlers.ts:25-31](backend/src/socket/handlers/chatHandlers.ts) |
| Delete chat | `chat-delete-message` | any | any | own only | [chatHandlers.ts:142-154](backend/src/socket/handlers/chatHandlers.ts) |
| Raise hand / reaction / cam-mic state / screen flags | `raise-hand-changed`, `send-reaction`, `*-state-changed`, `screen-share-*` | yes | yes | yes | [mediaStateHandlers.ts:16-105](backend/src/socket/handlers/mediaStateHandlers.ts) |
| Layout relay | `update-layout` | host only | no | no | [mediaStateHandlers.ts:7-14](backend/src/socket/handlers/mediaStateHandlers.ts) |
| Audio mix settings | `update-audio-settings` | host only | no | no | [audioHandlers.ts:7-19](backend/src/socket/handlers/audioHandlers.ts) |
| Approve/reject join request | `approve-join-request` | host only | no | no | [participantHandlers.ts:89-132](backend/src/socket/handlers/participantHandlers.ts) |
| Start/end session | `start-session`, `end-session` | host only | no | no | [sessionHandlers.ts:29-58](backend/src/socket/handlers/sessionHandlers.ts) |
| Show panel actions | `POST /api/sessions/:id/show` | yes | yes | read only (`GET`) | [showController.ts:16-46](backend/src/controllers/showController.ts) |
| Start stream | `POST /api/livekit/egress/start` | yes | yes | 403 | [livekitController.ts:71-75](backend/src/controllers/livekitController.ts) |
| Stop/update stream | `/egress/stop`, `/egress/update` | yes | yes | 403 | [livekitController.ts:120-128](backend/src/controllers/livekitController.ts) |
| Stream status | `GET /egress/list` | full detail | full detail | `{live}` only | [livekitController.ts:204-231](backend/src/controllers/livekitController.ts); [backend/src/services/liveView.ts:22-24](backend/src/services/liveView.ts) |
| Invite links | `GET/POST invite-links` | yes | yes | 404 | [sessionEntryController.ts:69-121](backend/src/controllers/sessionEntryController.ts) |

**LiveKit grants**
- Every role gets `canPublish:true, canSubscribe:true, canPublishData:true`, identity = Cue userId, metadata `{role}`, TTL 6 h. Host and producer have no source restriction. A guest's `canPublishSources` drops the screen only while `guestCan.screen=false` — [backend/src/controllers/livekitController.ts:35-46](backend/src/controllers/livekitController.ts); [backend/src/services/guestPermissions.ts:27-30](backend/src/services/guestPermissions.ts)
- Turning screen off is applied live to guests already in the room with `updateParticipant` — [backend/src/services/guestPermissions.ts:37-60](backend/src/services/guestPermissions.ts)
- "Unmute" is enforced only by the guest's own client (a browser cannot be stopped from sending a mic it already publishes) — [backend/src/services/guestPermissions.ts:18-21](backend/src/services/guestPermissions.ts)

**UI per role**
- HostView comment: producers run record, invite, scenes, Show panel and guest management. "Going live … and ending the session for everyone stay with the host" — [frontend/components/studio/views/HostView.tsx:92-94](frontend/components/studio/views/HostView.tsx)
- Top bar: when not live, the host sees "Go live". A producer sees a "Not live" chip ("The host starts the stream"). When live, both get a Live button that opens the Go-live panel — [frontend/components/studio/StudioTopBar.tsx:136-146](frontend/components/studio/StudioTopBar.tsx)
- The side rail shows People and Chat to everyone. Sounds, Scenes and Show are `runOnly` (host and producer) — [frontend/components/studio/SidebarIconRail.tsx:27-43](frontend/components/studio/SidebarIconRail.tsx)
- Scene list: only the host gets the "edit in Setups" link (`canEdit={isHost}`), and only the host gets the screen-source picker — [frontend/components/studio/views/HostView.tsx:425](frontend/components/studio/views/HostView.tsx); [frontend/components/stage/SceneStrip.tsx:59-68](frontend/components/stage/SceneStrip.tsx)
- Stage tile hover actions (Talk, Backstage, Mute, Camera off, Ask to unmute, Remove) appear only for guest tiles and only for host/producer. They are rendered in the People grid, not in the Program view — [frontend/components/studio/backstage/useBackstage.tsx:63-81](frontend/components/studio/backstage/useBackstage.tsx); [frontend/components/studio/backstage/StageTileActions.tsx:31-44](frontend/components/studio/backstage/StageTileActions.tsx); [frontend/components/studio/views/HostView.tsx:270-303](frontend/components/studio/views/HostView.tsx)
- The backstage strip (host and producer) lists present guests who are backstage (Bring on, Talk, Remove), "All on", crew who are missing, and email invitees who have not opened the link — [frontend/components/studio/backstage/BackstageStrip.tsx:51-105](frontend/components/studio/backstage/BackstageStrip.tsx)
- People sidebar: the join-request list is host-only. Hand queue and Mute all are for "runs". Guest rules card and Ask-unmute go to host/producer — [frontend/components/studio/ParticipantsSidebar.tsx:77-120](frontend/components/studio/ParticipantsSidebar.tsx); [frontend/components/studio/views/HostView.tsx:401-404](frontend/components/studio/views/HostView.tsx)
- Control bar: the host gets End (Leave, or "End for everyone" emitting `end-session`); others get Leave. Producers (`offStage`) get no Share, no raise hand and no reactions — [frontend/components/studio/StudioControlBar.tsx:283-291](frontend/components/studio/StudioControlBar.tsx), [:335-342](frontend/components/studio/StudioControlBar.tsx)
- The guest studio mounts only own controls (mic, camera, share, hand, react, settings, self view, leave) plus People and Chat. "Nothing the host runs … is mounted" — [frontend/components/studio/guest/GuestStudio.tsx:29-37](frontend/components/studio/guest/GuestStudio.tsx), [:105-116](frontend/components/studio/guest/GuestStudio.tsx)

**Mismatches found**
- Streaming: the server lets producers start, stop and update egress ([livekitController.ts:71-75](backend/src/controllers/livekitController.ts), [:120-128](backend/src/controllers/livekitController.ts)). The UI hides "Go live" from producers ([StudioTopBar.tsx:144-146](frontend/components/studio/StudioTopBar.tsx)). Once live, the producer's Live button still opens `LiveStreamPanel`, which is mounted for every HostView role ([HostView.tsx:454-459](frontend/components/studio/views/HostView.tsx)). Its setup picker calls `listSetups()` ([LiveStreamPanel.tsx:315](frontend/components/studio/modals/LiveStreamPanel.tsx)), which reads the caller's own setups, not the host's ([frontend/components/tape/setups/api.ts:44](frontend/components/tape/setups/api.ts)).
- Join requests: `approve-join-request`/`reject-join-request` and the host's request list exist ([participantHandlers.ts:89-132](backend/src/socket/handlers/participantHandlers.ts); [ParticipantsSidebar.tsx:97](frontend/components/studio/ParticipantsSidebar.tsx)). But nothing in the frontend emits `request-join-studio` (grep: no matches in app/components/hooks/contexts/lib). Entry is the link alone, so the knock flow is dead.
- Server events with no UI caller: `update-layout`/`layout-changed` and `update-audio-settings`/`audio-settings-updated` (grep: no frontend matches). Both are host-only on the server ([mediaStateHandlers.ts:7-14](backend/src/socket/handlers/mediaStateHandlers.ts); [audioHandlers.ts:7-19](backend/src/socket/handlers/audioHandlers.ts)).
- `chat-refused` is emitted by the server ([chatHandlers.ts:31](backend/src/socket/handlers/chatHandlers.ts)) but no client listens (grep: no matches). The UI instead gates the composer with `canSend={guestRules.can.chat}` ([GuestStudio.tsx:183](frontend/components/studio/guest/GuestStudio.tsx)).
- Producer screen share: the server and LiveKit grant allow it (no `canPublishSources` limit for non-guests, [livekitController.ts:45](backend/src/controllers/livekitController.ts)). The UI hides Share for producers ([StudioControlBar.tsx:335-336](frontend/components/studio/StudioControlBar.tsx)).
- Producer scene editing: the server lets producers `scene:set` any scene of a setup owned by the host ([stageHandlers.ts:139-153](backend/src/socket/handlers/stageHandlers.ts)). The UI lets producers pick scenes but not open the editor (`canEdit={isHost}`) ([HostView.tsx:425](frontend/components/studio/views/HostView.tsx)). Producers do not capture the host's scene sources, see section 2.
- Leave prompt copy: the host and producer `beforeunload` prompt says "If you leave, the session will end for all participants" ([frontend/hooks/useHostSession.ts:199-209](frontend/hooks/useHostSession.ts)). In fact a host drop starts a grace period (`hostAway`), and a producer leaving ends nothing ([backend/src/services/hostPresence.ts:8-45](backend/src/services/hostPresence.ts); [participantHandlers.ts:288-290](backend/src/socket/handlers/participantHandlers.ts)).
- Talk while recording is refused for the host on both sides ([stageHandlers.ts:73-76](backend/src/socket/handlers/stageHandlers.ts); [useBackstage.tsx:61](frontend/components/studio/backstage/useBackstage.tsx)). That check covers only `recordingActive`, not a live stream. See section 2.

### Inferences
- The server-side model is coherent and safe (no payload-supplied roles). The UI hides some actions the server allows, mostly for producers: going live, screen share, editing. That is deliberate product choice, not a security hole.
- A producer-run stream would carry whatever destinations the producer types or their own setups, because the panel has no path to the host's saved setups.

### Gaps
- Did not read `getSession` (sessionController) to confirm exactly what role/fields it returns to each role.
- `canReadShow`/`canRunShow` bodies (utils) not opened. Behaviour inferred from the controller's messages.

## 2. Media: what each role publishes, who receives it, backstage vs stage audio, private talk

### Takeaway
Every role, producers included, publishes camera and mic to the LiveKit room on join. Who hears and sees whom is decided client side by a subscription policy computed from `stage-state` (`canHear`/`canSee`). The egress renderer applies its own simpler rule: subscribe to everything from people on stage. Producers are heard by the host and other producers, are never seen by anyone except a private-talk partner, and never reach the stream. One gap: the egress renderer ignores private talks. A host-initiated talk during a live stream that is not recording would go out on the stream.

### Cited Findings
- On join the client fetches a token, connects with `autoSubscribe:false`, applies the policy, then publishes mic (first) and camera (when enabled). This is the same for every role — [frontend/lib/streaming/LiveKitManager.ts:201-246](frontend/lib/streaming/LiveKitManager.ts); [frontend/contexts/ResilientStudioContext.tsx:257-267](frontend/contexts/ResilientStudioContext.tsx)
- Nothing is received until a policy exists. `src:` tracks (the host's scene sources) are never subscribed by people in the call — [frontend/lib/streaming/LiveKitManager.ts:146-151](frontend/lib/streaming/LiveKitManager.ts), [:410-425](frontend/lib/streaming/LiveKitManager.ts)
- The policy is re-applied on every `stage-state`: audio via `canHear(state, me, id)`, video via `canSee` — [frontend/hooks/useStageRouting.ts:21-30](frontend/hooks/useStageRouting.ts)
- Routing rules: on-stage people are seen and heard by everyone in the room, backstage guests included. Backstage guests are heard by nobody except a talk partner, and seen only by host and producers. Producers ("control") are heard by host and producers only, and seen by nobody unless in a talk. Whoever starts a talk is heard only by their partner — [frontend/lib/studio/routing.ts:2-17](frontend/lib/studio/routing.ts), [:40-71](frontend/lib/studio/routing.ts)
- Producer self chip text: "Viewers never see you and you are not recorded. The host and other producers hear you; a guest hears you only in a private talk" — [frontend/components/studio/views/ProducerSelf.tsx:28-36](frontend/components/studio/views/ProducerSelf.tsx)
- Talks are held in server memory and are directional (`by` → `with`). A guest can be in only one. Starting a new talk replaces your earlier one. Talks end on going on stage, leaving or disconnecting, and when the host starts recording — [backend/src/services/stageState.ts:20-24](backend/src/services/stageState.ts), [:71-91](backend/src/services/stageState.ts); [stageHandlers.ts:48](backend/src/socket/handlers/stageHandlers.ts), [:175-182](backend/src/socket/handlers/stageHandlers.ts); [recordingHandlers.ts:55-58](backend/src/socket/handlers/recordingHandlers.ts)
- The egress renderer subscribes to every track (including mic and screen audio) of people in room-metadata `stage`, and nothing else. It plays their mic and screen audio, plus scene-source sounds from the host's `src:` tracks — [frontend/lib/stage/useStageRoom.ts:66-81](frontend/lib/stage/useStageRoom.ts); [frontend/app/egress/page.tsx:26-40](frontend/app/egress/page.tsx), [:64-67](frontend/app/egress/page.tsx)
- The host is always on stage (`stage = [hostId, ...]`) — [backend/src/services/stageState.ts:111](backend/src/services/stageState.ts)
- The host may start a talk unless `recordingActive`. Streaming is not checked — [stageHandlers.ts:73-76](backend/src/socket/handlers/stageHandlers.ts)
- Scene sources (extra webcams, mics, a screen used by scene layers) are captured and published only by the host, only while the host is on stage — [frontend/components/studio/views/HostView.tsx:131](frontend/components/studio/views/HostView.tsx); [frontend/components/studio/backstage/useSceneSources.ts:62-68](frontend/components/studio/backstage/useSceneSources.ts)
- Screen share: guests publish only if `guestCan.screen` (LiveKit grant) and the UI allows it. Producers have no Share button — [guestPermissions.ts:27-30](backend/src/services/guestPermissions.ts); [StudioControlBar.tsx:335-336](frontend/components/studio/StudioControlBar.tsx)
- Producers can mute a guest's mic or camera remotely (a request the target's client obeys via `host-mute-request`). Nobody can mute the host. HostPresence is mounted only for non-host roles — [moderationHandlers.ts:54-66](backend/src/socket/handlers/moderationHandlers.ts); [frontend/components/studio/HostPresence.tsx:54](frontend/components/studio/HostPresence.tsx); [HostView.tsx:470-477](frontend/components/studio/views/HostView.tsx)

### Inferences
- The producer's camera is published and costs uplink, but nobody subscribes to it outside a talk (`canSee` returns false for `control`). The producer's mic is heard only by the host and other producers. Guests and the stream never hear it unless the producer starts a talk with a guest.
- Private-talk leak (likely bug, needs a runtime check): during a live stream with no recording, the host can start a talk ([stageHandlers.ts:73-76](backend/src/socket/handlers/stageHandlers.ts)). Studio clients stop hearing the host ([routing.ts:56](frontend/lib/studio/routing.ts)). The egress renderer still subscribes to the host's mic because the host is on stage ([useStageRoom.ts:68-71](frontend/lib/stage/useStageRoom.ts), [:80](frontend/lib/stage/useStageRoom.ts)), so viewers hear the "private" talk. A talk where the target is an on-stage guest (talkback) also puts that guest's reply on air, which the routing comment accepts ([routing.ts:15-16](frontend/lib/studio/routing.ts)).
- A backstage guest hears and sees the stage (to time their entry) but is not heard. That matches the StreamYard-style backstage.
- "Unmute" rules are client-enforced. A modified client could unmute anyway.

### Gaps
- Did not inspect `LiveKitManager.publishScreen` or the screen-audio publish path, or how `ParticipantAudioControl` volume and mute map to the host-only audio-settings feature (which appears unused).
- No runtime check that the producer's audio actually reaches the host. The code path suggests it does.

## 3. Sync map: where each piece of shared state lives, how it travels, who gets it, what is lost

### Takeaway
Almost all stage-level state is folded into one `stage-state` snapshot. It is rebuilt from Mongo plus in-memory talks on every change and sent to the whole `studio:<id>` socket room (all roles, guests included). The same snapshot is mirrored into LiveKit room metadata for the egress renderer. Show "moments" travel as LiveKit data messages. Ephemeral things (raise hand, reactions, typing, talks, device reports) are socket-only and not persisted. Live/stream state is not pushed at all: clients poll it every 8 s. The biggest robustness risks are: socket-only reconnects appear never to re-join the studio room (listeners on the wrong object), the Go-live panel forgets its egress IDs on refresh, and a producer-started recording appears not to start the host's own local recording.

### Cited Findings
**Persistent Session fields (Mongo)**
- `stage` (on-stage guests; host implied), `seats.order`, `seats.look` (per-person fit/fx/fy/flip), `live.{setupId, sceneId, pinned}`, `slides`, `show`, `removed`, `guestCan`, `mayUnmute`, `crew`, `recordingActive`, `recordingStartTime`, `activeRecordingId`, `audioOnly`, `programRecording` — [backend/src/models/Session.ts:41-122](backend/src/models/Session.ts), [:316-339](backend/src/models/Session.ts)

**The `stage-state` snapshot**
- Built by `readStageState`: `{hostId, stage, order, looks, producers, talks, scene{setupId,setupName,sceneId,scenes[],active,brand,pending}, guestCan, mayUnmute, show, serverNow}` — [backend/src/services/stageState.ts:46-65](backend/src/services/stageState.ts), [:93-128](backend/src/services/stageState.ts)
- `broadcastStage` emits `stage-state` to `studio:<id>` (every role) and calls `mirrorStageToRoom` — [backend/src/services/stageState.ts:205-210](backend/src/services/stageState.ts)
- The room-metadata mirror is `{v:3, stage, host, order, looks, scene, brand, show, at}`. It carries no talks, guestCan, producers or pending. It fails silently if the LiveKit room does not exist yet, and `syncStageToRoom` re-mirrors right before egress starts — [backend/src/services/stageState.ts:195-203](backend/src/services/stageState.ts); [backend/src/services/livekitServer.ts:21-31](backend/src/services/livekitServer.ts); [livekitController.ts:92](backend/src/controllers/livekitController.ts)
- Triggers that rebroadcast: `stage:set/all-on/swap/look`, `talk:start/end`, `scene:set/publish`, `slide:set`, mute/ask-unmute/guests:set/remove, `leave-studio`, `start-recording`, egress start, any Show action. `join-studio` sends the snapshot to the joiner only and mirrors it — [stageHandlers.ts:49-161](backend/src/socket/handlers/stageHandlers.ts); [moderationHandlers.ts:61-104](backend/src/socket/handlers/moderationHandlers.ts); [participantHandlers.ts:169-170](backend/src/socket/handlers/participantHandlers.ts), [:257-266](backend/src/socket/handlers/participantHandlers.ts); [recordingHandlers.ts:58](backend/src/socket/handlers/recordingHandlers.ts); [livekitController.ts:105-107](backend/src/controllers/livekitController.ts); [backend/src/services/showControl.ts:49-59](backend/src/services/showControl.ts)
- The client holds one copy in `stageStore` (module-level external store) and resets it on leave — [frontend/lib/studio/stageStore.ts:28-44](frontend/lib/studio/stageStore.ts); [ResilientStudioContext.tsx:297-301](frontend/contexts/ResilientStudioContext.tsx)

**Per state item**
| State | Stored | Broadcast | Who receives | Rendered by | Source |
|---|---|---|---|---|---|
| Stage/seat membership, order, looks | `Session.stage`, `seats` | `stage-state` + room metadata | all roles + egress | Host/producer Program, People and preview; guest grid filters to on-stage; egress tiles | [stageState.ts:111-118](backend/src/services/stageState.ts); [useBackstage.tsx:38-42](frontend/components/studio/backstage/useBackstage.tsx); [useStageRoom.ts:67-77](frontend/lib/stage/useStageRoom.ts) |
| Live setup/scene | `Session.live.setupId/sceneId` (falls back to host's default setup) | `stage-state.scene` + metadata `scene` (active only) | all + egress | Host/producer Program and Scenes panel; guests receive it but GuestStudio never renders it; egress | [stageState.ts:98-105](backend/src/services/stageState.ts), [:177-183](backend/src/services/stageState.ts) |
| Pinned edits / Send to air | `Session.live.pinned` while on air (recording or open StreamRun) | `scene.pending` in `stage-state` only | all | StageHeader "Send to air" (host/producer) | [stageState.ts:130-153](backend/src/services/stageState.ts); [StageHeader.tsx:50-55](frontend/components/studio/views/StageHeader.tsx); [HostView.tsx:254](frontend/components/studio/views/HostView.tsx) |
| Slides position | `Session.slides` | written into `scene.active` | all + egress | SlideControls (host/producer Program) | [stageState.ts:161-169](backend/src/services/stageState.ts); [HostView.tsx:269](frontend/components/studio/views/HostView.tsx) |
| Show panel (lower third, countdown, goal, ticker, clean feed) | `Session.show` with `rev` optimistic concurrency | `stage-state.show` + metadata `show`; moments as LiveKit data on topic `show` (not replayed to late joiners) | all + egress | Host/producer Program overlay (`useShowScene`) and egress; guests do not render | [showControl.ts:10-59](backend/src/services/showControl.ts); [HostView.tsx:133-134](frontend/components/studio/views/HostView.tsx); [egress/page.tsx:46](frontend/app/egress/page.tsx) |
| Guest rules | `Session.guestCan`, `mayUnmute` | `stage-state` (+ LiveKit permission for screen) | all | People sidebar card (crew); guest client enforcement (GuestRules) | [guestPermissions.ts:50-67](backend/src/services/guestPermissions.ts) |
| Talks | memory only (`talksBySession`) | `stage-state.talks` | all (not egress) | StageHeader talk chip; GuestBackstage "talking with" | [stageState.ts:71-91](backend/src/services/stageState.ts) |
| Recording | `recordingActive`, `recordingStartTime`, `activeRecordingId` | `recording-started` / `recording-stopped` to room; `recording-state-sync` to joiner / on query | all | Top bar REC + timer; local recorders | [recordingHandlers.ts:14-113](backend/src/socket/handlers/recordingHandlers.ts); [participantHandlers.ts:226-228](backend/src/socket/handlers/participantHandlers.ts) |
| Live/stream | LiveKit egress list + `StreamRun` usage rows | none pushed; clients poll `GET /egress/list` every 8 s (1.5 s right after start) | host/producer detail, guest `{live}` | Top bar Live chip, guest top bar Live | [frontend/hooks/useLiveStatus.ts:7-21](frontend/hooks/useLiveStatus.ts), [:58-64](frontend/hooks/useLiveStatus.ts); [frontend/components/studio/guest/GuestTopBar.tsx:65-85](frontend/components/studio/guest/GuestTopBar.tsx) |
| Chat | `ChatMessage` collection | `chat-message-received` to room; history via `chat-load-messages` | all | ChatSidebar | [chatHandlers.ts:40-67](backend/src/socket/handlers/chatHandlers.ts), [:107-140](backend/src/socket/handlers/chatHandlers.ts) |
| Reactions | not stored | `participant-reaction` to room | all studio roles, not egress | Tile emoji (host & guest hooks) | [mediaStateHandlers.ts:63-77](backend/src/socket/handlers/mediaStateHandlers.ts) |
| Raise hand | not stored (Participant has no hand field written) | `participant-raise-hand-changed` | all | HandQueue in People sidebar | [mediaStateHandlers.ts:48-61](backend/src/socket/handlers/mediaStateHandlers.ts); [ParticipantsSidebar.tsx:110](frontend/components/studio/ParticipantsSidebar.tsx) |
| Cam/mic/screen flags | `Participant` docs | `participant-*-changed` | all | tiles, People list | [mediaStateHandlers.ts:16-105](backend/src/socket/handlers/mediaStateHandlers.ts) |
| Guest device report | not stored (green-room check is stored on crew via REST) | `backstage-status` to `studio:<id>:control` | host + producers | Backstage cards | [stageHandlers.ts:168-172](backend/src/socket/handlers/stageHandlers.ts); [participantHandlers.ts:167-168](backend/src/socket/handlers/participantHandlers.ts); [sessionEntryController.ts:191-211](backend/src/controllers/sessionEntryController.ts) |
| Markers | `Marker` collection | `marker-added/removed` to room | all (UI for crew) | Mark button count | [markerHandlers.ts:18-54](backend/src/socket/handlers/markerHandlers.ts) |
| Studio Mode (next scene) | local React state per tab | none | only that tab | Preview panel | [HostView.tsx:124-126](frontend/components/studio/views/HostView.tsx), [:421-422](frontend/components/studio/views/HostView.tsx) |
| Program/People toggle | local state, default `'program'` | none | per tab | StageHeader | [HostView.tsx:100](frontend/components/studio/views/HostView.tsx) |
| Layout ("looks" aside) | `update-layout` relay only, unused | `layout-changed` | none in practice | — | [mediaStateHandlers.ts:7-14](backend/src/socket/handlers/mediaStateHandlers.ts) |

**Reconnect and refresh behaviour**
- An intentional `leave-studio` pulls you off `stage` and ends your talks. A dropped connection keeps the stage seat — [participantHandlers.ts:257-266](backend/src/socket/handlers/participantHandlers.ts)
- A socket `disconnect` marks the participant reconnecting, emits screen-share-stopped and source-removed, and removes them after 20 s — [participantHandlers.ts:268-332](backend/src/socket/handlers/participantHandlers.ts); [sharedState.ts:21](backend/src/socket/handlers/sharedState.ts)
- Host drop: `host-away` is announced after 5 s. After `HOST_GRACE_SECONDS` the take is stopped and the session ends. Nobody is promoted — [backend/src/services/hostPresence.ts:8-45](backend/src/services/hostPresence.ts), [:71-80](backend/src/services/hostPresence.ts)
- Client auto-rejoin of LiveKit (10 attempts, 1 s → 30 s) re-runs `joinSession` with the camera and mic wanted before the drop. That re-emits `join-studio` and `query-recording-state` — [frontend/hooks/useAutoRejoin.ts:22-60](frontend/hooks/useAutoRejoin.ts); [ResilientStudioContext.tsx:270-293](frontend/contexts/ResilientStudioContext.tsx)
- Socket-only reconnect: the studio listens with `socket.on('reconnect_attempt')` and `socket.on('reconnect')` to re-emit `join-studio` — [ResilientStudioContext.tsx:340-372](frontend/contexts/ResilientStudioContext.tsx). The project uses socket.io-client ^4.8.1 ([frontend/package.json:35](frontend/package.json)). The only `connect` handler re-joins just the `user:<id>` room — [frontend/contexts/SocketContext.tsx:144-152](frontend/contexts/SocketContext.tsx)
- The server has no `connectionStateRecovery` configured (grep found none).
- Go-live panel: `isStreaming` and egress IDs are component state/ref in the tab that started the stream — [frontend/components/studio/modals/LiveStreamPanel.tsx:80](frontend/components/studio/modals/LiveStreamPanel.tsx), [:90-92](frontend/components/studio/modals/LiveStreamPanel.tsx), [:201](frontend/components/studio/modals/LiveStreamPanel.tsx), [:216-226](frontend/components/studio/modals/LiveStreamPanel.tsx)
- Recording trigger: on `recording-started` the hook sets room-recording true, then `if (role === 'host' || !onStageNow()) return` — [frontend/hooks/useGuestRecordingTrigger.ts:160-168](frontend/hooks/useGuestRecordingTrigger.ts). The host's own recorder starts only inside the host's `handleStartRecording` — [useHostSession.ts:282-304](frontend/hooks/useHostSession.ts). A producer's Record only emits `start-recording` — [useHostSession.ts:269-280](frontend/hooks/useHostSession.ts)

### Inferences
- Likely bug: socket.io v4 fires `reconnect`/`reconnect_attempt` on the Manager (`socket.io`), not on the Socket. If so, after a socket-only drop (LiveKit still up) the client never re-emits `join-studio`. The new socket would not be in `studio:<id>` or `:control`, and would miss `stage-state`, chat, recording events and moderation. It would also be treated as no longer present by `presentUserIds` (used by `stage:all-on` and `talk:start`). Needs a runtime check (drop the socket only).
- Likely bug: when a producer starts a take, every on-stage guest records, but the host's own local recorder does not start. The host's REC indicator still lights because `onRecordingStateChange(true)` runs before the early return. A host refresh would fix it, via the `recording-state-sync` path that lets the host through ([useGuestRecordingTrigger.ts:193](frontend/hooks/useGuestRecordingTrigger.ts)). Needs a runtime check.
- Likely gap: after refreshing the tab that went live, the Go-live panel no longer knows the egress IDs, so it shows the setup form rather than Stop. The top bar still says Live (polled). A producer opening the panel has the same problem.
- Show moments are fire-and-forget data messages. Anyone who joins or reconnects mid-moment misses it, which is by design ([showControl.ts:13-14](backend/src/services/showControl.ts)).
- Talks are memory-only and single-node. A backend restart or a second backend instance (Redis adapter is set up in socketService) would lose or split them.
- `stage-state` goes to guests in full: scenes, brand, show, talks, producer IDs. Guests never render most of it, but the data is there.

### Gaps
- Did not read `useStudioParticipantSync` in full (how `participant-*` events merge with LiveKit-derived participants), or `useRecordingModeSync`.
- The Redis adapter's effect on the in-memory maps (`pendingJoinRequests`, `talksBySession`, `absences`) under multiple instances is not verified.

## 4. What each role sees (host, producer, guest, egress renderer, local recording)

### Takeaway
Host and producer share one view. Its stage is either Program (the on-air scene with show overlays, the default) or People (tiles with moderation hover actions), with backstage, scenes, show and sounds panels beside it. The guest view shows only a tile grid of on-stage people (plus a self tile when on stage, or a backstage card), with no scene, branding or show overlays. The egress renders the full composed scene from room metadata. Each on-stage person records their own local tracks. Producers and backstage guests are never recorded.

### Cited Findings
- Host/producer: `programOn = canRun && stageView==='program' && liveScene.active`. `ProgramStage` draws the on-air scene with the Show overlay (`onAirScene`), else `ParticipantGrid` of on-stage people with tile actions. A producer facing an empty stage gets `EmptyStage` — [frontend/components/studio/views/HostView.tsx:199-203](frontend/components/studio/views/HostView.tsx), [:259-303](frontend/components/studio/views/HostView.tsx)
- The StageHeader shows the Program/People toggle (only when a scene is live), "On air · <scene>", the on-stage count, "Send to air", the talk chip, and the producer self chip — [frontend/components/studio/views/StageHeader.tsx:34-64](frontend/components/studio/views/StageHeader.tsx)
- Producer self: small own preview, "Off stage · not recorded", mic level — [frontend/components/studio/views/ProducerSelf.tsx:16-44](frontend/components/studio/views/ProducerSelf.tsx)
- Stream preview panel (host/producer): preview of what the stream draws, seat swap/look, Studio Mode next scene + Transition, scene list — [frontend/components/studio/views/HostView.tsx:407-427](frontend/components/studio/views/HostView.tsx); [frontend/components/stage/StreamPreviewPanel.tsx:16-45](frontend/components/stage/StreamPreviewPanel.tsx)
- The producer's Program and preview get `sceneSources.streams`. Capture is enabled only for the host, and call clients never subscribe to `src:` tracks — [HostView.tsx:131](frontend/components/studio/views/HostView.tsx), [:274](frontend/components/studio/views/HostView.tsx); [LiveKitManager.ts:422-423](frontend/lib/streaming/LiveKitManager.ts)
- Guest: `ParticipantGrid` of `backstage.onStage` plus a self tile when on stage. "Nobody is on stage yet" when empty. `GuestBackstage` overlay when backstage. Top bar with REC (only when this guest is on stage and recording) and Live — [frontend/components/studio/guest/GuestStudio.tsx:89](frontend/components/studio/guest/GuestStudio.tsx), [:134-166](frontend/components/studio/guest/GuestStudio.tsx), [:100](frontend/components/studio/guest/GuestStudio.tsx)
- Egress: SceneRenderer with tiles from metadata `order`, the first sharer's screen, the scene, show overlays and brand. Sound comes from on-stage mics, screen audio and scene sounds. It logs `START_RECORDING` after two frames — [frontend/app/egress/page.tsx:42-70](frontend/app/egress/page.tsx)
- Program recording (optional `recordProgram`, off for audio-only) uses the same egress template (`layout:'stage'`, `customBaseUrl`) to a file — [backend/src/services/programRecording.ts:31-50](backend/src/services/programRecording.ts), [:78-80](backend/src/services/programRecording.ts)
- Local recording per person: only people on stage are recorded ("backstage guests and producers never are"). Guests and other non-host roles record with `withScreen:true`. Being brought on or sent backstage mid-take starts or stops the person's recorder — [frontend/hooks/useGuestRecordingTrigger.ts:101](frontend/hooks/useGuestRecordingTrigger.ts), [:134-138](frontend/hooks/useGuestRecordingTrigger.ts), [:220-236](frontend/hooks/useGuestRecordingTrigger.ts)
- The host records with `withScreen:false` (camera + mic, or mic only in audio-only mode) — [frontend/hooks/useHostSession.ts:286-289](frontend/hooks/useHostSession.ts)
- Producers never record: `producerRecording` only emits start/stop — [useHostSession.ts:268-280](frontend/hooks/useHostSession.ts)

### Inferences
- Guests cannot see the composed show (lower thirds, branding, scene layout), even though `stage-state` carries it. StreamYard and Riverside also show guests a plain view, so this may be intended, but it means a guest cannot tell how they are framed on air.
- A producer's Program view lacks the host's scene-source pictures (extra cameras, screen layers), so a producer may watch an incomplete Program. Inference from the cited lines; not verified visually.
- The host's own screen share appears not to go into the host's local recording (`withScreen:false`), while guests' screens do.

### Gaps
- Did not open `ProgramStage`, `SceneRenderer` or `ParticipantGrid` to confirm how a missing participant or missing source tile renders.
- Did not open `pickTakeStreams` (lib/recording/takeStreams.ts) to confirm track selection.

## 5. Identity: auth storage, several roles in one browser profile, auto-rejoin

### Takeaway
Auth is a JWT stored in `localStorage.token` and mirrored in a readable `accessToken` cookie (plus server-set cookies). Both socket and LiveKit identity derive from it, and LiveKit identity is the Cue userId. One browser profile is therefore one identity. Testing host + guest + producer in one profile is not possible without overwriting the token, and two tabs as the same user give a duplicate LiveKit identity. Auto-rejoin exists for LiveKit. For the socket it relies on listeners that likely never fire.

### Cited Findings
- `rememberToken` writes `localStorage.token` and `document.cookie accessToken=…` (30 days) and dispatches `auth-token-changed` (same tab only) — [frontend/lib/auth/rememberToken.ts:8-14](frontend/lib/auth/rememberToken.ts)
- The socket handshake uses `localStorage.token`, falling back to the `accessToken` cookie. On `auth-token-changed` to a different user, the socket disconnects and reconnects as the new user — [frontend/contexts/SocketContext.tsx:41-51](frontend/contexts/SocketContext.tsx), [:129-182](frontend/contexts/SocketContext.tsx)
- The server takes the socket user from the handshake token, else the cookie, and checks `tokenVersion` — [backend/src/services/socketService.ts:40-58](backend/src/services/socketService.ts)
- LiveKit token: identity is always the caller's userId. The requested identity is ignored — [backend/src/controllers/livekitController.ts:24-36](backend/src/controllers/livekitController.ts)
- The studio page fetch sends both cookies and `Authorization: Bearer localStorage.token` — [frontend/app/studio/[sessionId]/page.tsx:69-76](frontend/app/studio/[sessionId]/page.tsx)
- A signed-in visitor opening any join link sees only "Continue as <name>". Account-free guests are created only when signed out — [frontend/app/join/[token]/page.tsx:144-170](frontend/app/join/[token]/page.tsx); [sessionEntryController.ts:151-166](backend/src/controllers/sessionEntryController.ts)
- When the owner opens their own guest link, `addToCrew` returns `host` (an existing host keeps the role) — [sessionEntryController.ts:46-48](backend/src/controllers/sessionEntryController.ts)
- A guest who comes back from another device or after clearing storage gets a new guest user. The backstage strip de-duplicates by name for that reason — [frontend/components/studio/backstage/BackstageStrip.tsx:58-65](frontend/components/studio/backstage/BackstageStrip.tsx)
- `join-studio` cancels a pending disconnect timeout for the same userId (rejoin) and re-adds the participant — [participantHandlers.ts:146-165](backend/src/socket/handlers/participantHandlers.ts)
- Green-room bypass on refresh is per tab (`sessionStorage`) — [frontend/app/studio/[sessionId]/page.tsx:28-30](frontend/app/studio/[sessionId]/page.tsx)
- LiveKit token refresh on long reconnects, and the room's own retry policy (15 tries, up to 30 s) — [LiveKitManager.ts:144-145](frontend/lib/streaming/LiveKitManager.ts), [:166-173](frontend/lib/streaming/LiveKitManager.ts), [:188-199](frontend/lib/streaming/LiveKitManager.ts)

### Inferences
- Two tabs in one profile always share one identity. Opening the guest link while signed in as host just re-enters as host. The second tab joins LiveKit with the same identity, and LiveKit's default duplicate-identity handling disconnects the earlier participant (LiveKit behaviour, not verified here). Both tabs then fight through `useAutoRejoin`.
- Signing out and joining as a guest in tab B overwrites `localStorage.token` and the cookie for the whole profile. Tab A keeps its live socket (the `auth-token-changed` event is same-tab only), but its next REST call, socket reconnect or LiveKit token fetch runs as the guest. Its role then silently changes or it gets 403. Realistic multi-role testing needs separate browser profiles or incognito windows.
- Stage seats are keyed by userId, so a guest who returns as a new guest identity lands backstage. Their old identity stays in `Session.stage`, since only `leave-studio` pulls it ([participantHandlers.ts:257-263](backend/src/socket/handlers/participantHandlers.ts)), but is filtered out of rendering because nobody with that identity is present ([useStageRoom.ts:73](frontend/lib/stage/useStageRoom.ts)).
- The socket-only reconnect concern from section 3 belongs here too: auto-rejoin covers LiveKit drops well, socket drops likely not.

### Gaps
- Did not verify LiveKit server config for duplicate identity.
- Did not read UserProfileContext or the sign-out flow to see whether sign-out clears `localStorage.token` and the cookie in every tab.

## 6. Where scenes come in: setups, live scene at go-live, switching, Studio Mode, recording-only sessions

### Takeaway
Scenes belong to the host's Setups. A session always has a live scene: `Session.live` if set, else the host's default setup's first scene. So the Program view and the egress always draw a scene when the host has any setup. Scene choice happens via `?setup=` on arrival, the Go-live preflight's scene picker, the Scenes panel or hotkeys. Studio Mode is local to one tab. For recording-only sessions, scenes affect only the optional program recording and the Program monitor. Per-person local recordings ignore scenes, but going "on air" (recording) still pins the scene and enables Send to air.

### Cited Findings
- Live setup resolution: `Session.live.setupId` (owned by host), else the host's `isDefault` setup. No scenes means `scene:null` — [backend/src/services/stageState.ts:177-183](backend/src/services/stageState.ts), [:98-101](backend/src/services/stageState.ts)
- `scene:set` validates that the scene belongs to the named (or current, or default) host setup, then sets `live:{setupId,sceneId}` (which also clears `pinned`) — [backend/src/socket/handlers/stageHandlers.ts:139-153](backend/src/socket/handlers/stageHandlers.ts)
- Arrival: `?setup=<id>` (from Home or Setups "Go live") makes the host emit `scene:set` to that setup's first scene. `?golive=1` opens the Go-live dialog. Host only — [frontend/components/studio/backstage/useGoLiveRequest.ts:7-38](frontend/components/studio/backstage/useGoLiveRequest.ts)
- Go-live preflight (`GoLiveChecks`) lists scenes and emits `scene:set` on pick. The setup picker in the panel fills destinations only — [frontend/components/studio/views/HostView.tsx:454-459](frontend/components/studio/views/HostView.tsx); [frontend/components/studio/modals/GoLiveChecks.tsx:76-106](frontend/components/studio/modals/GoLiveChecks.tsx); [LiveStreamPanel.tsx:139-157](frontend/components/studio/modals/LiveStreamPanel.tsx)
- Scene switching: scene list click or hotkey. In Studio Mode a pick goes to "next", and Transition emits `scene:set` — [frontend/components/stage/SceneStrip.tsx:23-41](frontend/components/stage/SceneStrip.tsx), [:73-91](frontend/components/stage/SceneStrip.tsx); [HostView.tsx:421-422](frontend/components/studio/views/HostView.tsx)
- On-air pinning: when `recordingActive` or a StreamRun is open, the scene viewers see is pinned. Editor edits set `pending`, and `scene:publish` clears the pin. Off air, edits show at once — [backend/src/services/stageState.ts:130-153](backend/src/services/stageState.ts)
- A holding-scene reminder shows while live — [frontend/components/studio/StudioTopBar.tsx:136](frontend/components/studio/StudioTopBar.tsx); [HostView.tsx:230](frontend/components/studio/views/HostView.tsx)
- Program recording (the finished show, composited by the egress template) is the only recording that uses scenes. It is off unless `recordProgram`, and off for audio-only — [backend/src/services/programRecording.ts:78-80](backend/src/services/programRecording.ts); [backend/src/models/Session.ts:49-56](backend/src/models/Session.ts)
- Scene sources (scene layers that use extra devices) are captured only on the host's machine while the host is on stage — [HostView.tsx:131](frontend/components/studio/views/HostView.tsx)

### Inferences
- For a recording-only session without program recording, the scene system is just a monitor: the Program view is the default stage ([HostView.tsx:100](frontend/components/studio/views/HostView.tsx)), but per-person tapes are raw camera, mic and (guest) screen. The pin/"Send to air" prompt still appears during a take, which can confuse when nothing composite is being made.
- Studio Mode and the next-scene choice are not shared between host and producer tabs, so two operators cannot coordinate a staged transition.
- Because the host's default setup applies automatically, a host who never picked a scene still goes out with the default setup's first scene.

### Gaps
- Did not read Setup model or editor code (how `isDefault` is set, or what a brand-new account's default setup looks like).
- Did not verify whether `GoLiveChecks` forces a scene choice before Go live or only offers one.
