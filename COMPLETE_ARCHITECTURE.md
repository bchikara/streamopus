# Opus Studio - Complete Professional Architecture

## 🎯 Goal
Build a production-grade platform that combines:
1. **Real-time video conferencing** (like Zoom)
2. **Multi-track local recording** (like Riverside.fm)
3. **Multi-platform streaming** (like StreamYard/Restream)

---

## 📊 Complete Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│ PARTICIPANT BROWSER                                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  1. Camera + Mic Capture                                        │
│     └─ getUserMedia()                                           │
│                                                                 │
│  2. Background Processing                                       │
│     └─ Canvas (blur/background image)                          │
│                                                                 │
│  3A. LIVE STREAMING (Real-time)                                │
│      └─ WebRTC → MediaMTX (WHIP)                               │
│                                                                 │
│  3B. LOCAL RECORDING (High quality)                            │
│      └─ MediaRecorder (WebM, high bitrate)                     │
│      └─ Save chunks to IndexedDB                               │
│      └─ Upload to S3/Cloud Storage                             │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────────┐
│ MEDIAMTX (SFU)                                                  │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  - Receives WebRTC streams (WHIP)                              │
│  - Forwards to all participants (WHEP)                         │
│  - Provides RTMP output for streaming                          │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
           │                                    │
           ▼                                    ▼
    ┌─────────────┐                  ┌─────────────────────┐
    │ OTHER       │                  │ STREAM COMPOSITOR   │
    │ PARTICIPANTS│                  │ (FFmpeg)            │
    │ (WHEP)      │                  └─────────────────────┘
    └─────────────┘                            │
                                               ├─ YouTube Live
                                               ├─ Facebook Live
                                               ├─ Instagram Live
                                               ├─ Twitch
                                               └─ Custom RTMP
```

---

## 🎬 Recording Architecture (Multi-Track)

### How Riverside.fm Does It:

```
┌─────────────────────────────────────────────────────────────────┐
│ RECORDING FLOW                                                  │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│ 1. Each participant records LOCALLY                            │
│    - MediaRecorder with highest quality settings              │
│    - Save to IndexedDB every 5 seconds                        │
│    - Upload chunks in background to cloud                     │
│                                                                 │
│ 2. Backend tracks all recordings                              │
│    - Session recording manifest                               │
│    - Track metadata (participant, timestamps, quality)        │
│                                                                 │
│ 3. Post-session processing                                    │
│    - Download all participant tracks                          │
│    - Sync tracks using timestamps                            │
│    - FFmpeg composite into final video                        │
│    - Generate multiple outputs (individual, mixed, etc.)      │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### Database Schema:

```typescript
// Recording Model
interface Recording {
  _id: ObjectId;
  sessionId: ObjectId;
  status: 'recording' | 'processing' | 'completed' | 'failed';

  // Individual tracks (one per participant)
  tracks: {
    participantId: ObjectId;
    userId: ObjectId;
    userName: string;

    // Local recording
    localRecording: {
      status: 'uploading' | 'uploaded' | 'failed';
      chunks: {
        sequenceNumber: number;
        s3Key: string;
        s3Url: string;
        duration: number;
        size: number;
        uploadedAt: Date;
      }[];
      totalDuration: number;
      totalSize: number;
      quality: {
        videoBitrate: number;
        audioBitrate: number;
        resolution: string;
        fps: number;
        codec: string;
      };
    };

    // Metadata
    joinedAt: Date;
    leftAt: Date;

    // Processed output
    processedFile?: {
      s3Key: string;
      s3Url: string;
      format: string;
      size: number;
    };
  }[];

  // Composite outputs
  outputs: {
    type: 'mixed' | 'gallery' | 'speaker' | 'individual';
    s3Key: string;
    s3Url: string;
    duration: number;
    size: number;
    format: string;
    resolution: string;
    processedAt: Date;
  }[];

  startedAt: Date;
  endedAt?: Date;
  processingStartedAt?: Date;
  processingCompletedAt?: Date;
}
```

---

## 📡 Live Streaming Architecture

### How StreamYard/Restream Does It:

```
┌─────────────────────────────────────────────────────────────────┐
│ STREAMING FLOW                                                  │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│ 1. MediaMTX receives all participant streams (WebRTC)         │
│                                                                 │
│ 2. FFmpeg Compositor reads from MediaMTX                      │
│    - Subscribes to all participant streams via RTSP/WebRTC    │
│    - Composes video layout (gallery, speaker, etc.)           │
│    - Adds overlays (logos, names, lower thirds)               │
│    - Mixes audio                                              │
│                                                                 │
│ 3. FFmpeg outputs to multiple RTMP destinations               │
│    - Transcodes once, streams to multiple platforms           │
│    - Each platform gets optimized settings                    │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### FFmpeg Compositor Command:

```bash
ffmpeg \
  # Input: All participant streams from MediaMTX
  -i http://localhost:8889/studio_session_user1/index.m3u8 \
  -i http://localhost:8889/studio_session_user2/index.m3u8 \
  -i http://localhost:8889/studio_session_user3/index.m3u8 \

  # Video layout (2x2 grid)
  -filter_complex "
    [0:v]scale=960:540[v0];
    [1:v]scale=960:540[v1];
    [2:v]scale=960:540[v2];
    nullsrc=size=1920x1080[base];
    [base][v0]overlay=0:0[tmp1];
    [tmp1][v1]overlay=960:0[tmp2];
    [tmp2][v2]overlay=0:540[vout];

    # Audio mix
    [0:a][1:a][2:a]amix=inputs=3[aout]
  " \

  # YouTube output
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset veryfast -b:v 4500k \
  -c:a aac -b:a 128k \
  -f flv rtmp://a.rtmp.youtube.com/live2/YOUR_STREAM_KEY \

  # Facebook output
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset veryfast -b:v 4000k \
  -c:a aac -b:a 128k \
  -f flv rtmps://live-api-s.facebook.com:443/rtmp/YOUR_STREAM_KEY \

  # Twitch output
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset veryfast -b:v 3500k \
  -c:a aac -b:a 160k \
  -f flv rtmp://live.twitch.tv/app/YOUR_STREAM_KEY
