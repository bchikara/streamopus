# Distributed Recording Architecture - Deep Analysis & Riverside.fm Comparison

**Author**: Claude Code
**Date**: 2025-11-18
**Purpose**: Comprehensive analysis of distributed recording architecture vs Riverside.fm with edge case documentation

---

## Executive Summary

This document provides a detailed comparison between our distributed recording implementation and Riverside.fm's industry-leading architecture. We analyze:

- ✅ **What we got right** - Features matching or exceeding Riverside
- ⚠️ **Edge cases requiring fixes** - Critical scenarios needing attention
- 🚀 **Recommended improvements** - Enhancements to reach production-grade

**Overall Assessment**: Our architecture follows Riverside.fm's proven patterns (local recording + progressive upload) with excellent state management. However, several edge cases need addressing for production readiness.

---

## Table of Contents

1. [Architecture Comparison](#1-architecture-comparison)
2. [Feature Parity Matrix](#2-feature-parity-matrix)
3. [Edge Cases Analysis](#3-edge-cases-analysis)
4. [Critical Fixes Required](#4-critical-fixes-required)
5. [Recommended Improvements](#5-recommended-improvements)
6. [Implementation Roadmap](#6-implementation-roadmap)

---

## 1. Architecture Comparison

### 1.1 Riverside.fm Architecture

Based on research and industry analysis:

```
┌─────────────────────────────────────────────────────────────────┐
│ RIVERSIDE.FM ARCHITECTURE (2025)                                │
└─────────────────────────────────────────────────────────────────┘

Recording Approach:
├── Local Recording (48kHz WAV, up to 4K video)
├── Progressive Upload (real-time chunked upload during session)
├── WebRTC for communication (video call)
└── MediaRecorder API for capture

Upload Strategy:
├── Chunks uploaded in real-time as recording progresses
├── Minimum 5 Mbps upload/download required
├── Upload progress visible to host in sidebar
├── Manual pause/resume for bandwidth management
└── Continues recording locally if connection drops

Recovery Mechanisms:
├── Local recording survives internet drops
├── Browser crash recovery (locally recorded data)
├── Participants unaffected if others disconnect
├── Post-recording upload completion required
└── "Successfully uploaded ✔" confirmation

Quality Management:
├── Studio-quality (lossless audio, 4K video)
├── Independent of internet connection quality
├── Separate tracks per participant (multi-track)
└── Host controls recommended settings

Backend Processing:
├── All chunks uploaded to cloud storage
├── Multi-participant synchronization via timestamps
├── Stitching and post-processing after upload
└── SOC 2 Type 2 compliant infrastructure
```

### 1.2 Our Current Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│ OPUS DISTRIBUTED RECORDING ARCHITECTURE                         │
└─────────────────────────────────────────────────────────────────┘

Recording Approach:
├── Local Recording (configurable quality: 4K, 1080p, 720p, 480p)
├── Progressive Upload (10-second chunks via UploadQueueManager)
├── WebRTC via MediaMTX for communication
└── MediaRecorder API for capture

Upload Strategy:
├── Chunks uploaded every 10 seconds to Cloudflare R2
├── Audio-first priority (audio chunks before video)
├── Max 2 concurrent uploads (bandwidth protection)
├── Exponential backoff retry (1s, 2s, 4s)
└── IndexedDB persistence before upload

Recovery Mechanisms:
├── CrashRecoveryManager (localStorage + IndexedDB)
├── RecordingStateMachine with mutex locks
├── Stream replacement after WebRTC reconnection
├── 3-minute upload completion wait after stop
├── Host migration on crash
└── Late joiner synchronization

Quality Management:
├── Host recommends quality settings
├── Each participant can override (stored locally)
├── Separate tracks per participant + per source type
│   (camera, screen, audio, HDMI capture)
└── Stream health monitoring (framerate, audio level)

Backend Processing:
├── Chunks uploaded to Cloudflare R2
├── Chunk documents in MongoDB with timing metadata
├── Recording finalization ONLY by host (prevents duplicates)
├── Queue-based processing pipeline
└── FFmpeg stitching with waveform generation
```

### 1.3 Key Architectural Differences

| Aspect | Riverside.fm | Our Implementation | Assessment |
|--------|--------------|-------------------|------------|
| **Recording Format** | 48kHz WAV, 4K video | WebM (configurable quality) | ✅ Equal - both high quality |
| **Chunk Upload** | Progressive real-time | 10-second chunks | ✅ Equal - both progressive |
| **Upload Priority** | Not specified | Audio-first | 🚀 Better - faster transcription |
| **Concurrent Uploads** | Not specified | Max 2 | ✅ Good - prevents overload |
| **Retry Logic** | Not specified | Exponential backoff (3x) | ✅ Good - handles failures |
| **State Management** | Not specified | Formal state machine + mutex | 🚀 Better - prevents race conditions |
| **Crash Recovery** | Browser crash support | CrashRecoveryManager (5s persist) | ✅ Equal - both handle crashes |
| **Late Joiners** | Not specified | Auto-sync with timing offsets | 🚀 Better - explicit handling |
| **Host Migration** | Not specified | Auto-promote + finalization | 🚀 Better - no recording loss |
| **Progress Visibility** | Upload % in sidebar | Upload stats in context | ⚠️ Missing - needs UI component |
| **Bandwidth Control** | Manual pause/resume | No manual control | ⚠️ Missing - needed feature |
| **Post-Recording Upload** | Required confirmation | 3-minute wait timeout | ⚠️ Needs improvement - timeout too short? |
| **Multi-Source Support** | Camera + screen | Camera + screen + HDMI + audio | 🚀 Better - more sources |
| **Stream Health** | Not specified | StreamHealthMonitor (framerate, audio) | 🚀 Better - proactive detection |

**Summary**: We match Riverside.fm's core architecture with several enhancements (state machine, host migration, late joiners, stream health). Main gaps: UI for upload progress and manual bandwidth control.

---

## 2. Feature Parity Matrix

### 2.1 Core Recording Features

| Feature | Riverside.fm | Our Implementation | Status |
|---------|--------------|-------------------|--------|
| Local high-quality recording | ✅ Yes | ✅ Yes | ✅ Parity |
| Progressive upload | ✅ Yes | ✅ Yes | ✅ Parity |
| Multi-participant sync | ✅ Yes | ✅ Yes | ✅ Parity |
| WebRTC communication | ✅ Yes | ✅ Yes | ✅ Parity |
| Recording survives internet drop | ✅ Yes | ✅ Yes | ✅ Parity |
| Browser crash recovery | ✅ Yes | ✅ Yes | ✅ Parity |
| Separate tracks per participant | ✅ Yes | ✅ Yes | ✅ Parity |
| 4K video support | ✅ Yes | ✅ Yes | ✅ Parity |

### 2.2 Advanced Features

| Feature | Riverside.fm | Our Implementation | Status |
|---------|--------------|-------------------|--------|
| Upload progress UI | ✅ Sidebar with % | ❌ No UI | ⚠️ **Missing** |
| Manual upload pause/resume | ✅ Yes | ❌ No | ⚠️ **Missing** |
| Host controls | ✅ Yes | ✅ Yes | ✅ Parity |
| Guest permissions | ✅ Yes | ✅ Yes | ✅ Parity |
| Screen sharing recording | ✅ Yes | ✅ Yes | ✅ Parity |
| Mid-recording source add | ⚠️ Unknown | ✅ Yes | 🚀 **Better** |
| Late joiner handling | ⚠️ Unknown | ✅ Auto-sync | 🚀 **Better** |
| Host migration | ⚠️ Unknown | ✅ Auto-promote | 🚀 **Better** |
| Stream health monitoring | ⚠️ Unknown | ✅ Yes | 🚀 **Better** |
| Audio-first upload | ⚠️ Unknown | ✅ Yes | 🚀 **Better** |
| HDMI capture support | ❌ No | ✅ Yes | 🚀 **Better** |
| Real-time waveform | ✅ Yes | ✅ Yes | ✅ Parity |

### 2.3 Reliability Features

| Feature | Riverside.fm | Our Implementation | Status |
|---------|--------------|-------------------|--------|
| Network failure retry | ✅ Yes | ✅ Exponential backoff | ✅ Parity |
| Chunk persistence | ✅ Yes | ✅ IndexedDB | ✅ Parity |
| Upload completion confirmation | ✅ "Successfully uploaded ✔" | ⚠️ 3-min timeout | ⚠️ **Needs improvement** |
| Failed chunk retry | ⚠️ Unknown | ✅ Auto + manual | 🚀 **Better** |
| Recording state sync | ⚠️ Unknown | ✅ Socket events | ✅ Good |
| Duplicate start prevention | ⚠️ Unknown | ✅ State machine | ✅ Good |
| Permission loss handling | ⚠️ Unknown | ✅ Track event listeners | ✅ Good |
| Device change handling | ⚠️ Unknown | ✅ Stream replacement | ✅ Good |

---

## 3. Edge Cases Analysis

### 3.1 Edge Cases We Handle Well ✅

#### 3.1.1 Browser Crash During Recording

**Scenario**: User's browser crashes mid-recording (system freeze, force quit, power loss)

**Our Solution**:
```typescript
// CrashRecoveryManager.ts
- Persists state to localStorage every 5 seconds
- Saves chunks to IndexedDB before upload
- On page reload: detects unfinished recording within 5-minute window
- Shows prompt: "Resume recording?" or "Discard?"
- If resume: uploads remaining chunks from IndexedDB
```

**Riverside Pattern**: ✅ Similar - local recording survives crashes

**Status**: ✅ **HANDLED**

---

#### 3.1.2 Network Disconnection Mid-Recording

**Scenario**: Participant's internet drops during active recording

**Our Solution**:
```typescript
// LocalRecorder.ts + UploadQueueManager.ts
1. MediaRecorder continues recording locally (not affected by network)
2. Chunks accumulate in IndexedDB (not uploaded)
3. When network returns:
   - UploadQueueManager auto-retries failed chunks
   - Exponential backoff (1s, 2s, 4s)
   - Max 3 attempts per chunk
4. No recording data lost
```

**Riverside Pattern**: ✅ Same - "recording survives internet drops"

**Status**: ✅ **HANDLED**

---

#### 3.1.3 Late Joiner Mid-Recording

**Scenario**: Participant joins session after recording already started

**Our Solution**:
```typescript
// ResilientStudioContext.tsx - handleRecordingStateSync()
socket.on('recording-state-sync', (data) => {
  const { recordingId, recordingStartTime, sessionStartTime } = data;

  // Calculate timing offsets for synchronization
  const participantJoinTime = Date.now();
  const joinOffset = participantJoinTime - sessionStartTime;

  // Start recording with shared recordingId and offset
  await startRecording(streams, recordingId, qualitySettings, {
    sessionStartTime,
    recordingStartTime,
    participantJoinTime,
    joinOffset
  });
});
```

**Chunk Metadata**:
```typescript
{
  sessionStartTime: 1700000000000,    // Session start (absolute)
  recordingStartTime: 1700000010000,  // Recording start (absolute)
  participantJoinTime: 1700000020000, // Late join (absolute)
  chunkStartTime: 1700000030000,      // This chunk (absolute)
  participantOffset: 10000,           // Join to chunk (10 seconds)
  sessionOffset: 30000                // Session to chunk (30 seconds)
}
```

**Backend Alignment**: Backend uses these timestamps to align late joiner's chunks with existing recording

**Riverside Pattern**: ⚠️ Not documented (likely similar)

**Status**: ✅ **HANDLED** - explicit implementation

---

#### 3.1.4 Host Crash During Recording

**Scenario**: Host crashes and all participants lose coordination

**Our Solution**:
```typescript
// ResilientStudioContext.tsx - handlePromotedToHost()
socket.on('promoted-to-host', (data) => {
  console.log('🔄 Promoted to host - taking over session');

  // Update role from guest to host
  setRole('host');

  // If recording was active, new host will finalize it
  if (currentRecording) {
    console.log('📝 New host will finalize recording:', currentRecording.id);
  }
});

// When new host stops recording:
handleStopRecording() {
  // New host finalizes on behalf of crashed host
  await stopRecording(shouldFinalize=true);

  socket.emit('stop-recording', { sessionId, recordingId });
}
```

**Prevents**:
- Recording loss (participants continue recording locally)
- Orphaned recordings (new host finalizes)
- Duplicate finalization (only new host finalizes)

**Riverside Pattern**: ⚠️ Not documented

**Status**: ✅ **HANDLED** - better than Riverside (explicit migration)

---

#### 3.1.5 WebRTC Reconnection (ICE Restart)

**Scenario**: WebRTC connection fails and reconnects with new ICE candidates

**Our Solution**:
```typescript
// RecordingContext.tsx - replaceRecorderStream()
const replaceRecorderStream = (
  streamType: 'camera' | 'screen',
  newStream: MediaStream
) => {
  const recorder = streamType === 'camera'
    ? currentRecordingRef.current?.cameraRecorder
    : currentRecordingRef.current?.screenRecorder;

  if (recorder) {
    // LocalRecorder.replaceStream() handles seamless transition
    recorder.replaceStream(newStream);
    console.log(`✅ Replaced ${streamType} stream in active recorder`);
  }
};
```

**LocalRecorder Implementation**:
```typescript
// LocalRecorder.ts
replaceStream(newStream: MediaStream) {
  // Stop current MediaRecorder gracefully
  this.recorder.stop();

  // Create new MediaRecorder with new stream
  this.stream = newStream;
  this.recorder = new MediaRecorder(newStream, this.options);

  // Re-attach event handlers (ondataavailable, onstop, onerror)
  this.attachEventHandlers();

  // Resume recording immediately
  this.recorder.start(this.timeslice); // 10-second chunks

  // No gap in recording (chunk indices continue)
}
```

**Prevents**:
- Recording interruption
- Missing video/audio segments
- Chunk sequence breaks

**Riverside Pattern**: ⚠️ Not documented

**Status**: ✅ **HANDLED**

---

#### 3.1.6 Duplicate Recording Start Events

**Scenario**: Multiple 'recording-started' socket events arrive (network glitch, server bug)

**Our Solution**:
```typescript
// RecordingContext.tsx
const handleRecordingStarted = async (data) => {
  // Guard: Check if already recording
  if (isRecording) {
    console.warn('⚠️ Already recording, ignoring duplicate start event');
    return;
  }

  // RecordingStateMachine provides additional protection
  await stateMachine.transition(RecordingEvent.START);
  // ↑ Will throw error if not in valid state (already recording)
};
```

**State Machine Protection**:
```typescript
// RecordingStateMachine.ts - Mutex Lock
async transition(event: RecordingEvent): Promise<void> {
  const release = await this.mutex.acquire(); // BLOCKS concurrent calls

  try {
    // Only ONE transition can execute at a time
    // If already in RECORDING state, START event will be invalid
    if (!this.can(event)) {
      throw new Error(`Invalid transition: ${this.currentState} -> ${event}`);
    }

    // ... perform atomic state change
  } finally {
    release(); // Always release lock
  }
}
```

**Prevents**:
- Duplicate MediaRecorder instances
- Multiple upload queues
- State corruption

**Riverside Pattern**: ⚠️ Not documented (likely has similar check)

**Status**: ✅ **HANDLED** - state machine + guard check

---

#### 3.1.7 Participant Mutes Camera/Mic Mid-Recording

**Scenario**: Participant toggles camera or mic off while recording is active

**Our Solution**:
```typescript
// HostView.tsx - handleStartRecording()
// ✅ Validates streams before starting
if (localStream && isCameraOn) {
  const videoTrack = localStream.getVideoTracks()[0];
  if (videoTrack && videoTrack.enabled) {
    streams.camera = localStream;
  }
}

if (localStream && isMicOn) {
  const audioTrack = localStream.getAudioTracks()[0];
  if (audioTrack && audioTrack.enabled) {
    streams.audio = new MediaStream([audioTrack]);
  }
}

// Must have at least one stream
if (Object.keys(streams).length === 0) {
  throw new Error('Cannot start recording: Please enable camera or microphone first');
}
```

**Mid-Recording Handling**:
```typescript
// LocalRecorder.ts - Track event listeners
videoTrack.addEventListener('ended', () => {
  console.warn('⚠️ Video track ended mid-recording');
  // MediaRecorder continues with remaining tracks (audio-only)
  this.onStreamIssue?.('video_track_ended');
});

audioTrack.addEventListener('ended', () => {
  console.warn('⚠️ Audio track ended mid-recording');
  // MediaRecorder continues with remaining tracks (video-only)
  this.onStreamIssue?.('audio_track_ended');
});
```

**Behavior**:
- If camera disabled: continues recording audio + black video
- If mic disabled: continues recording video + silent audio
- If both disabled: recording stops gracefully

**Riverside Pattern**: ✅ Likely similar (recording continues with available tracks)

**Status**: ✅ **HANDLED**

---

### 3.2 Edge Cases Needing Fixes ⚠️

#### 3.2.1 Upload Completion Timeout Too Short

**Scenario**: Slow internet connection + large recording = chunks still uploading after 3-minute timeout

**Current Implementation**:
```typescript
// UploadQueueManager.ts - waitForRecordingUploads()
async waitForRecordingUploads(
  recordingId: string,
  expectedChunkCount: number,
  timeoutMs = 180000 // ⚠️ 3 minutes hardcoded
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Upload timeout - not all chunks uploaded in time'));
    }, timeoutMs);

    // ... wait for chunks
  });
}
```

**Problem**:
- User with 2 Mbps upload + 60 chunks × 5 MB = ~20 minutes needed
- Timeout triggers after 3 minutes
- Finalization proceeds with missing chunks
- Backend fails to stitch due to gaps

**Riverside Pattern**: "Leave browser tab open until 'Successfully uploaded ✔' confirmation"
- No hardcoded timeout
- Waits indefinitely for upload completion
- User has explicit confirmation

**Fix Required**: ✅ See Section 4.1

---

#### 3.2.2 No Upload Progress UI

**Scenario**: User has no visibility into upload progress during or after recording

**Current State**:
```typescript
// RecordingContext.tsx - Upload stats available in context
const uploadStats = {
  totalChunks: 45,
  uploadedChunks: 32,
  failedChunks: 2,
  uploadedSize: 125000000,
  totalSize: 180000000
};
```

**Problem**:
- Stats exist in context but no UI component displays them
- User doesn't know if uploads are progressing
- Can't tell if stuck or just slow
- No indication of failures

**Riverside Pattern**:
- Sidebar shows upload percentage next to each participant
- Host can see all participants' upload status
- Clear "Successfully uploaded ✔" confirmation

**Fix Required**: ✅ See Section 4.2

---

#### 3.2.3 No Manual Upload Pause/Resume

**Scenario**: User has limited bandwidth and wants to prioritize call quality over upload

**Current State**:
- Uploads happen automatically in background
- No way to pause uploads
- No way to defer until after recording

**Use Cases**:
1. **Limited Bandwidth**: User on 5 Mbps connection wants to record 4K but uploads consume bandwidth
2. **Metered Connection**: User on mobile hotspot wants to wait for WiFi
3. **Network Congestion**: User experiencing lag wants to pause uploads

**Riverside Pattern**:
- Manual "Pause Upload" button
- Can pause individual participants or all
- Can defer all uploads until after recording

**Fix Required**: ✅ See Section 4.3

---

#### 3.2.4 IndexedDB Quota Exhaustion

**Scenario**: Long recording exceeds browser's IndexedDB storage quota

**Current State**:
```typescript
// UploadQueueManager.ts - saveChunk()
await this.db.chunks.add({
  id: chunk.id,
  blob: chunk.blob, // ⚠️ Large binary data
  metadata: { ... }
});

// No quota checking
// No cleanup of uploaded chunks
```

**Problem**:
- Browser quotas: ~50 MB (mobile) to ~500 MB (desktop)
- 10-minute 1080p recording ≈ 600 MB
- No quota monitoring → silent failures
- No cleanup → quota never freed

**Example Failure**:
```
User records 15-minute session
├── Chunks 1-50: saved to IndexedDB ✅
├── Chunks 51-60: uploaded ✅
├── Chunks 61-90: saved to IndexedDB ✅
└── Chunk 91: QuotaExceededError ❌
    ↓
    Recording continues but chunks can't be saved
    ↓
    Upload fails silently
    ↓
    Finalization creates incomplete recording
```

**Riverside Pattern**: ⚠️ Not documented (likely uploads faster than writes, or has quota management)

**Fix Required**: ✅ See Section 4.4

---

#### 3.2.5 Socket Disconnect During Recording

**Scenario**: WebSocket connection drops but recording continues

**Current State**:
```typescript
// ResilientStudioContext.tsx
- Auto-reconnect within 20 seconds
- Recording continues locally during disconnect
- No notification to user that coordination lost
```

**Problem**:
- User doesn't know socket disconnected
- If host stops recording during disconnect, participant doesn't receive 'stop-recording' event
- Participant keeps recording indefinitely
- Upload continues but no finalization signal

**Example Timeline**:
```
00:00 - Recording starts, all participants synced
00:30 - Participant A's socket disconnects (network blip)
00:35 - Host stops recording, emits 'stop-recording'
00:35 - Participant B receives event, stops recording ✅
00:35 - Participant A doesn't receive event ❌
00:40 - Participant A's socket reconnects
00:40 - No state sync event sent (recording already stopped)
∞     - Participant A still recording (stuck)
```

**Riverside Pattern**: ⚠️ Not documented (likely has reconnection state sync)

**Fix Required**: ✅ See Section 4.5

---

#### 3.2.6 Mid-Recording Source Addition Race Condition

**Scenario**: User starts screen share while recording, but stream arrives before recording context updated

**Current Code**:
```typescript
// HostView.tsx - startScreenShare()
const handleStartScreenShare = async () => {
  try {
    // 1. Get screen stream from MultiStreamManager
    await startScreenShare();

    // 2. If recording, add to recording
    if (recordingState === 'recording') {
      await addSourceToRecording('screen', localScreenStream);
      //                                     ↑ Uses state variable
    }
  } catch (error) {
    console.error('Screen share failed:', error);
  }
};
```

**Problem**:
```
User clicks "Start Screen Share"
├── startScreenShare() calls MultiStreamManager
│   ├── Creates screen MediaStream
│   ├── Creates WebRTC player
│   └── Sets localScreenStream state ⚠️ ASYNC
│
├── addSourceToRecording('screen', localScreenStream)
│   └── localScreenStream might still be null ❌
│       (React state not updated yet)
```

**Race Condition**:
- `startScreenShare()` is async and updates state
- React batches state updates
- `localScreenStream` might not be updated when `addSourceToRecording()` is called
- Results in `null` stream passed to recorder

**Fix Required**: ✅ See Section 4.6

---

#### 3.2.7 Chunk Upload Order Not Guaranteed

**Scenario**: Chunks uploaded concurrently might arrive at backend out of order

**Current Code**:
```typescript
// UploadQueueManager.ts - processQueue()
const MAX_CONCURRENT_UPLOADS = 2;

while (this.queue.length > 0 && activeUploads < MAX_CONCURRENT_UPLOADS) {
  const chunkId = this.queue.shift();

  // Upload chunk (async, no await)
  this.uploadChunk(chunkId).then(...);

  activeUploads++;
}
```

**Problem**:
```
Queue: [chunk1, chunk2, chunk3, chunk4]

T=0s:  Upload chunk1 (5 MB, slow connection) ⏳
       Upload chunk2 (2 MB, fast) ⏳

T=2s:  chunk2 arrives at backend ✅ (smaller, faster)
T=5s:  chunk1 arrives at backend ✅ (larger, slower)

Backend receives: chunk2, chunk1 (OUT OF ORDER)
```

**Why It Matters**:
- Backend stitching relies on `chunkIndex` in metadata (✅ this saves us)
- But logs show out-of-order arrival → harder to debug
- Potential issue if backend doesn't sort properly

**Current Mitigation**:
```typescript
// Each chunk has metadata
{
  chunkIndex: 5,           // Sequential index
  timestamp: 1700000050000 // Absolute timestamp
}
```
Backend MUST sort by `chunkIndex` before stitching

**Riverside Pattern**: ⚠️ Not documented (likely has same issue, relies on chunk ordering)

**Status**: ⚠️ **Minor Issue** - mitigated by chunkIndex, but could add sequential upload option

**Fix Required**: See Section 4.7 (optional enhancement)

---

#### 3.2.8 No Handling for Rapid Start/Stop Cycles

**Scenario**: User clicks Start → Stop → Start → Stop in rapid succession

**Current Code**:
```typescript
// HostView.tsx
const handleStartRecording = async () => {
  try {
    await startRecording(streams); // Async, takes ~500ms
    socket.emit('start-recording', { ... });
  } catch (error) {
    showToast('Failed to start recording', 'error');
  }
};

const handleStopRecording = async () => {
  try {
    await stopRecording(true); // Async, takes ~3 minutes (waits for uploads)
    socket.emit('stop-recording', { ... });
  } catch (error) {
    showToast('Failed to stop recording', 'error');
  }
};
```

**Problem**:
```
User Timeline:
T=0s:   Click "Start Recording"
T=0.1s: Click "Stop Recording" (impatient)
T=0.2s: Click "Start Recording" again (changed mind)

System Timeline:
T=0s:   startRecording() begins (state: idle → initializing)
T=0.1s: stopRecording() begins (state: initializing → stopping) ❌
        State machine throws error: "Invalid transition: initializing -> stopping"
T=0.2s: startRecording() begins (state: stopping → recording) ❌
        State machine throws error: "Invalid transition: stopping -> recording"
```

**State Machine Blocks Invalid Transitions** (good!) but UX is poor:
- User sees cryptic error messages
- Recording gets stuck in intermediate state
- Requires page refresh to recover

**Better UX**:
- Disable buttons during state transitions
- Show loading state on buttons
- Queue actions instead of rejecting them

**Fix Required**: ✅ See Section 4.8

---

#### 3.2.9 Waveform Generation CPU Overhead

**Scenario**: Real-time waveform generation impacts low-end devices

**Current Code**:
```typescript
// LocalRecorder.ts - start()
if (hasAudio && this.options.generateWaveform !== false) {
  this.waveformGenerator = new StreamWaveformGenerator(
    this.stream,
    (samples) => {
      // Process waveform samples every 100ms
      this.processWaveformChunk(samples);
    }
  );
}
```

**StreamWaveformGenerator Implementation**:
```typescript
// Uses Web Audio API
const audioContext = new AudioContext();
const source = audioContext.createMediaStreamSource(stream);
const analyser = audioContext.createAnalyser();
analyser.fftSize = 2048; // CPU-intensive FFT

// Samples audio 10 times per second
setInterval(() => {
  analyser.getByteTimeDomainData(dataArray);
  // ... process samples
}, 100);
```

**Problem**:
- FFT calculations every 100ms
- Runs continuously during recording
- On low-end devices: causes framerate drops, audio glitches
- On mobile: drains battery faster

**Riverside Pattern**: ⚠️ Not documented (likely has waveform generation but may be server-side)

**Fix Required**: ✅ See Section 4.9

---

#### 3.2.10 No Validation of Recording Duration

**Scenario**: Recording runs for hours, creating massive files

**Current State**:
- No duration limits
- No warnings for long recordings
- No automatic splitting of long recordings

**Potential Issues**:
```
User records 4-hour session at 1080p:
├── Total size: ~12 GB per participant
├── Chunks: ~1,440 chunks (4 hours × 360 chunks/hour)
├── IndexedDB: Quota exceeded ❌
├── Upload: Takes hours on slow connection ❌
├── Backend: FFmpeg stitching times out ❌
├── Processing: Runs out of memory ❌
```

**Riverside Pattern**: ⚠️ Not documented (likely has duration limits or auto-split)

**Fix Required**: ✅ See Section 4.10

---

### 3.3 Edge Cases Not Yet Tested (Unknown Status) ❓

#### 3.3.1 Multiple Hosts (Multi-Host Mode)

**Scenario**: Multiple participants have host role simultaneously

**Questions**:
- Can multiple hosts start/stop recording?
- What happens if two hosts click "Start Recording" at the same time?
- Which host finalizes the recording?

**Current Code**:
```typescript
// Only host can start/stop recording (UI restriction)
{role === 'host' && (
  <Button onClick={handleStartRecording}>Start Recording</Button>
)}

// But what if two users both have role='host'?
```

**Potential Issue**:
- Two hosts might create two separate recordings with different IDs
- Or might try to finalize the same recording twice

**Testing Needed**: Create session with multiple hosts, verify behavior

---

#### 3.3.2 Tab Sleep/Wake (Background Tab)

**Scenario**: User switches to different browser tab, browser throttles background tab

**Browser Behavior**:
- Chrome/Edge: Throttle timers to 1 execution per minute
- Safari: Aggressive throttling after 30 seconds
- Firefox: Moderate throttling

**Affected Components**:
```typescript
// UploadQueueManager.ts
setInterval(() => {
  this.processQueue(); // ⚠️ Might not run in background tab
}, 5000);

// StreamHealthMonitor.ts
setInterval(() => {
  this.checkStream(); // ⚠️ Might not run in background tab
}, 1000);

// CrashRecoveryManager.ts
setInterval(() => {
  this.persistState(); // ⚠️ Might not run in background tab
}, 5000);
```

**Potential Issues**:
- Upload queue stops processing → chunks accumulate
- Stream health not monitored → issues not detected
- Crash recovery state becomes stale

**Testing Needed**: Record with tab in background, verify uploads continue

---

#### 3.3.3 Device Change Mid-Recording (USB Unplug/Plug)

**Scenario**: User switches camera or mic device while recording

**Current Handling**:
```typescript
// LocalRecorder.ts - Track event listeners
track.addEventListener('ended', () => {
  console.warn('Track ended - device might have been unplugged');
  this.onStreamIssue?.('track_ended');
});
```

**Questions**:
- Does MediaRecorder handle device switch gracefully?
- Do we need to recreate MediaRecorder with new device?
- How do we maintain chunk sequence?

**Testing Needed**:
1. Start recording with Camera A
2. Unplug Camera A, plug in Camera B
3. Verify recording continues with Camera B

---

#### 3.3.4 Screen Share Stop Mid-Recording

**Scenario**: User clicks browser's "Stop Sharing" button instead of our UI

**Current Code**:
```typescript
// MultiStreamManager.ts likely has event listener
screenStream.getVideoTracks()[0].addEventListener('ended', () => {
  // ... what happens here?
});
```

**Questions**:
- Does screen recorder stop gracefully?
- Are existing chunks preserved?
- Does UI update to reflect screen share stopped?

**Testing Needed**: Start recording with screen share, click browser's "Stop Sharing"

---

#### 3.3.5 Browser Permissions Revoked Mid-Recording

**Scenario**: User clicks browser's permission icon and revokes camera/mic access

**Current Code**:
```typescript
// LocalRecorder.ts
track.addEventListener('ended', () => {
  // Handles track ending, but does it distinguish between:
  // 1. User toggled camera off (intentional)
  // 2. Browser revoked permission (error)
});
```

**Questions**:
- Can we distinguish permission revocation from intentional device stop?
- Should we show different error messages?
- Should recording auto-stop on permission loss?

**Testing Needed**: Revoke permissions during recording

---

#### 3.3.6 Cloudflare R2 Upload Failures

**Scenario**: Cloudflare R2 is down or returns errors

**Current Handling**:
```typescript
// UploadQueueManager.ts - uploadChunk()
try {
  const response = await fetch('/api/upload/chunk', {
    method: 'POST',
    body: formData
  });

  if (!response.ok) {
    throw new Error(`Upload failed: ${response.status}`);
  }
} catch (error) {
  // Retry with exponential backoff (max 3 attempts)
  if (retryCount < MAX_RETRIES) {
    setTimeout(() => this.uploadChunk(chunkId, retryCount + 1), delay);
  } else {
    // Mark as failed
    this.failedChunks.set(chunkId, error);
  }
}
```

**Questions**:
- What if R2 is down for extended period (> 3 retries)?
- Are chunks preserved in IndexedDB for later manual retry?
- Should we show user a "Service temporarily unavailable" message?

**Testing Needed**: Mock R2 failures, verify chunks are preserved and retryable

---

#### 3.3.7 MongoDB Connection Failures

**Scenario**: Backend can't write Chunk documents to MongoDB

**Possible Causes**:
- MongoDB Atlas connection timeout
- Database quota exceeded
- Authentication failure

**Backend Code** (assumed):
```typescript
// POST /api/upload/chunk
await Chunk.create({
  tempRecordingId: req.body.tempRecordingId,
  chunkIndex: req.body.chunkIndex,
  // ... metadata
});

// Then upload blob to R2
await uploadToR2(blob);
```

**Questions**:
- If MongoDB write fails but R2 upload succeeds, how do we recover?
- Are there orphaned blobs in R2 without database records?
- Should backend retry MongoDB writes?

**Testing Needed**: Mock MongoDB failures, verify error handling

---

#### 3.3.8 Participant Network Speed Vastly Different

**Scenario**: Host has 100 Mbps upload, guest has 2 Mbps upload

**Current Behavior**:
```
Host:
├── Chunks upload in real-time (fast)
└── Finalization triggered after 3-minute timeout

Guest:
├── Chunks upload slowly (2 Mbps)
├── Still uploading when finalization triggered ⚠️
└── Backend stitches with incomplete guest chunks ❌
```

**Questions**:
- Should host wait for all participants' uploads before finalizing?
- Should backend query chunk counts per participant before stitching?
- How does Riverside handle this?

**Testing Needed**: Throttle guest's network, verify finalization waits

---

## 4. Critical Fixes Required

### 4.1 Fix: Upload Completion Timeout

**Priority**: 🔴 **HIGH** - Can cause incomplete recordings

**Problem**: 3-minute timeout too short for slow connections

**Solution**:

```typescript
// lib/upload/UploadQueueManager.ts

/**
 * Wait for recording uploads to complete
 *
 * Strategy (matches Riverside.fm):
 * 1. No hardcoded timeout
 * 2. Wait indefinitely with progress updates
 * 3. User has explicit confirmation
 * 4. Optional manual abort after warning
 */
async waitForRecordingUploads(
  recordingId: string,
  expectedChunkCount: number
): Promise<{ success: boolean; uploadedCount: number }> {
  return new Promise((resolve) => {
    // Check every 2 seconds
    const checkInterval = setInterval(async () => {
      const stats = await this.getRecordingUploadStats(recordingId);

      console.log(`[UploadQueue] Upload progress: ${stats.uploaded}/${expectedChunkCount} chunks`);

      // Update UI progress (via callback)
      this.onUploadProgress?.(stats);

      // Success: All chunks uploaded
      if (stats.uploaded >= expectedChunkCount) {
        clearInterval(checkInterval);
        clearTimeout(warningTimeout);
        resolve({ success: true, uploadedCount: stats.uploaded });
      }

      // Warning: Chunks failed after all retries
      if (stats.failed > 0) {
        console.warn(`⚠️ ${stats.failed} chunks failed upload`);
        this.onUploadWarning?.(`${stats.failed} chunks failed - check connection`);
      }
    }, 2000);

    // Warning timeout: Show message after 5 minutes
    const warningTimeout = setTimeout(() => {
      console.warn('⚠️ Upload taking longer than expected - slow connection detected');
      this.onUploadWarning?.(
        'Upload is taking longer than expected. You can wait or stop with partial recording.'
      );

      // Offer manual abort option (don't force it)
      this.onUploadAbortAvailable?.(() => {
        clearInterval(checkInterval);
        clearTimeout(warningTimeout);
        resolve({ success: false, uploadedCount: 0 });
      });
    }, 300000); // 5 minutes
  });
}
```

**UI Component**:
```tsx
// components/studio/UploadProgressModal.tsx (NEW FILE)
export default function UploadProgressModal({
  isOpen,
  recordingId,
  expectedChunks,
  onComplete
}: Props) {
  const [stats, setStats] = useState({ uploaded: 0, failed: 0, total: expectedChunks });
  const [showAbort, setShowAbort] = useState(false);

  const progress = (stats.uploaded / stats.total) * 100;

  return (
    <Modal isOpen={isOpen}>
      <h2>Finishing recording...</h2>
      <p>Uploading {stats.uploaded} / {stats.total} chunks ({progress.toFixed(1)}%)</p>

      <ProgressBar value={progress} />

      {stats.failed > 0 && (
        <Warning>{stats.failed} chunks failed - retrying...</Warning>
      )}

      {showAbort && (
        <div>
          <p>Upload is taking longer than expected due to slow connection.</p>
          <Button onClick={() => onComplete(false)}>
            Stop with Partial Recording
          </Button>
          <Button onClick={() => {}} disabled>
            Continue Waiting
          </Button>
        </div>
      )}

      {progress === 100 && (
        <Success>Successfully uploaded ✔</Success>
      )}
    </Modal>
  );
}
```

**Integration**:
```typescript
// contexts/RecordingContext.tsx
const stopRecording = async (shouldFinalize: boolean) => {
  // ... stop MediaRecorders

  // Mark as stopped with expected count
  const expectedChunks = currentRecordingRef.current?.chunkIds.length || 0;
  uploadQueueManager.markRecordingStopped(recordingId, expectedChunks);

  // Show upload progress modal
  setShowUploadProgressModal(true);

  // Wait for uploads (no timeout)
  const result = await uploadQueueManager.waitForRecordingUploads(
    recordingId,
    expectedChunks
  );

  if (result.success && shouldFinalize) {
    await finalizeRecording(recordingId);
  }

  setShowUploadProgressModal(false);
};
```

**Benefits**:
- ✅ No arbitrary timeout
- ✅ User has visibility and control
- ✅ Matches Riverside.fm pattern
- ✅ Handles slow connections gracefully

---

### 4.2 Fix: Upload Progress UI

**Priority**: 🟡 **MEDIUM** - UX improvement

**Problem**: No visibility into upload progress

**Solution**: Real-time upload progress sidebar (Riverside.fm style)

```tsx
// components/studio/RecordingUploadSidebar.tsx (NEW FILE)
interface ParticipantUploadStatus {
  userId: string;
  userName: string;
  totalChunks: number;
  uploadedChunks: number;
  failedChunks: number;
  uploadSpeed: number; // bytes/sec
  estimatedTimeRemaining: number; // seconds
}

export default function RecordingUploadSidebar() {
  const { participants } = useResilientStudio();
  const { uploadStats } = useRecording();

  // Aggregate upload stats per participant
  const participantStats = useMemo(() => {
    // Group chunks by participantId
    // Calculate upload percentage per participant
    // ...
  }, [uploadStats]);

  return (
    <div className="upload-sidebar">
      <h3>Upload Status</h3>

      {participantStats.map((p) => {
        const percentage = (p.uploadedChunks / p.totalChunks) * 100;
        const isComplete = percentage === 100;
        const hasFailed = p.failedChunks > 0;

        return (
          <div key={p.userId} className="participant-upload">
            <div className="participant-info">
              <Avatar userId={p.userId} />
              <span>{p.userName}</span>
            </div>

            <div className="upload-progress">
              <ProgressBar value={percentage} />
              <span className="percentage">{percentage.toFixed(0)}%</span>
            </div>

            {isComplete && (
              <div className="upload-complete">
                Successfully uploaded ✔
              </div>
            )}

            {hasFailed && (
              <div className="upload-warning">
                {p.failedChunks} chunks failed - retrying...
              </div>
            )}

            {!isComplete && !hasFailed && (
              <div className="upload-details">
                <span>{p.uploadedChunks} / {p.totalChunks} chunks</span>
                <span>{formatSpeed(p.uploadSpeed)}</span>
                <span>~{formatTime(p.estimatedTimeRemaining)} remaining</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
```

**Integration**:
```tsx
// components/studio/views/HostView.tsx
<div className="studio-layout">
  <VideoGrid />

  {(recordingState === 'recording' || recordingState === 'stopping') && (
    <RecordingUploadSidebar />
  )}
</div>
```

---

### 4.3 Fix: Manual Upload Pause/Resume

**Priority**: 🟡 **MEDIUM** - Bandwidth management

**Problem**: No way to pause uploads to conserve bandwidth

**Solution**:

```typescript
// lib/upload/UploadQueueManager.ts

class UploadQueueManager {
  private paused = false;
  private pausedRecordings = new Set<string>();

  /**
   * Pause all uploads (global)
   */
  pauseAllUploads(): void {
    this.paused = true;
    console.log('[UploadQueue] ⏸️ Paused all uploads');
  }

  /**
   * Resume all uploads (global)
   */
  resumeAllUploads(): void {
    this.paused = false;
    console.log('[UploadQueue] ▶️ Resumed all uploads');
    this.processQueue(); // Immediately try to upload queued chunks
  }

  /**
   * Pause uploads for specific recording (participant-level)
   */
  pauseRecordingUploads(recordingId: string): void {
    this.pausedRecordings.add(recordingId);
    console.log(`[UploadQueue] ⏸️ Paused uploads for recording ${recordingId}`);
  }

  /**
   * Resume uploads for specific recording
   */
  resumeRecordingUploads(recordingId: string): void {
    this.pausedRecordings.delete(recordingId);
    console.log(`[UploadQueue] ▶️ Resumed uploads for recording ${recordingId}`);
    this.processQueue();
  }

  /**
   * Modified processQueue to respect pause state
   */
  private async processQueue(): Promise<void> {
    // Check global pause
    if (this.paused) {
      console.log('[UploadQueue] Skipping queue processing - paused globally');
      return;
    }

    // ... existing queue processing

    // Before uploading each chunk, check if recording is paused
    const chunk = await this.db.chunks.get(chunkId);
    if (this.pausedRecordings.has(chunk.recordingId)) {
      console.log(`[UploadQueue] Skipping chunk ${chunkId} - recording paused`);
      continue;
    }

    // ... upload chunk
  }
}
```

**UI Controls**:
```tsx
// components/studio/RecordingControls.tsx
export default function RecordingControls() {
  const { uploadQueueManager } = useRecording();
  const [uploadsPaused, setUploadsPaused] = useState(false);

  const toggleUploads = () => {
    if (uploadsPaused) {
      uploadQueueManager.resumeAllUploads();
      setUploadsPaused(false);
      showToast('Uploads resumed', 'success');
    } else {
      uploadQueueManager.pauseAllUploads();
      setUploadsPaused(true);
      showToast('Uploads paused - will resume when you click Resume', 'info');
    }
  };

  return (
    <div className="recording-controls">
      {recordingState === 'recording' && (
        <Button onClick={toggleUploads} variant="secondary">
          {uploadsPaused ? (
            <>
              <PlayIcon /> Resume Uploads
            </>
          ) : (
            <>
              <PauseIcon /> Pause Uploads
            </>
          )}
        </Button>
      )}
    </div>
  );
}
```

**Participant-Level Control** (Host only):
```tsx
// components/studio/RecordingUploadSidebar.tsx
<div className="participant-upload">
  {/* ... existing content */}

  {role === 'host' && (
    <Button
      size="sm"
      onClick={() => uploadQueueManager.pauseRecordingUploads(p.recordingId)}
    >
      Pause Upload
    </Button>
  )}
</div>
```

---

### 4.4 Fix: IndexedDB Quota Management

**Priority**: 🔴 **HIGH** - Prevents recording failures

**Problem**: Long recordings exceed browser storage quota

**Solution**:

```typescript
// lib/storage/IndexedDBManager.ts

class IndexedDBManager {
  /**
   * Check available storage quota
   */
  async checkStorageQuota(): Promise<{
    usage: number;
    quota: number;
    available: number;
    percentUsed: number;
  }> {
    if (!navigator.storage || !navigator.storage.estimate) {
      return { usage: 0, quota: 0, available: 0, percentUsed: 0 };
    }

    const estimate = await navigator.storage.estimate();
    const usage = estimate.usage || 0;
    const quota = estimate.quota || 0;
    const available = quota - usage;
    const percentUsed = (usage / quota) * 100;

    return { usage, quota, available, percentUsed };
  }

  /**
   * Clean up uploaded chunks to free space
   * Keep only chunks that haven't been uploaded yet
   */
  async cleanupUploadedChunks(recordingId?: string): Promise<number> {
    const chunks = recordingId
      ? await this.chunks.where('recordingId').equals(recordingId).toArray()
      : await this.chunks.toArray();

    let deletedCount = 0;
    let freedBytes = 0;

    for (const chunk of chunks) {
      // Only delete if chunk has been successfully uploaded
      if (chunk.uploadStatus === 'uploaded') {
        freedBytes += chunk.blob.size;
        await this.chunks.delete(chunk.id);
        deletedCount++;
      }
    }

    console.log(`[IndexedDB] Cleaned up ${deletedCount} uploaded chunks, freed ${formatBytes(freedBytes)}`);

    return freedBytes;
  }

  /**
   * Monitor quota during recording
   */
  async monitorQuotaDuringRecording(
    onLowStorage: (percentUsed: number) => void,
    onQuotaExceeded: () => void
  ): Promise<() => void> {
    const checkInterval = setInterval(async () => {
      const quota = await this.checkStorageQuota();

      // Warn at 80% usage
      if (quota.percentUsed >= 80 && quota.percentUsed < 90) {
        console.warn(`⚠️ Storage quota at ${quota.percentUsed.toFixed(1)}% - consider pausing recording`);
        onLowStorage(quota.percentUsed);
      }

      // Critical at 90% usage
      if (quota.percentUsed >= 90) {
        console.error(`❌ Storage quota critical at ${quota.percentUsed.toFixed(1)}%`);

        // Try to free space by cleaning up uploaded chunks
        const freed = await this.cleanupUploadedChunks();

        if (freed > 0) {
          console.log(`✅ Freed ${formatBytes(freed)} by cleaning uploaded chunks`);
        } else {
          // No space can be freed - must stop recording
          onQuotaExceeded();
        }
      }
    }, 10000); // Check every 10 seconds

    return () => clearInterval(checkInterval);
  }
}
```

**Integration**:
```typescript
// contexts/RecordingContext.tsx
const startRecording = async (streams) => {
  // ... existing code

  // Start quota monitoring
  const stopQuotaMonitoring = await indexedDBManager.monitorQuotaDuringRecording(
    (percentUsed) => {
      // Low storage warning
      showToast(
        `Storage ${percentUsed.toFixed(0)}% full - recording may stop soon`,
        'warning'
      );
    },
    () => {
      // Quota exceeded - must stop recording
      console.error('❌ Storage quota exceeded - stopping recording');
      showToast('Storage full - recording stopped', 'error');
      stopRecording(false); // Don't finalize (incomplete recording)
    }
  );

  // Clean up when recording stops
  const originalStopRecording = stopRecording;
  stopRecording = async (shouldFinalize) => {
    stopQuotaMonitoring();
    await originalStopRecording(shouldFinalize);
  };
};
```

**Auto-Cleanup Strategy**:
```typescript
// lib/upload/UploadQueueManager.ts - Modified uploadChunk()
private async uploadChunk(chunkId: string): Promise<void> {
  // ... upload chunk to backend

  // Mark as uploaded
  await this.db.chunks.update(chunkId, { uploadStatus: 'uploaded' });

  // Immediately delete blob from IndexedDB (keep metadata)
  await this.db.chunks.update(chunkId, {
    blob: null,  // Free the large binary data
    uploadStatus: 'uploaded',
    uploadedAt: Date.now()
  });

  console.log(`[UploadQueue] Freed storage for chunk ${chunkId}`);
}
```

---

### 4.5 Fix: Socket Disconnect State Sync

**Priority**: 🔴 **HIGH** - Prevents stuck recordings

**Problem**: Socket disconnect during recording → no stop event received

**Solution**:

```typescript
// contexts/ResilientStudioContext.tsx

const ResilientStudioContext = () => {
  const { recordingState, stopRecording, startRecording } = useRecording();
  const lastKnownRecordingStateRef = useRef<'idle' | 'recording'>('idle');

  /**
   * When socket reconnects, sync recording state with backend
   */
  const syncRecordingStateAfterReconnect = useCallback(async () => {
    if (!socket || !sessionId) return;

    console.log('[Studio] 🔄 Syncing recording state after reconnect');

    // Request current recording state from backend
    socket.emit('request-recording-state', { sessionId });
  }, [socket, sessionId]);

  /**
   * Backend responds with current recording state
   */
  useEffect(() => {
    if (!socket) return;

    socket.on('recording-state-response', async (data: {
      isRecording: boolean;
      recordingId?: string;
      recordingStartTime?: number;
      sessionStartTime?: number;
    }) => {
      console.log('[Studio] Received recording state:', data);

      const localRecording = recordingState === 'recording';
      const serverRecording = data.isRecording;

      // Case 1: Server says recording, but we're not recording locally
      if (serverRecording && !localRecording) {
        console.warn('⚠️ Server says recording active, but we stopped locally - restarting');

        // Restart recording with server's recordingId
        const streams = getActiveStreams(); // Get current camera/screen/audio
        await startRecording(streams, data.recordingId, undefined, {
          sessionStartTime: data.sessionStartTime,
          recordingStartTime: data.recordingStartTime,
        });

        showToast('Recording resumed after reconnection', 'info');
      }

      // Case 2: Server says not recording, but we're recording locally
      if (!serverRecording && localRecording) {
        console.warn('⚠️ Server says recording stopped, but we\'re still recording - stopping');

        // Stop local recording (don't finalize - host already did)
        await stopRecording(false);

        showToast('Recording was stopped during disconnection', 'info');
      }

      // Case 3: States match - all good
      if (serverRecording === localRecording) {
        console.log('✅ Recording state synced correctly');
      }
    });

    return () => {
      socket.off('recording-state-response');
    };
  }, [socket, recordingState, startRecording, stopRecording]);

  /**
   * Trigger sync when socket reconnects
   */
  useEffect(() => {
    if (!socket) return;

    socket.on('connect', () => {
      console.log('[Studio] Socket reconnected');

      // Wait 1 second for session to re-establish
      setTimeout(() => {
        syncRecordingStateAfterReconnect();
      }, 1000);
    });

    return () => {
      socket.off('connect');
    };
  }, [socket, syncRecordingStateAfterReconnect]);

  // ... rest of context
};
```

**Backend Implementation** (guidance for backend team):
```typescript
// backend/socket-handlers/recording.ts

socket.on('request-recording-state', async ({ sessionId }) => {
  // Query current session state from database
  const session = await Session.findById(sessionId);

  // Check if recording is active
  const isRecording = session.recordingState === 'recording';
  const recordingId = session.currentRecordingId;

  socket.emit('recording-state-response', {
    isRecording,
    recordingId,
    recordingStartTime: session.recordingStartTime,
    sessionStartTime: session.startTime,
  });
});
```

---

### 4.6 Fix: Mid-Recording Source Addition Race Condition

**Priority**: 🟡 **MEDIUM** - Prevents screen share failures

**Problem**: React state not updated when `addSourceToRecording()` called

**Solution**:

```typescript
// components/studio/views/HostView.tsx

const handleStartScreenShare = async () => {
  try {
    console.log('[Host] Starting screen share...');

    // 1. Start screen share (returns Promise<MediaStream>)
    const screenStream = await startScreenShare();
    //     ↑ AWAIT the stream instead of relying on state

    console.log('[Host] Screen stream obtained:', screenStream.id);

    // 2. If recording, add to recording using the returned stream
    if (recordingState === 'recording') {
      console.log('[Host] Recording active - adding screen to recording');

      await addSourceToRecording('screen', screenStream);
      //                                    ↑ Use returned stream, not state

      console.log('[Host] ✅ Screen share added to recording');
    }
  } catch (error) {
    console.error('[Host] Screen share failed:', error);
    showToast('Failed to start screen share', 'error');
  }
};
```

**Update MultiStreamManager** (return stream instead of relying on state):
```typescript
// contexts/MultiStreamManager.ts (or wherever startScreenShare is defined)

/**
 * Start screen share
 * @returns Promise<MediaStream> - The screen share stream
 */
export const startScreenShare = async (): Promise<MediaStream> => {
  try {
    // Get screen stream from browser
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'monitor' },
      audio: true
    });

    console.log('[MultiStreamManager] Screen share started:', stream.id);

    // Create WebRTC player for screen share
    await createScreenPlayer(stream);

    // Update state (async, batched by React)
    setLocalScreenStream(stream);
    setIsScreenSharing(true);

    // Return stream immediately (don't wait for state update)
    return stream;

  } catch (error) {
    console.error('[MultiStreamManager] Screen share failed:', error);
    throw error;
  }
};
```

**Alternative: Use Ref Instead of State**:
```typescript
// components/studio/views/HostView.tsx
const localScreenStreamRef = useRef<MediaStream | null>(null);

const handleStartScreenShare = async () => {
  const screenStream = await startScreenShare();

  // Store in ref immediately (synchronous)
  localScreenStreamRef.current = screenStream;

  // If recording, add to recording
  if (recordingState === 'recording') {
    await addSourceToRecording('screen', localScreenStreamRef.current!);
  }
};
```

---

### 4.7 Fix: Chunk Upload Order (Optional Enhancement)

**Priority**: 🟢 **LOW** - Nice to have, not critical

**Problem**: Chunks may arrive out of order at backend

**Current Mitigation**: Backend sorts by `chunkIndex` (✅ already works)

**Enhancement**: Add optional sequential upload mode for debugging

```typescript
// lib/upload/UploadQueueManager.ts

class UploadQueueManager {
  private sequentialMode = false; // Default: concurrent uploads

  /**
   * Enable sequential upload mode (slower but guaranteed order)
   * Useful for debugging or very slow connections
   */
  enableSequentialMode(): void {
    this.sequentialMode = true;
    console.log('[UploadQueue] Sequential upload mode enabled');
  }

  /**
   * Modified processQueue to support sequential uploads
   */
  private async processQueue(): Promise<void> {
    if (this.sequentialMode) {
      // Sequential: Upload one chunk at a time
      while (this.queue.length > 0) {
        const chunkId = this.queue.shift()!;
        await this.uploadChunk(chunkId); // AWAIT each upload
      }
    } else {
      // Concurrent: Upload up to MAX_CONCURRENT_UPLOADS at once (existing logic)
      // ... existing concurrent upload code
    }
  }
}
```

**When to Use**:
- Debugging upload issues
- Very slow connections (< 1 Mbps)
- Networks with high packet loss

**Default**: Keep concurrent mode (faster, better UX)

---

### 4.8 Fix: Rapid Start/Stop Cycle UX

**Priority**: 🟡 **MEDIUM** - UX improvement

**Problem**: Rapid button clicks cause state machine errors

**Solution**:

```tsx
// components/studio/RecordingControls.tsx

export default function RecordingControls() {
  const { recordingState, startRecording, stopRecording } = useRecording();
  const [isTransitioning, setIsTransitioning] = useState(false);

  const handleStartRecording = async () => {
    setIsTransitioning(true);

    try {
      await startRecording(streams);
      showToast('Recording started', 'success');
    } catch (error) {
      console.error('Failed to start recording:', error);
      showToast(error.message || 'Failed to start recording', 'error');
    } finally {
      setIsTransitioning(false);
    }
  };

  const handleStopRecording = async () => {
    setIsTransitioning(true);

    try {
      await stopRecording(true);
      showToast('Recording stopped', 'success');
    } catch (error) {
      console.error('Failed to stop recording:', error);
      showToast(error.message || 'Failed to stop recording', 'error');
    } finally {
      setIsTransitioning(false);
    }
  };

  // Compute button states
  const canStart = recordingState === 'idle' && !isTransitioning;
  const canStop = recordingState === 'recording' && !isTransitioning;
  const isStarting = recordingState === 'initializing' ||
                     (recordingState === 'ready' && isTransitioning);
  const isStopping = recordingState === 'stopping' ||
                     (recordingState === 'recorded' && isTransitioning);

  return (
    <div className="recording-controls">
      <Button
        onClick={handleStartRecording}
        disabled={!canStart}
        loading={isStarting}
      >
        {isStarting ? 'Starting...' : 'Start Recording'}
      </Button>

      <Button
        onClick={handleStopRecording}
        disabled={!canStop}
        loading={isStopping}
        variant="danger"
      >
        {isStopping ? 'Stopping...' : 'Stop Recording'}
      </Button>

      {/* Show current state for debugging */}
      <div className="recording-state-debug">
        State: {recordingState}
      </div>
    </div>
  );
}
```

**State Machine Enhancement** (more helpful error messages):
```typescript
// lib/recording/RecordingStateMachine.ts

async transition(event: RecordingEvent): Promise<void> {
  const release = await this.mutex.acquire();

  try {
    const transition = this.transitions.find(
      t => t.from === this.currentState && t.event === event
    );

    if (!transition) {
      // ✅ Provide user-friendly error messages
      const errorMessages: Record<string, string> = {
        'initializing->stop': 'Please wait for recording to start before stopping',
        'stopping->start': 'Please wait for recording to stop before starting a new one',
        'recording->start': 'Recording is already in progress',
        'idle->stop': 'No recording to stop',
      };

      const key = `${this.currentState}->${event}`;
      const friendlyMessage = errorMessages[key] ||
        `Cannot ${event} from ${this.currentState} state`;

      throw new Error(friendlyMessage);
    }

    // ... rest of transition logic
  } finally {
    release();
  }
}
```

---

### 4.9 Fix: Waveform Generation CPU Overhead

**Priority**: 🟢 **LOW** - Performance optimization

**Problem**: Real-time waveform generation impacts low-end devices

**Solution**: Make waveform generation optional and detect device performance

```typescript
// lib/recording/LocalRecorder.ts

interface LocalRecorderOptions {
  // ... existing options
  generateWaveform?: boolean | 'auto'; // ✅ NEW: auto-detect based on device
  waveformSampleRate?: number; // ✅ NEW: configurable sample rate
}

class LocalRecorder {
  /**
   * Detect if device can handle waveform generation
   */
  private static canGenerateWaveform(): boolean {
    // Check device class
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const isLowEnd = navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2;

    // Disable on mobile or low-end devices
    if (isMobile || isLowEnd) {
      console.log('[LocalRecorder] Disabling waveform - low-end device detected');
      return false;
    }

    return true;
  }

  async start(): Promise<void> {
    // ... existing start logic

    // Determine if waveform should be generated
    let shouldGenerateWaveform = false;

    if (this.options.generateWaveform === 'auto') {
      shouldGenerateWaveform = LocalRecorder.canGenerateWaveform();
    } else if (this.options.generateWaveform === true) {
      shouldGenerateWaveform = true;
    }

    if (shouldGenerateWaveform && hasAudio) {
      this.waveformGenerator = new StreamWaveformGenerator(
        this.stream,
        (samples) => this.processWaveformChunk(samples),
        {
          sampleRate: this.options.waveformSampleRate || 10, // Default 10 Hz
        }
      );
    }
  }
}
```

**Context-Level Configuration**:
```typescript
// contexts/RecordingContext.tsx
const startRecording = async (streams) => {
  // ... existing code

  // Auto-detect waveform capability
  const recorderOptions = {
    quality: qualitySettings,
    generateWaveform: 'auto', // ✅ Auto-detect based on device
    waveformSampleRate: 10, // 10 Hz (reduce from default if needed)
  };

  // Create recorders with options
  if (streams.camera) {
    cameraRecorder = new LocalRecorder(
      streams.camera,
      'camera',
      recorderOptions,
      handleChunk
    );
  }
};
```

**User Override** (Settings panel):
```tsx
// components/studio/settings/RecordingSettingsModal.tsx
<div className="setting">
  <label>Real-time Waveform</label>
  <select value={waveformSetting} onChange={(e) => setWaveformSetting(e.target.value)}>
    <option value="auto">Auto (recommended)</option>
    <option value="enabled">Enabled</option>
    <option value="disabled">Disabled</option>
  </select>
  <p className="help-text">
    Auto mode disables waveform on low-end devices to improve performance
  </p>
</div>
```

---

### 4.10 Fix: Recording Duration Validation

**Priority**: 🟡 **MEDIUM** - Prevents resource exhaustion

**Problem**: No limits on recording duration → massive files, quota issues

**Solution**:

```typescript
// lib/recording/RecordingStateMachine.ts

interface StateMachineConfig {
  // ... existing config
  maxDurationMs?: number; // ✅ NEW: Maximum recording duration
  onDurationWarning?: (elapsed: number, max: number) => void;
  onDurationExceeded?: () => void;
}

class RecordingStateMachine {
  private recordingStartTime?: number;
  private durationCheckInterval?: NodeJS.Timeout;

  /**
   * Start duration monitoring when recording starts
   */
  async transition(event: RecordingEvent): Promise<void> {
    // ... existing transition logic

    // When entering RECORDING state
    if (toState === RecordingState.RECORDING) {
      this.recordingStartTime = Date.now();

      if (this.config.maxDurationMs) {
        this.startDurationMonitor();
      }
    }

    // When leaving RECORDING state
    if (fromState === RecordingState.RECORDING) {
      this.stopDurationMonitor();
    }
  }

  /**
   * Monitor recording duration
   */
  private startDurationMonitor(): void {
    this.durationCheckInterval = setInterval(() => {
      if (!this.recordingStartTime || !this.config.maxDurationMs) return;

      const elapsed = Date.now() - this.recordingStartTime;
      const max = this.config.maxDurationMs;
      const remaining = max - elapsed;

      // Warning at 90% of max duration
      if (remaining <= max * 0.1 && remaining > 0) {
        console.warn(`⚠️ Recording duration warning: ${formatDuration(remaining)} remaining`);

        if (this.config.onDurationWarning) {
          this.config.onDurationWarning(elapsed, max);
        }
      }

      // Exceeded max duration
      if (elapsed >= max) {
        console.error(`❌ Recording duration exceeded: ${formatDuration(elapsed)}`);

        if (this.config.onDurationExceeded) {
          this.config.onDurationExceeded();
        }

        this.stopDurationMonitor();
      }
    }, 10000); // Check every 10 seconds
  }

  private stopDurationMonitor(): void {
    if (this.durationCheckInterval) {
      clearInterval(this.durationCheckInterval);
      this.durationCheckInterval = undefined;
    }
  }
}
```

**Context Integration**:
```typescript
// contexts/RecordingContext.tsx
const stateMachine = new RecordingStateMachine({
  maxDurationMs: 4 * 60 * 60 * 1000, // 4 hours max

  onDurationWarning: (elapsed, max) => {
    const remaining = max - elapsed;
    showToast(
      `Recording will auto-stop in ${formatDuration(remaining)}`,
      'warning'
    );
  },

  onDurationExceeded: async () => {
    console.log('[Recording] Max duration reached - auto-stopping');
    showToast('Recording auto-stopped: Maximum duration reached (4 hours)', 'warning');

    // Auto-stop recording
    await stopRecording(true);
  },
});
```

**Configurable Limits** (per plan tier):
```typescript
// lib/recording/recordingSettings.ts

export const RECORDING_DURATION_LIMITS = {
  free: 1 * 60 * 60 * 1000,      // 1 hour
  pro: 4 * 60 * 60 * 1000,       // 4 hours
  enterprise: 8 * 60 * 60 * 1000, // 8 hours
};

// Usage:
const maxDuration = RECORDING_DURATION_LIMITS[userPlan] || RECORDING_DURATION_LIMITS.free;
```

---

## 5. Recommended Improvements

### 5.1 Enhanced Error Messages

**Current**: Generic error messages

**Improvement**: Context-aware error messages with recovery suggestions

```typescript
// lib/recording/RecordingErrors.ts (NEW FILE)

export class RecordingError extends Error {
  constructor(
    public code: string,
    message: string,
    public userMessage: string,
    public recovery?: string[]
  ) {
    super(message);
    this.name = 'RecordingError';
  }
}

export const RECORDING_ERRORS = {
  NO_STREAMS: new RecordingError(
    'NO_STREAMS',
    'No active streams to record',
    'Please enable your camera or microphone before starting recording',
    [
      'Click the camera icon to turn on your camera',
      'Click the microphone icon to turn on your mic',
      'Allow browser permissions if prompted',
    ]
  ),

  QUOTA_EXCEEDED: new RecordingError(
    'QUOTA_EXCEEDED',
    'Browser storage quota exceeded',
    'Your device storage is full - recording stopped',
    [
      'Free up storage space on your device',
      'Close other browser tabs using storage',
      'Wait for uploads to complete (they free space automatically)',
    ]
  ),

  NETWORK_FAILURE: new RecordingError(
    'NETWORK_FAILURE',
    'Network connection lost',
    'Upload failed - check your internet connection',
    [
      'Check your WiFi or ethernet connection',
      'Uploads will retry automatically when connection returns',
      'Your recording is safe - it\'s saved locally',
    ]
  ),

  PERMISSION_DENIED: new RecordingError(
    'PERMISSION_DENIED',
    'Camera/microphone permission denied',
    'Please allow camera and microphone access to record',
    [
      'Click the camera icon in your browser\'s address bar',
      'Select "Always allow" for camera and microphone',
      'Refresh the page and try again',
    ]
  ),
};
```

**Usage**:
```tsx
// components/studio/ErrorModal.tsx (NEW FILE)
export function ErrorModal({ error, onClose, onRetry }: Props) {
  if (!(error instanceof RecordingError)) {
    return <GenericErrorModal error={error} onClose={onClose} />;
  }

  return (
    <Modal isOpen onClose={onClose}>
      <div className="error-modal">
        <ErrorIcon />
        <h2>{error.userMessage}</h2>

        {error.recovery && (
          <div className="recovery-steps">
            <p>To fix this:</p>
            <ol>
              {error.recovery.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </div>
        )}

        <div className="actions">
          <Button onClick={onRetry}>Try Again</Button>
          <Button onClick={onClose} variant="secondary">Close</Button>
        </div>
      </div>
    </Modal>
  );
}
```

---

### 5.2 Recording Analytics

**Purpose**: Track recording quality and identify issues

```typescript
// lib/recording/RecordingAnalytics.ts (NEW FILE)

interface RecordingMetrics {
  recordingId: string;
  duration: number;
  participantCount: number;
  totalChunks: number;
  totalSize: number;
  averageUploadSpeed: number;
  failedChunks: number;
  retriedChunks: number;
  streamIssues: {
    type: string;
    timestamp: number;
    streamType: 'camera' | 'screen' | 'audio';
  }[];
  stateHistory: StateHistoryEntry[];
}

class RecordingAnalytics {
  private metrics: RecordingMetrics;

  /**
   * Track upload speed over time
   */
  trackUploadSpeed(bytes: number, durationMs: number): void {
    const speed = bytes / (durationMs / 1000); // bytes/sec
    // ... update running average
  }

  /**
   * Track stream issues
   */
  trackStreamIssue(type: string, streamType: 'camera' | 'screen' | 'audio'): void {
    this.metrics.streamIssues.push({
      type,
      timestamp: Date.now(),
      streamType,
    });
  }

  /**
   * Generate summary report
   */
  generateReport(): {
    quality: 'excellent' | 'good' | 'fair' | 'poor';
    insights: string[];
    issues: string[];
  } {
    const failureRate = this.metrics.failedChunks / this.metrics.totalChunks;
    const avgSpeed = this.metrics.averageUploadSpeed;

    const insights: string[] = [];
    const issues: string[] = [];

    // Analyze upload speed
    if (avgSpeed < 100000) { // < 100 KB/s
      issues.push('Slow upload speed detected - recording may take long to finalize');
    } else if (avgSpeed > 1000000) { // > 1 MB/s
      insights.push('Excellent upload speed - recording finalized quickly');
    }

    // Analyze failure rate
    if (failureRate > 0.1) { // > 10% failures
      issues.push('High chunk failure rate - check network stability');
    }

    // Analyze stream issues
    if (this.metrics.streamIssues.length > 0) {
      const issueTypes = groupBy(this.metrics.streamIssues, 'type');
      issues.push(`Stream issues detected: ${Object.keys(issueTypes).join(', ')}`);
    }

    // Determine overall quality
    let quality: 'excellent' | 'good' | 'fair' | 'poor';
    if (issues.length === 0) {
      quality = 'excellent';
    } else if (issues.length <= 2) {
      quality = 'good';
    } else if (issues.length <= 4) {
      quality = 'fair';
    } else {
      quality = 'poor';
    }

    return { quality, insights, issues };
  }
}
```

**Display After Recording**:
```tsx
// components/studio/RecordingSummaryModal.tsx
export function RecordingSummaryModal({ recordingId }: Props) {
  const analytics = useRecordingAnalytics(recordingId);
  const report = analytics.generateReport();

  return (
    <Modal>
      <h2>Recording Complete</h2>

      <div className={`quality-badge quality-${report.quality}`}>
        {report.quality.toUpperCase()}
      </div>

      <div className="metrics">
        <Metric label="Duration" value={formatDuration(analytics.duration)} />
        <Metric label="Participants" value={analytics.participantCount} />
        <Metric label="Total Size" value={formatBytes(analytics.totalSize)} />
        <Metric label="Upload Speed" value={formatSpeed(analytics.averageUploadSpeed)} />
      </div>

      {report.insights.length > 0 && (
        <div className="insights">
          <h3>✅ What Went Well</h3>
          <ul>
            {report.insights.map((insight, i) => (
              <li key={i}>{insight}</li>
            ))}
          </ul>
        </div>
      )}

      {report.issues.length > 0 && (
        <div className="issues">
          <h3>⚠️ Issues Detected</h3>
          <ul>
            {report.issues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
```

---

### 5.3 Adaptive Quality Adjustment

**Purpose**: Automatically adjust recording quality based on network conditions

```typescript
// lib/recording/AdaptiveRecordingQuality.ts (NEW FILE)

class AdaptiveRecordingQuality {
  private uploadSpeedHistory: number[] = [];
  private qualityLevel: 'high' | 'medium' | 'low';

  /**
   * Monitor upload speed and suggest quality adjustments
   */
  monitorAndAdapt(
    currentSpeed: number,
    onQualitySuggestion: (newQuality: QualityPreset) => void
  ): void {
    this.uploadSpeedHistory.push(currentSpeed);

    // Keep last 10 measurements
    if (this.uploadSpeedHistory.length > 10) {
      this.uploadSpeedHistory.shift();
    }

    const avgSpeed = average(this.uploadSpeedHistory);

    // Determine recommended quality based on speed
    let recommendedQuality: 'high' | 'medium' | 'low';

    if (avgSpeed >= 2000000) { // >= 2 MB/s
      recommendedQuality = 'high'; // Can handle 4K
    } else if (avgSpeed >= 1000000) { // >= 1 MB/s
      recommendedQuality = 'medium'; // 1080p
    } else {
      recommendedQuality = 'low'; // 720p
    }

    // Only suggest change if significantly different
    if (recommendedQuality !== this.qualityLevel) {
      console.log(`[AdaptiveQuality] Suggesting quality change: ${this.qualityLevel} → ${recommendedQuality}`);

      const preset = this.getPresetForLevel(recommendedQuality);
      onQualitySuggestion(preset);

      this.qualityLevel = recommendedQuality;
    }
  }
}
```

**Integration**:
```typescript
// contexts/RecordingContext.tsx
const adaptiveQuality = new AdaptiveRecordingQuality();

// Monitor upload speed
uploadQueueManager.onUploadProgress((stats) => {
  adaptiveQuality.monitorAndAdapt(stats.currentSpeed, (newQuality) => {
    // Show suggestion to user
    showToast(
      `Consider switching to ${newQuality.name} quality for better upload performance`,
      'info',
      {
        action: {
          label: 'Switch Quality',
          onClick: () => updateQualitySettings(newQuality),
        },
      }
    );
  });
});
```

---

### 5.4 Participant Readiness Check

**Purpose**: Ensure all participants are ready before starting recording

```typescript
// contexts/ResilientStudioContext.tsx

interface ParticipantReadiness {
  userId: string;
  isReady: boolean;
  streams: {
    camera: boolean;
    audio: boolean;
  };
  networkQuality: 'excellent' | 'good' | 'fair' | 'poor';
}

const checkParticipantReadiness = (): Map<string, ParticipantReadiness> => {
  const readiness = new Map<string, ParticipantReadiness>();

  participants.forEach((p, userId) => {
    const hasCamera = !!p.cameraStream && p.isCameraOn;
    const hasAudio = !!p.cameraStream && p.isMicOn;
    const hasAtLeastOneStream = hasCamera || hasAudio;

    // Estimate network quality based on connection state
    let networkQuality: 'excellent' | 'good' | 'fair' | 'poor' = 'excellent';
    if (p.connectionState === 'connecting') {
      networkQuality = 'fair';
    } else if (p.reconnectingSince) {
      networkQuality = 'poor';
    }

    readiness.set(userId, {
      userId,
      isReady: hasAtLeastOneStream && p.connectionState === 'connected',
      streams: {
        camera: hasCamera,
        audio: hasAudio,
      },
      networkQuality,
    });
  });

  return readiness;
};
```

**Pre-Recording Check UI**:
```tsx
// components/studio/PreRecordingCheckModal.tsx
export function PreRecordingCheckModal({ onStart, onCancel }: Props) {
  const { participants } = useResilientStudio();
  const readiness = checkParticipantReadiness();

  const allReady = Array.from(readiness.values()).every(r => r.isReady);

  return (
    <Modal>
      <h2>Ready to Record?</h2>

      <div className="participants-status">
        {Array.from(readiness.values()).map((r) => (
          <div key={r.userId} className="participant-readiness">
            <Avatar userId={r.userId} />

            <div className="streams">
              {r.streams.camera ? <CameraIcon /> : <CameraOffIcon />}
              {r.streams.audio ? <MicIcon /> : <MicOffIcon />}
            </div>

            <div className={`network-quality quality-${r.networkQuality}`}>
              {r.networkQuality}
            </div>

            {r.isReady ? (
              <CheckIcon className="ready" />
            ) : (
              <WarningIcon className="not-ready" />
            )}
          </div>
        ))}
      </div>

      {!allReady && (
        <div className="warning">
          ⚠️ Some participants are not ready. You can still start, but their audio/video may not be recorded.
        </div>
      )}

      <div className="actions">
        <Button onClick={onStart} disabled={!allReady}>
          Start Recording
        </Button>
        <Button onClick={onCancel} variant="secondary">
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
```

---

## 6. Implementation Roadmap

### Phase 1: Critical Fixes (1-2 weeks)
**Goal**: Fix bugs that can cause recording failures

1. ✅ **Fix Upload Completion Timeout** (4.1)
   - Remove hardcoded 3-minute timeout
   - Add indefinite wait with progress UI
   - Show "Successfully uploaded ✔" confirmation

2. ✅ **Fix IndexedDB Quota Management** (4.4)
   - Add quota monitoring
   - Auto-cleanup uploaded chunks
   - Show storage warnings

3. ✅ **Fix Socket Disconnect State Sync** (4.5)
   - Add recording state sync on reconnect
   - Prevent stuck recordings

4. ✅ **Fix Mid-Recording Source Addition Race** (4.6)
   - Return stream from startScreenShare()
   - Use returned value instead of state

### Phase 2: UX Improvements (1-2 weeks)
**Goal**: Match Riverside.fm's user experience

5. ✅ **Add Upload Progress UI** (4.2)
   - Sidebar with per-participant upload %
   - Real-time upload stats
   - "Successfully uploaded ✔" badges

6. ✅ **Add Manual Upload Pause/Resume** (4.3)
   - Global pause/resume button
   - Per-participant pause (host only)
   - Bandwidth management

7. ✅ **Fix Rapid Start/Stop UX** (4.8)
   - Disable buttons during transitions
   - Show loading states
   - Better error messages

8. ✅ **Add Recording Duration Validation** (4.10)
   - Max duration limits (1-8 hours based on plan)
   - 90% warning
   - Auto-stop at limit

### Phase 3: Reliability Enhancements (1 week)
**Goal**: Handle edge cases gracefully

9. ✅ **Enhanced Error Messages** (5.1)
   - Context-aware error messages
   - Recovery suggestions
   - Better error modal

10. ✅ **Waveform Generation Optimization** (4.9)
    - Auto-detect device capability
    - Configurable sample rate
    - User override in settings

### Phase 4: Analytics & Monitoring (1 week)
**Goal**: Provide visibility into recording quality

11. ✅ **Recording Analytics** (5.2)
    - Track upload speed, failures, issues
    - Generate quality report
    - Post-recording summary modal

12. ✅ **Participant Readiness Check** (5.4)
    - Pre-recording readiness UI
    - Network quality indicators
    - Stream validation

### Phase 5: Advanced Features (Optional, 1-2 weeks)
**Goal**: Exceed Riverside.fm with unique features

13. ✅ **Adaptive Quality Adjustment** (5.3)
    - Monitor network speed
    - Suggest quality changes
    - Auto-adapt for optimal performance

14. ✅ **Sequential Upload Mode** (4.7)
    - Optional guaranteed-order uploads
    - Debugging mode
    - Slow connection optimization

---

## 7. Testing Plan

### 7.1 Unit Tests

```typescript
// __tests__/RecordingStateMachine.test.ts
describe('RecordingStateMachine', () => {
  it('should prevent concurrent transitions with mutex', async () => {
    const machine = new RecordingStateMachine();

    // Start two transitions simultaneously
    const promise1 = machine.transition(RecordingEvent.INITIALIZE);
    const promise2 = machine.transition(RecordingEvent.INITIALIZE);

    // Second should wait for first to complete
    // ...
  });

  it('should handle error state recovery', async () => {
    const machine = new RecordingStateMachine();

    await machine.transition(RecordingEvent.INITIALIZE);
    await machine.transition(RecordingEvent.ERROR);
    await machine.transition(RecordingEvent.INITIALIZE); // Should work now

    expect(machine.getState()).toBe(RecordingState.INITIALIZING);
  });
});
```

### 7.2 Integration Tests

```typescript
// __tests__/DistributedRecording.test.ts
describe('Distributed Recording', () => {
  it('should sync recording across multiple participants', async () => {
    const host = await createTestParticipant('host');
    const guest1 = await createTestParticipant('guest');
    const guest2 = await createTestParticipant('guest');

    // Host starts recording
    await host.startRecording();

    // Wait for socket broadcast
    await waitFor(() => {
      expect(guest1.recordingState).toBe('recording');
      expect(guest2.recordingState).toBe('recording');
    });

    // All should have same recordingId
    expect(guest1.recordingId).toBe(host.recordingId);
    expect(guest2.recordingId).toBe(host.recordingId);
  });

  it('should handle host crash and migration', async () => {
    // ... test host crash scenario
  });
});
```

### 7.3 E2E Tests (Playwright)

```typescript
// e2e/recording.spec.ts
test('complete recording flow', async ({ page }) => {
  // Join session
  await page.goto('/studio/test-session');

  // Start recording
  await page.click('[data-testid="start-recording"]');
  await expect(page.locator('.recording-indicator')).toBeVisible();

  // Wait 30 seconds (create chunks)
  await page.waitForTimeout(30000);

  // Stop recording
  await page.click('[data-testid="stop-recording"]');

  // Wait for upload completion
  await expect(page.locator('.upload-progress-modal')).toBeVisible();
  await expect(page.locator('.upload-complete')).toBeVisible({ timeout: 60000 });

  // Verify chunks uploaded
  const chunks = await getRecordingChunks(recordingId);
  expect(chunks.length).toBeGreaterThan(0);
});

test('recording with slow network', async ({ page, context }) => {
  // Throttle network to 2 Mbps
  await context.route('**', route => {
    route.continue({ throttle: { download: 2000000, upload: 2000000 } });
  });

  // ... test recording with throttled network
});
```

### 7.4 Manual Testing Checklist

- [ ] Recording with camera ON, mic ON
- [ ] Recording with camera OFF, mic ON (audio-only)
- [ ] Recording with camera ON, mic OFF (video-only)
- [ ] Recording with screen share
- [ ] Mid-recording screen share addition
- [ ] Mid-recording camera toggle
- [ ] Mid-recording mic toggle
- [ ] Browser refresh during recording
- [ ] Browser crash simulation (force quit)
- [ ] Network disconnect during recording
- [ ] Network throttling (2 Mbps, 5 Mbps)
- [ ] Multiple participants (2, 5, 10)
- [ ] Late joiner mid-recording
- [ ] Host crash and migration
- [ ] Rapid start/stop clicks
- [ ] Device change mid-recording
- [ ] Permission revocation mid-recording
- [ ] Storage quota exhaustion
- [ ] Long recording (> 1 hour)
- [ ] Tab sleep/wake

---

## 8. Conclusion

### Summary

Our distributed recording architecture closely follows Riverside.fm's proven patterns with several enhancements:

**Strengths**:
- ✅ Formal state machine prevents race conditions
- ✅ Comprehensive crash recovery
- ✅ Host migration for reliability
- ✅ Late joiner synchronization
- ✅ Stream health monitoring
- ✅ Audio-first upload priority
- ✅ Multi-source support (camera, screen, HDMI, audio)

**Critical Fixes Needed**:
- ⚠️ Upload completion timeout too short
- ⚠️ No upload progress UI
- ⚠️ No manual upload pause/resume
- ⚠️ IndexedDB quota management
- ⚠️ Socket disconnect state sync
- ⚠️ Mid-recording source addition race condition

**Recommended Enhancements**:
- 🚀 Enhanced error messages with recovery suggestions
- 🚀 Recording analytics and quality reporting
- 🚀 Adaptive quality based on network conditions
- 🚀 Participant readiness check
- 🚀 Waveform generation optimization

### Next Steps

1. **Review this document** with the team
2. **Prioritize fixes** based on user impact
3. **Implement Phase 1** (critical fixes) first
4. **Test thoroughly** with manual checklist
5. **Deploy Phase 2** (UX improvements)
6. **Monitor analytics** after deployment
7. **Iterate** based on user feedback

### Comparison Verdict

**vs Riverside.fm**: We match their core architecture (local recording + progressive upload) and exceed in several areas (state management, host migration, late joiners). Main gaps are UX features (upload progress UI, manual pause/resume) which are straightforward to implement.

**Production Readiness**: After implementing Phase 1 fixes, we'll be production-ready for most scenarios. Phases 2-4 bring us to feature parity with Riverside.fm and beyond.

---

**Document Version**: 1.0
**Last Updated**: 2025-11-18
**Status**: Ready for Review
