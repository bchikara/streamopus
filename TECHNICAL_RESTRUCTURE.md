# StreamOpus — Technical Restructure Plan
**Author:** Claude (based on full codebase audit)  
**Date:** 2026-05-17  
**Status:** Living document — update as work progresses  

---

## What This Document Is

A complete, honest audit of every technical problem in the current codebase, why each one exists, and the exact plan to fix it. Written so any developer can pick up any section and start working without needing to ask questions.

This is not aspirational. Every problem listed was found by reading the actual code.

---

## Table of Contents

1. [Current State — The Numbers](#1-current-state)
2. [Problem 1 — Three WebRTC Systems](#2-problem-1-three-webrtc-systems)
3. [Problem 2 — GraphQL Misuse](#3-problem-2-graphql-misuse)
4. [Problem 3 — Recording Bugs](#4-problem-3-recording-bugs)
5. [Problem 4 — Fat Contexts](#5-problem-4-fat-contexts)
6. [Problem 5 — Backend Duplication](#6-problem-5-backend-duplication)
7. [The New Tech Stack](#7-the-new-tech-stack)
8. [Migration Plan — Week by Week](#8-migration-plan)
9. [What I Need From You](#9-what-i-need-from-you)

---

## 1. Current State

### Frontend — Line Counts (the problem made visible)

| File | Lines | Should Be |
|------|-------|-----------|
| `contexts/ResilientStudioContext.tsx` | 3,228 | ~400 |
| `contexts/RecordingContext.tsx` | 1,936 | ~600 |
| `lib/streaming/WebRTCStreamManager.ts` | 1,326 | deleted |
| `lib/upload/UploadQueueManager.ts` | 1,153 | ~400 |
| `lib/connection/` (9 files) | 2,730 | deleted |
| `lib/streaming/` (7 files) | 2,900 | ~200 (LiveKit only) |
| `lib/webrtc/` (2 files) | 598 | deleted |
| `lib/recording/` (9 files) | 2,853 | ~1,200 (6 files) |

**Total frontend lib + contexts: ~20,000 lines**  
**After restructure: ~8,000 lines — same features**

### Backend — Line Counts

| File | Lines | Should Be |
|------|-------|-----------|
| `socket/studioSignaling.ts` | 1,893 | ~800 |
| `graphql/resolvers/projectResolvers.ts` | 1,862 | ~400 |
| `graphql/resolvers/sessionResolvers.ts` | 976 | deleted (move to REST) |
| `graphql/resolvers/userResolvers.ts` | 845 | ~200 |
| `services/recordingProcessorService.ts` | 1,004 | ~600 |

---

## 2. Problem 1 — Three WebRTC Systems

### What Exists

```
lib/streaming/
  WebRTCStreamManager.ts      (1326 lines) ← "main" WebRTC manager
  MultiStreamManager.ts       (629 lines)  ← also manages streams
  WebRTCReconnectionManager.ts             ← reconnection logic
  AdaptiveQualityManager.ts               ← quality switching
  StatsCollector.ts                        ← connection stats
  RTMPStreamManager.ts                     ← RTMP output
  PublishingGuard.ts                       ← publish protection

lib/connection/
  ConnectionManager.ts        (436 lines)  ← another connection system
  ConnectionStateManager.ts   (262 lines)  ← another state manager
  ICEManager.ts               (291 lines)  ← manual ICE handling
  ReconnectionEngine.ts       (298 lines)  ← another reconnection system
  HealthMonitor.ts            (460 lines)  ← another health monitor
  StabilityTracker.ts         (437 lines)  ← another stability tracker
  StateMachine.ts             (333 lines)  ← another state machine
  types.ts                    (174 lines)

lib/webrtc/
  PeerConnection.ts           (298 lines)  ← yet another peer connection
  StudioManager.ts            (298 lines)  ← yet another studio manager
```

**14 files, ~4,200 lines — all doing WebRTC.**

### Why It Happened

Each time something broke, a new layer was added on top instead of fixing the root. The `lib/connection/` folder was created to fix issues in `lib/streaming/`. The `lib/webrtc/` folder was created to fix issues in `lib/connection/`. The problem compounded.

### Why It Matters

- `ResilientStudioContext.tsx` is 3,228 lines because it has to coordinate all three systems
- Reconnection has 3 separate implementations that can conflict
- Every bug fix risks breaking the other two systems
- MediaMTX proxy routes add another failure point
- ICE candidate handling is manual — browsers handle this better natively

### The Fix — LiveKit

LiveKit replaces ALL 14 files with one SDK import.

**What LiveKit handles automatically:**
- ICE candidate negotiation
- STUN/TURN server selection  
- Reconnection with exponential backoff
- Adaptive quality (HD → SD → LD → Audio-only)
- Real-time stats (RTT, packet loss, jitter)
- Screen sharing
- Participant management
- Room state synchronization
- Data channels (replaces Socket.io for in-room messages)
- Mobile SDKs (React Native, Swift, Kotlin, Flutter)

**Self-hosted — free:**
```bash
docker run --rm \
  -p 7880:7880 \
  -p 7881:7881 \
  -p 7882:7882/udp \
  livekit/livekit-server --dev
```

**What your code becomes:**
```typescript
// Before: 4,200 lines across 14 files
// After: ~50 lines

import { Room, RoomEvent, Track } from 'livekit-client'

const room = new Room({
  adaptiveStream: true,      // replaces AdaptiveQualityManager
  dynacast: true,            // simulcast — multiple quality levels
  reconnectPolicy: { ... },  // replaces ReconnectionEngine
})

await room.connect(LIVEKIT_URL, token)
await room.localParticipant.setCameraEnabled(true)
await room.localParticipant.setMicrophoneEnabled(true)
await room.localParticipant.setScreenShareEnabled(true)

// Participant events
room.on(RoomEvent.ParticipantConnected, (participant) => { ... })
room.on(RoomEvent.ParticipantDisconnected, (participant) => { ... })
room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => { ... })

// Stats — built in
const stats = room.localParticipant.getTrackPublication(Track.Source.Camera)
```

**Files to delete after LiveKit migration:**
```
DELETE:
  lib/connection/          (all 9 files)
  lib/webrtc/              (both files)
  lib/streaming/WebRTCStreamManager.ts
  lib/streaming/WebRTCReconnectionManager.ts
  lib/streaming/MultiStreamManager.ts
  lib/streaming/AdaptiveQualityManager.ts
  lib/streaming/StatsCollector.ts
  lib/streaming/PublishingGuard.ts
  backend/routes/mediamtxProxyRoutes.ts
  backend/services/StreamRelayService.ts
  backend/services/streamService.ts (most of it)
  mediamtx.yml
  mediamtx.log

KEEP:
  lib/streaming/RTMPStreamManager.ts (needs rewrite to use LiveKit Egress)
```

**Backend token endpoint needed (new — ~30 lines):**
```typescript
// POST /api/livekit/token
router.post('/token', protect, async (req, res) => {
  const { roomName, participantName } = req.body
  const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity: req.user.userId,
    name: participantName,
  })
  token.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true })
  res.json({ token: token.toJwt() })
})
```

---

## 3. Problem 2 — GraphQL Misuse

### The Rule

**GraphQL is right for:** Complex nested reads where client chooses what fields to fetch.  
**GraphQL is wrong for:** Simple CRUD, actions, file uploads, auth.

### Current Misuse Map

| Operation | Currently | Should Be | Why |
|-----------|-----------|-----------|-----|
| `createSession` | GraphQL mutation | `POST /api/sessions` | Simple create, no nesting |
| `updateSession` | GraphQL mutation | `PUT /api/sessions/:id` | Simple update |
| `deleteSession` | GraphQL mutation | `DELETE /api/sessions/:id` | Simple delete |
| `sendInvite` | GraphQL mutation | `POST /api/sessions/:id/invite` | Action, not data |
| `me` | GraphQL query | `GET /api/auth/me` | No nesting needed |
| `login/register` | REST ✅ | REST ✅ | Correct |
| `createStudioRecording` | GraphQL mutation | `POST /api/recordings` | Simple create |
| `finalizeRecording` | GraphQL mutation | `POST /api/recordings/:id/finalize` | Action |
| `uploadFile` | GraphQL mutation | `POST /api/upload` | Files must be REST |
| `getProjects` | GraphQL query ✅ | GraphQL query ✅ | Has nested recordings/tracks |
| `getProject` | GraphQL query ✅ | GraphQL query ✅ | Has nested data |
| `transcripts` | GraphQL query ✅ | GraphQL query ✅ | Has nested speakers |

### Sessions — Double Handling (The Specific Bug)

Sessions are currently handled in BOTH:
- `backend/routes/sessionRoutes.ts` (REST — CRUD)
- `backend/graphql/resolvers/sessionResolvers.ts` (GraphQL — same CRUD)

Both exist. Frontend uses GraphQL. REST routes are dead code sitting there.  
`sessionResolvers.ts` is 976 lines and can be replaced with ~100 lines of REST.

### The Fix

**Delete from GraphQL (move to REST):**
```
sessionResolvers.ts         → sessionRoutes.ts (already exists, extend it)
userResolvers.ts (mutations) → authRoutes.ts / userRoutes.ts
uploadResolvers.ts           → uploadRoutes.ts (already exists)
chunkResolvers.ts            → chunkUploadController.ts (already exists)
```

**Keep in GraphQL:**
```
projectResolvers.ts    ← keep (nested recordings + tracks + transcripts)
transcriptResolvers.ts ← keep (nested speakers + translations)
backgroundResolvers.ts ← keep (fine where it is)
```

**Frontend change — replace Apollo calls with fetch:**
```typescript
// Before (GraphQL for simple CRUD)
const [createSessionMutation] = useMutation(CREATE_SESSION)
await createSessionMutation({ variables: { input } })

// After (REST — 3 lines, no Apollo dependency)
const session = await fetch('/api/sessions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(input),
  credentials: 'include',
}).then(r => r.json())
```

**Remove Apollo Client from these contexts:**
```
RecordingContext.tsx     ← uses Apollo for createStudioRecording, finalizeRecording
SessionContext.tsx       ← uses Apollo for all session operations
UserProfileContext.tsx   ← uses Apollo for me query
```

Apollo Client can stay for project/transcript queries. Remove it everywhere else.

---

## 4. Problem 3 — Recording Bugs

These are bugs found by reading the actual code. Not theoretical.

---

### Bug 1 — replaceStream() Creates Silent Gap

**File:** `lib/recording/LocalRecorder.ts:283`  
**What it does:**
```typescript
this.mediaRecorder.stop()           // stop old recorder
this.mediaRecorder = new MediaRecorder(newStream, options)  // new recorder
this.mediaRecorder.start(10000)     // start new recorder
```
**The problem:**  
`stop()` fires the last `ondataavailable` event asynchronously. The new recorder starts before the old one finishes. There is always a gap (50-200ms) in the recording at every reconnection point. On backend FFmpeg stitching, this gap is either silent audio or a frozen frame.

**Fix:**
```typescript
async replaceStream(newStream: MediaStream): Promise<void> {
  // 1. Request final chunk from old recorder
  this.mediaRecorder.requestData()
  // 2. Wait for ondataavailable to fire
  await new Promise<void>(resolve => {
    const originalHandler = this.mediaRecorder.ondataavailable
    this.mediaRecorder.ondataavailable = (e) => {
      originalHandler?.(e)
      resolve()
    }
  })
  // 3. Now stop cleanly
  this.mediaRecorder.stop()
  await this.stopPromise
  // 4. Start new recorder — no gap
  this.stream = newStream
  this.mediaRecorder = new MediaRecorder(newStream, this.getRecorderOptions())
  this.attachEventHandlers()
  this.mediaRecorder.start(10000)
}
```

---

### Bug 2 — 10-Second Chunk Timing is Unreliable

**File:** `lib/recording/LocalRecorder.ts:175`  
```typescript
this.mediaRecorder.start(10000) // "10 seconds"
```
**The problem:**  
`timeslice` is a hint, not a guarantee. Chrome fires at 8-12s. Safari fires erratically. Firefox is close but not exact. Your backend assumes exactly 10s per chunk for timing calculations. This breaks:
- Waveform alignment (samples don't match chunk boundaries)
- Late-joiner offset calculations
- Multi-participant sync in stitching

**Fix:**  
Record continuously (no timeslice). Flush manually every 10 seconds:
```typescript
this.mediaRecorder.start() // no timeslice — continuous recording

this.chunkInterval = setInterval(() => {
  if (this.mediaRecorder.state === 'recording') {
    this.mediaRecorder.requestData() // manual flush — exact timing
    this.lastFlushTime = Date.now()
  }
}, 10000)
```
Now you control exactly when chunks are created. Timing is reliable.

---

### Bug 3 — WebM Fragmented Chunks Break FFmpeg Concat

**File:** `backend/services/recordingProcessorService.ts:285`  
The backend logs it itself:
```
⚠️ Using concat protocol for MediaRecorder fragmented WebM chunks
```
**The problem:**  
MediaRecorder produces fragmented WebM. Fragmented WebM chunks have incomplete headers — they reference data from previous chunks. FFmpeg concat reads them sequentially and works most of the time, but fails when:
- A chunk is missing (upload failure)
- A chunk arrived out of order
- Browser version changes header format
- Recording was paused mid-chunk

**Fix — Option A (preferred):** Switch to MP4 on Chrome (supported since Chrome 130):
```typescript
const videoTypes = [
  'video/mp4',                        // Chrome 130+ — self-contained chunks
  'video/webm;codecs=vp9,opus',       // fallback
  'video/webm',
]
```
MP4 chunks are self-contained. Each one plays independently. No concat issues.

**Fix — Option B:** Use multipart upload (single file, no stitching):
```
MediaRecorder (continuous) → single large Blob → multipart upload to R2 → FFmpeg remux
```
No concat needed at all. FFmpeg only transcodes, not concatenates.
Your `r2MultipartService.ts` already exists — use it as the primary path.

---

### Bug 4 — Waveform Disabled for Video Streams

**File:** `lib/recording/LocalRecorder.ts:1019`
```typescript
enableWaveform: false, // ❌ Disabled: Web Audio API can't decode video containers
```
**The problem:**  
You disabled waveform generation for camera/screen streams because Web Audio API can't process video blobs directly. But you can extract the audio track and process that:

**Fix:**
```typescript
// Don't process the video blob
// Process the audio TRACK from the stream directly
const audioTrack = this.stream.getAudioTracks()[0]
if (audioTrack) {
  const audioOnlyStream = new MediaStream([audioTrack])
  // Web Audio API works fine on audio-only MediaStream
  this.waveformGenerator = new StreamWaveformGenerator(10, 10000)
  await this.waveformGenerator.start(audioOnlyStream) // ← audio only
}
```
Waveform now works for all stream types.

---

### Bug 5 — pendingChunkPromises Memory Leak

**File:** `lib/recording/LocalRecorder.ts:379`
```typescript
const chunkPromise = this.onChunk(chunk)
this.pendingChunkPromises.push(chunkPromise)  // never cleaned during recording
```
**The problem:**  
`pendingChunkPromises` grows forever during recording. Only cleaned in `onstop`. A 2-hour session at 10s chunks = 720 chunks = 720 accumulated Promise references. On mobile or low-RAM devices, this causes GC pressure and eventually crashes the tab during long recordings.

**Fix:**
```typescript
this.mediaRecorder.ondataavailable = async (event) => {
  if (!event.data || event.data.size === 0) return

  const chunk = this.buildChunk(event.data)
  
  // Run and immediately remove resolved promises
  const promise = this.onChunk(chunk).finally(() => {
    this.pendingChunkPromises = this.pendingChunkPromises.filter(p => p !== promise)
  })
  this.pendingChunkPromises.push(promise)
  this.chunkIndex++
}
```

---

### Bug 6 — waitForRecordingUploads Breaks in Background Tab

**File:** `lib/upload/UploadQueueManager.ts`  
**The problem:**  
`processQueue()` is driven by a `setInterval`. When the user switches to a different browser tab, Chrome/Safari throttle `setInterval` to fire at most once per minute. `waitForRecordingUploads` checks every 2 seconds — but the queue never processes because the interval is throttled.

User switches tabs after stopping recording → upload queue freezes → `waitForRecordingUploads` waits forever → "finishing recording..." spinner never resolves.

**Fix — use Web Worker for upload queue:**
```typescript
// upload.worker.ts — runs in separate thread, never throttled by browser
// Even when main tab is in background, worker continues uploading
// Pass chunks via postMessage, receive completion events back
```
Web Workers are never throttled by the browser, even when the tab is in background.

**Interim fix (no worker):**
```typescript
// Use Page Visibility API to detect background/foreground
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    this.processQueue() // force process when tab becomes visible
  }
})
```

---

### Bug 7 — Project Linking Silently Fails

**File:** `contexts/RecordingContext.tsx:1297`
```typescript
if (projectId) {
  // finalize recording
} else {
  // ⚠️ show toast "recording saved locally only"
  // recording is NOT saved to cloud
  // user has no idea unless they read the toast
}
```
**The problem:**  
If project linking fails (two fallback methods both fail), the recording is saved locally only. The user gets one toast notification. If they miss it, they never know their recording isn't in the cloud. After closing the browser, it's gone.

**Fix:**
1. Never silently swallow this failure
2. Show a persistent blocking modal (not a toast) when finalization fails
3. Store failed finalizations in localStorage — retry on next app load
4. Email the user: "Your recording from [session] failed to save to cloud. Open StreamOpus to recover it."

---

### Bug 8 — Chunk Stabilization on Backend is Guesswork

**File:** `backend/queues/finalizeRecordingQueue.ts`  
**The problem:**  
Backend waits for chunk count to "stabilize" (stop growing for X seconds) before starting stitching. But:
- Slow network: chunks still uploading when stabilization triggers → stitching starts with incomplete data → recording cut short
- Fast network: stabilization happens too quickly on small recordings → works fine
- The threshold is a magic number tuned for average conditions

**Fix:**  
Frontend explicitly tells backend when upload is complete:
```typescript
// Frontend knows exactly how many chunks it created
// After all chunks uploaded → explicit signal to backend
await fetch(`/api/recordings/${recordingId}/upload-complete`, {
  method: 'POST',
  body: JSON.stringify({ totalChunks: finalRecording.chunkIds.length }),
})
// Backend only starts stitching after receiving this signal
// No more guessing
```

---

### Bug 9 — MAX_QUEUE_SIZE = 50 Silently Drops Chunks

**File:** `lib/upload/UploadQueueManager.ts:6`
```typescript
const MAX_QUEUE_SIZE = 50
```
**The problem:**  
If upload is slow and recording is fast, queue fills to 50 and new chunks are dropped. These chunks are lost permanently — no retry, no error, no notification. Recording continues. User doesn't know.

**Fix:**
```typescript
// Never drop chunks — apply backpressure instead
if (this.uploadQueue.length >= MAX_QUEUE_SIZE) {
  // Don't drop — pause recording instead
  this.onQueueFull?.() // trigger recording pause
  // Resume recording when queue drains below threshold
}
```

---

## 5. Problem 4 — Fat Contexts

### The Problem

```
ResilientStudioContext.tsx = 3,228 lines
Responsibilities:
  1. WebRTC connection management
  2. Participant state (who is in the room)
  3. Media control (camera, mic, screen share)
  4. Recording triggers (start, stop signals)
  5. Socket event handling (30+ event types)
  6. Layout management
  7. Audio settings sync
  8. Reaction/emoji handling
  9. Join request approval
  10. Host migration logic
```

One context, 10 responsibilities. Every bug fix risks breaking all 10.

### The Fix — Split Into 4 Contexts

```
contexts/
  studio/
    ParticipantContext.tsx    (~300 lines)
      - Who is in the room
      - Participant state (camera on/off, mic on/off, hand raised)
      - Join/leave events from socket
      - Host migration

    MediaContext.tsx          (~400 lines)
      - Local camera stream
      - Local mic stream
      - Screen share stream
      - Device selection
      - LiveKit track publishing

    SignalingContext.tsx       (~300 lines)
      - Socket connection
      - All socket.on / socket.emit
      - Room-level events (layout, reactions, audio settings)

    RecordingContext.tsx       (~600 lines — already exists, just trim it)
      - Recording state machine
      - Local recorder management
      - Upload coordination
      - Crash recovery
```

**Rule for each context:**  
If you can't explain what it does in one sentence, it's doing too much.

---

## 6. Problem 5 — Backend Duplication

### Duplicate Session Handling

Sessions are fully implemented in BOTH:
- `routes/sessionRoutes.ts` — REST (CRUD, works)
- `graphql/resolvers/sessionResolvers.ts` — GraphQL (same CRUD, 976 lines)

Frontend uses GraphQL. REST routes are dead code.

**Fix:** Delete `sessionResolvers.ts`. Frontend calls REST directly.
`sessionRoutes.ts` already has all 5 CRUD operations — just add missing fields.

### studioSignaling.ts is 1,893 Lines

One file handling every real-time event in the entire platform. Same problem as `ResilientStudioContext` — too many responsibilities.

**Fix — split by domain:**
```
socket/
  handlers/
    participantHandlers.ts   (join, leave, reconnect, promote)
    recordingHandlers.ts     (start, stop, state sync)
    mediaHandlers.ts         (camera, mic, screen share state)
    chatHandlers.ts          (messages, typing, delete)
    sessionHandlers.ts       (start session, end session, layout)
  studioSignaling.ts        (index — just wires up handlers)
```

### r2MultipartService vs r2DirectUploadService vs storageService

Three services for uploading to R2. No clear rule for which to use when.

**Fix — one service, clear API:**
```typescript
// services/r2Service.ts
class R2Service {
  uploadChunk(...)         // for recording chunks (<25MB)
  uploadMultipart(...)     // for large files (>25MB)
  getPresignedUrl(...)     // for direct client uploads
  deleteFile(...)
}
// Delete r2DirectUploadService.ts and storageService.ts
// Keep r2MultipartService.ts, rename to r2Service.ts
```

---

## 7. The New Tech Stack

### What Changes

| Current | Replace With | Why |
|---------|-------------|-----|
| MediaMTX + 14 custom WebRTC files | LiveKit | Handles everything, battle-tested |
| GraphQL for CRUD operations | REST (already have routes) | Simpler, less code |
| WebM fragmented chunks | MP4 chunks or single-file multipart | Clean stitching |
| MediaRecorder on main thread | MediaRecorder in Web Worker | Tab backgrounding doesn't stop recording |
| `timeslice` chunk timing | Manual `requestData()` | Exact timing |
| Apollo Client everywhere | Apollo only for project/transcript queries | Less complexity |

### What Stays

| Technology | Keep | Why |
|------------|------|-----|
| MongoDB + Mongoose | ✅ | Right data shape |
| Redis + BullMQ | ✅ | Right for queues and caching |
| Cloudflare R2 | ✅ | Right for storage |
| Socket.io | ✅ | Right for signaling |
| Faster-Whisper | ✅ | Best local transcription |
| Coqui TTS | ✅ | Best free TTS |
| Next.js 15 | ✅ | Right for frontend |
| Node.js + Express | ✅ | Right for backend |
| Tailwind + Framer Motion | ✅ | Good UI foundation |

### New Additions

| Addition | Purpose |
|----------|---------|
| LiveKit Server SDK | Replace MediaMTX + all WebRTC code |
| LiveKit Client SDK | Replace 14 WebRTC files |
| Web Worker (recording) | Move MediaRecorder off main thread |
| mp4box.js (optional) | Better chunk format than WebM |

---

## 8. Migration Plan — Week by Week

### Week 1 — Kill the Recording Bugs (No New Features)

**Goal:** Stop data loss. Fix the bugs that lose recordings.

**Day 1-2:**
- [ ] Fix Bug 5 — pendingChunkPromises memory leak (`LocalRecorder.ts:379`)
- [ ] Fix Bug 2 — switch from `timeslice` to manual `requestData()` (`LocalRecorder.ts:175`)
- [ ] Fix Bug 4 — enable waveform for video streams (extract audio track)

**Day 3-4:**
- [ ] Fix Bug 6 — background tab upload freeze (Page Visibility API interim fix)
- [ ] Fix Bug 8 — explicit upload-complete signal from frontend to backend
- [ ] Fix Bug 9 — never drop chunks, apply backpressure instead

**Day 5:**
- [ ] Fix Bug 7 — persistent failure modal + localStorage retry for failed finalizations
- [ ] Fix Bug 1 — requestData() before stop in replaceStream()

**Tests after Week 1:**
- Record 30 minutes, switch tabs, verify upload completes
- Disconnect WiFi mid-recording, reconnect, verify no gap
- Record with camera + screen simultaneously, verify both files are correct

---

### Week 2 — WebRTC Migration to LiveKit

**Goal:** Delete 4,200 lines of custom WebRTC code.

**Day 1:**
- [ ] Spin up LiveKit server (Docker, self-hosted)
- [ ] Add backend `/api/livekit/token` endpoint
- [ ] Install `livekit-client` on frontend
- [ ] Install `livekit-server-sdk` on backend

**Day 2-3:**
- [ ] Build `lib/livekit/LiveKitManager.ts` (~200 lines)
  - Room connect/disconnect
  - Camera/mic/screen enable/disable
  - Participant events → existing handler functions
  - Data channel → replace in-room Socket.io messages
- [ ] Wire `LiveKitManager` into `ResilientStudioContext` (temporarily)
- [ ] Test basic join/leave/video/audio with 2 participants

**Day 4:**
- [ ] Remove `lib/streaming/WebRTCStreamManager.ts`
- [ ] Remove `lib/streaming/MultiStreamManager.ts`
- [ ] Remove `lib/streaming/WebRTCReconnectionManager.ts`
- [ ] Remove `lib/streaming/AdaptiveQualityManager.ts`
- [ ] Remove `lib/streaming/StatsCollector.ts`
- [ ] Remove `lib/streaming/PublishingGuard.ts`
- [ ] Remove `lib/connection/` (all 9 files)
- [ ] Remove `lib/webrtc/` (both files)
- [ ] Remove `backend/routes/mediamtxProxyRoutes.ts`

**Day 5:**
- [ ] Test with 3-5 participants
- [ ] Test screen sharing
- [ ] Test reconnection (disable network, re-enable)
- [ ] Test that recording still works alongside LiveKit

---

### Week 3 — Fix GraphQL Misuse

**Goal:** Remove Apollo from everywhere it doesn't belong.

**Day 1-2:**
- [ ] Add missing fields to `backend/routes/sessionRoutes.ts`
- [ ] Delete `backend/graphql/resolvers/sessionResolvers.ts`
- [ ] Delete `backend/graphql/typeDefs/session.ts`
- [ ] Update `SessionContext.tsx` — replace Apollo with fetch

**Day 3:**
- [ ] Move recording operations to REST
  - `POST /api/recordings` (replaces `createStudioRecording` mutation)
  - `POST /api/recordings/:id/finalize` (replaces `finalizeRecording` mutation)
- [ ] Update `RecordingContext.tsx` — remove Apollo dependency
- [ ] Remove Apollo from `UserProfileContext.tsx` — use `GET /api/auth/me`

**Day 4-5:**
- [ ] Verify Apollo Client only used in project/transcript queries
- [ ] Remove unused GraphQL files
- [ ] Update `lib/graphql/` — delete sessions.ts, recordings.ts, uploads.ts, auth.ts

---

### Week 4 — Split the Fat Contexts

**Goal:** Each context has one job.

**Day 1-2:**
- [ ] Extract `SignalingContext.tsx` from `ResilientStudioContext`
  - All socket.on / socket.emit
  - Clean Socket.io connection management

**Day 3:**
- [ ] Extract `ParticipantContext.tsx`
  - Participant list state
  - Join/leave/reconnect logic
  - Host migration

**Day 4:**
- [ ] Extract `MediaContext.tsx`
  - Camera/mic stream management
  - Device selection
  - LiveKit track publishing

**Day 5:**
- [ ] Delete `ResilientStudioContext.tsx`
- [ ] Delete `StudioContext.tsx` (merge into new contexts)
- [ ] Update all component imports
- [ ] Test full studio flow end to end

---

### Week 5 — Backend Cleanup

**Goal:** Clean backend structure, no duplication.

- [ ] Split `socket/studioSignaling.ts` into domain handlers
- [ ] Merge 3 R2 services into 1 `r2Service.ts`
- [ ] Delete `backend/services/StreamRelayService.ts` (MediaMTX gone)
- [ ] Delete `backend/services/streamService.ts` (MediaMTX gone)
- [ ] Trim `recordingProcessorService.ts` — remove concat, keep only remux

---

## 9. What I Need From You

Before starting any code changes, I need answers to these.  
Some are decisions only you can make. Some are credentials I need to proceed.

---

### Decision 1 — LiveKit Hosting

**Question:** Where do you want to run LiveKit?

**Option A — Self-hosted on your own server (free)**
- You need a VPS (DigitalOcean, Hetzner, AWS EC2)
- ~$10-20/month for small/medium usage
- You manage the server
- Full control, no per-minute cost

**Option B — LiveKit Cloud (pay per use)**
- No server to manage
- ~$0.002 per participant-minute
- 100 users × 60 min/month = $12/month at start
- Scales automatically

**Option C — Start with LiveKit Cloud, move to self-hosted later**
- Fastest to get started
- No infrastructure decisions needed now

**→ Which do you prefer?**

---

### Decision 2 — Recording Format

**Question:** MP4 chunks or single-file multipart upload?

**Option A — MP4 chunks (current approach, fixed format)**
- Keep chunked architecture
- Switch from WebM to MP4
- Each chunk is self-contained
- Requires Chrome 130+, Safari fallback to WebM

**Option B — Single-file multipart upload (simpler)**
- Record one continuous file per participant
- Upload via multipart (your `r2MultipartService.ts` already exists)
- No stitching needed
- Higher memory usage on client during recording
- Simpler backend processing

**→ Which direction?**

---

### Decision 3 — Web Worker for Recording

**Question:** Do you want recording moved to a Web Worker?

- **Yes:** Better reliability, tab backgrounding doesn't affect recording, ~1 week of extra work
- **No:** Keep on main thread, fix the background tab bug with Page Visibility API instead (~1 day of work)

**→ Yes or No?**

---

### Decision 4 — RTMP Streaming Now or Later

**Question:** Is live streaming to YouTube/Twitch a priority in the next 3 months?

RTMP output is currently broken (it depended on MediaMTX). With LiveKit, you'd use LiveKit Egress for this — but it needs a separate Docker container and real server resources (~2 weeks of work).

- **Now:** Rebuild RTMP output as part of LiveKit migration
- **Later:** Skip for now, ship recording + editing first

**→ Now or Later?**

---

### Credentials/Access I Need

To start the LiveKit migration and infrastructure work:

```
1. Server access (if self-hosting LiveKit)
   → SSH details or ability to set up VPS

2. LiveKit API key + secret
   → Sign up at livekit.io (free) and paste here:
   LIVEKIT_API_KEY=
   LIVEKIT_API_SECRET=
   LIVEKIT_URL=

3. Current environment variables
   → Contents of backend/.env (or share separately)
   → Contents of frontend/.env.local

4. Where is the app currently deployed?
   → Is it running locally only, or on a server?
   → If server: IP address, hosting provider

5. Current MongoDB and Redis locations
   → Local or hosted (MongoDB Atlas, Redis Cloud)?

6. Cloudflare R2 bucket name and access
   → Already in .env but confirm it's working
```

---

### What You Should Tell Me

**About the recordings that are currently broken:**
- What exactly happens? Does recording start and stop seem to work but file is corrupted? Or does it never finalize?
- Do you see a specific error in the browser console or backend logs?
- Which browser are you testing on? (Chrome, Safari, Firefox)
- How many participants when it breaks? (1, 2, more?)

**About the current state of the app:**
- Is there a deployed version anywhere or only running locally?
- Do you have any real users on it yet?
- What is the most important thing that needs to work first?

**About your timeline:**
- Is there a specific date you need a working version by?
- Are you building this solo or is anyone else involved?

---

## Quick Reference — The Priority List

If you do nothing else, do these in order:

```
1. Fix pendingChunkPromises leak      (30 min, prevents tab crashes)
2. Fix background tab upload freeze   (2 hours, prevents lost recordings)
3. Fix explicit upload-complete signal (3 hours, prevents incomplete recordings)
4. Switch to LiveKit                  (1-2 weeks, removes 4200 lines of bugs)
5. Fix GraphQL misuse                 (1 week, removes complexity)
6. Split fat contexts                 (1 week, makes everything debuggable)
```

Everything else follows from these six.

---

**Document Version:** 1.0  
**Last Updated:** 2026-05-17  
**Next Review:** After Week 1 fixes are complete  