```

---

## 💾 Database Schema (Complete)

### Session Model (Updated):

```typescript
interface Session {
  _id: ObjectId;
  userId: ObjectId; // Host
  name: string;

  // Status
  status: 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled';
  startedAt?: Date;
  endedAt?: Date;

  // Recording
  recording: {
    enabled: boolean;
    status: 'stopped' | 'recording' | 'processing' | 'completed';
    recordingId?: ObjectId; // Reference to Recording model
    localRecordingEnabled: boolean; // High-quality local tracks
  };

  // Live streaming
  streaming: {
    enabled: boolean;
    status: 'stopped' | 'starting' | 'live' | 'error';
    destinations: {
      platform: 'youtube' | 'facebook' | 'instagram' | 'twitch' | 'custom';
      enabled: boolean;
      streamKey: string;
      streamUrl: string;
      status: 'connected' | 'disconnected' | 'error';
      startedAt?: Date;
      viewerCount?: number;
    }[];
  };

  // Participants
  participants: {
    userId: ObjectId | string;
    socketId: string;
    role: 'host' | 'producer' | 'guest';
    status: 'waiting_room' | 'connected' | 'disconnected';

    // Streams
    webrtcStreamPath: string; // For live viewing
    localRecordingStatus?: 'recording' | 'paused' | 'stopped';

    // Media state
    isCameraOn: boolean;
    isMicOn: boolean;
  }[];

  // Settings
  settings: {
    waitingRoomEnabled: boolean;
    layout: 'gallery' | 'speaker' | 'custom';
    maxParticipants: number;
  };
}
```

### StreamingDestination Model (New):

```typescript
interface StreamingDestination {
  _id: ObjectId;
  sessionId: ObjectId;

  platform: 'youtube' | 'facebook' | 'instagram' | 'twitch' | 'linkedin' | 'custom';

  // Credentials
  streamKey: string;
  streamUrl: string;
  serverUrl: string; // For custom RTMP

  // Status
  status: 'stopped' | 'starting' | 'live' | 'error';
  enabled: boolean;

  // Metadata
  title?: string;
  description?: string;

  // Analytics
  startedAt?: Date;
  endedAt?: Date;
  viewerCount: number;
  peakViewerCount: number;

  // Health
  bitrate?: number;
  droppedFrames: number;
  errors: {
    timestamp: Date;
    code: string;
    message: string;
  }[];
}
```

---

## 🏗️ Implementation Plan

### Phase 1: Core Streaming (Week 1)
1. ✅ WebRTC streaming with MediaMTX
2. ✅ Background effects (blur/image)
3. ✅ Database schema updates
4. 🔲 Update StudioContext to use WebRTC
5. 🔲 WebRTC player component
6. 🔲 Session state management

### Phase 2: Local Recording (Week 2)
7. 🔲 Browser-based MediaRecorder
8. 🔲 IndexedDB chunk storage
9. 🔲 Background upload to S3
10. 🔲 Upload progress tracking
11. 🔲 Recording manifest tracking
12. 🔲 Post-session track download

### Phase 3: Recording Processing (Week 3)
13. 🔲 FFmpeg track synchronization
14. 🔲 Multi-track composition
15. 🔲 Multiple output generation
16. 🔲 Processing queue with Bull
17. 🔲 Progress notifications
18. 🔲 Download/export options

### Phase 4: Live Streaming (Week 4)
19. 🔲 FFmpeg stream compositor
20. 🔲 Multi-platform RTMP output
21. 🔲 Layout engine (gallery/speaker)
22. 🔲 Overlay system (logos, names)
23. 🔲 Stream health monitoring
24. 🔲 Platform integrations (YouTube, FB, etc.)

### Phase 5: Production Ready (Week 5)
25. 🔲 Error recovery & reconnection
26. 🔲 Quality adaptation
27. 🔲 Analytics & monitoring
28. 🔲 Load testing
29. 🔲 Documentation
30. 🔲 Deployment

---

## 🎯 Recommended Architecture

Based on what Zoom, Riverside, and StreamYard do:

```
┌────────────────────────────────────────────────────────────────┐
│ RECOMMENDED STACK                                              │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ 1. Real-time Communication                                    │
│    - MediaMTX (WebRTC SFU)                                    │
│    - Sub-second latency                                       │
│                                                                │
│ 2. High-Quality Recording                                     │
│    - Browser MediaRecorder (local)                            │
│    - AWS S3 (cloud storage)                                   │
│    - FFmpeg (post-processing)                                 │
│                                                                │
│ 3. Live Streaming                                             │
│    - FFmpeg compositor                                        │
│    - Multi-platform RTMP output                               │
│    - OBS-like scene management                                │
│                                                                │
│ 4. Backend Services                                           │
│    - Node.js + Express                                        │
│    - Bull queues for processing                               │
│    - MongoDB for metadata                                     │
│    - Redis for real-time state                                │
│                                                                │
└────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Let's Start Building

**Question:** Should we proceed with this complete architecture, or do you want to focus on one specific feature first?

**Recommendation:** Start with Phase 1 (Core Streaming), get it working perfectly, then add recording and live streaming features incrementally.

What do you think?
