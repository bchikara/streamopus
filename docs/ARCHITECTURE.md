# 🏗️ Opus Technical Architecture

## Overview

Opus is built as a **cloud-native, microservices architecture** optimized for real-time video processing and collaboration.

---

## 🎯 Core Innovation: Progressive Upload & Processing

### The Problem with Riverside.fm
```
Traditional Flow (Riverside):
1. User records 60min podcast
2. Recording stops → Upload starts (15-30min wait)
3. Upload completes → Processing starts (10-20min)
4. Total time: 60min + 30min + 20min = 110 minutes

User can't do ANYTHING for 50 minutes after recording!
```

### Opus Solution: Parallel Processing
```
Opus Flow:
1. User starts recording
   ├─ Records 4K to browser IndexedDB (local)
   ├─ Streams 1080p chunks to cloud every 10 seconds
   └─ Cloud processes chunks as they arrive

2. Background pipeline (while recording):
   ├─ Chunk 1 (0-10s): Upload → Transcode → Transcribe
   ├─ Chunk 2 (10-20s): Upload → Transcode → Transcribe
   ├─ Chunk 3 (20-30s): Upload → Transcode → Transcribe
   └─ ... continues in parallel

3. Recording stops at 60min:
   ├─ 90% already processed
   ├─ Final stitching: 2-3 minutes
   └─ User can export in 5 minutes total!

Time saved: 45 minutes per session!
```

---

## 📊 System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        USERS                                 │
│                  (Browser / Mobile App)                      │
└────────────┬────────────────────────────────────────────────┘
             │
             ▼
┌─────────────────────────────────────────────────────────────┐
│                   CLOUDFLARE CDN                             │
│              (Global Edge Network)                           │
│  • Static assets (JS, CSS, images)                          │
│  • API request routing                                       │
│  • DDoS protection                                           │
└────────────┬────────────────────────────────────────────────┘
             │
       ┌─────┴─────┐
       │           │
       ▼           ▼
┌─────────────┐ ┌──────────────────┐
│  FRONTEND   │ │   BACKEND API    │
│  (Next.js)  │ │  (Node + TS)     │
│             │ │                  │
│ • Landing   │ │ • REST API       │
│ • Dashboard │ │ • WebSocket      │
│ • Studio    │ │ • Auth (JWT)     │
│ • Editor    │ │ • Payments       │
└─────────────┘ └────────┬─────────┘
                         │
          ┌──────────────┼──────────────┐
          │              │              │
          ▼              ▼              ▼
┌──────────────┐ ┌─────────────┐ ┌──────────────┐
│  PostgreSQL  │ │    Redis    │ │   BullMQ     │
│  (Database)  │ │   (Cache)   │ │  (Queue)     │
│              │ │             │ │              │
│ • Users      │ │ • Sessions  │ │ • Jobs       │
│ • Sessions   │ │ • Tokens    │ │ • Workers    │
│ • Recordings │ │ • Realtime  │ │ • Scheduler  │
└──────────────┘ └─────────────┘ └──────┬───────┘
                                         │
          ┌──────────────────────────────┤
          │                              │
          ▼                              ▼
┌──────────────────┐          ┌─────────────────────┐
│ MEDIA PROCESSOR  │          │    AI SERVICE       │
│   (Python)       │          │    (Python)         │
│                  │          │                     │
│ • FFmpeg         │          │ • Whisper (ASR)     │
│ • Transcoding    │          │ • GPT-4 (chapters)  │
│ • Chunk stitching│          │ • Speaker detection │
│ • Multi-track    │          │ • Noise removal     │
│ • Export         │          │ • Auto-director     │
└────────┬─────────┘          └───────────┬─────────┘
         │                                │
         │                                │
         ▼                                ▼
┌──────────────────────────────────────────────────┐
│           OBJECT STORAGE (S3 / R2)               │
│                                                  │
│ • Raw recordings (4K chunks)                     │
│ • Processed videos (1080p, 720p, 480p)          │
│ • Thumbnails & previews                          │
│ • Transcripts & metadata                         │
│ • User uploads                                   │
└──────────────────────────────────────────────────┘
```

---

## 🎥 Recording Flow (Detailed)

### 1. Pre-Recording Setup
```javascript
Browser:
1. User clicks "New Recording"
2. Request mic/camera permissions
3. Test devices (audio levels, video preview)
4. Create WebRTC peer connections
5. Join waiting room

Backend:
1. Create session record in DB
2. Generate unique session ID
3. Allocate WebRTC room
4. Initialize upload bucket
5. Prepare processing queue
```

### 2. Recording in Progress
```javascript
Browser (every 10 seconds):
1. Capture 10-second MediaRecorder chunk
2. Store in IndexedDB (local 4K copy)
3. Create 1080p version
4. Upload chunk to backend via WebSocket
5. Continue recording next chunk

Backend (on chunk received):
1. Store raw chunk in S3
2. Add to processing queue
3. Notify media processor
4. Update session metadata
5. Broadcast status to all participants

Media Processor (async):
1. Transcode chunk to multiple formats
   - 1080p (high quality preview)
   - 720p (mobile)
   - 480p (low bandwidth)
2. Extract audio track
3. Normalize audio levels
4. Generate thumbnail
5. Store processed chunks
6. Update progress in Redis

AI Service (async):
1. Transcribe audio chunk
2. Detect speakers
3. Analyze conversation topics
4. Update real-time transcript
5. Mark potential highlights
```

### 3. Real-Time Preview (The Magic!)
```javascript
WebRTC Live Mixing:

Host Browser:
├─ Sends own video + audio
└─ Receives guest video + audio

Cloud Mixer (MediaMTX/Janus):
├─ Receives all participant streams
├─ Mixes into single composed stream
├─ Applies layouts (PiP, side-by-side, etc.)
└─ Streams back to all participants

All Participants See:
└─ Real-time preview of final output
   (with layout, graphics, effects)

This is UNIQUE - Riverside doesn't have this!
```

### 4. Post-Recording
```javascript
User clicks "Stop":

1. Stop MediaRecorder
2. Upload final chunks
3. Signal backend recording complete
4. Show "Processing..." UI

Backend:
1. Mark session as complete
2. Trigger final processing job
3. Wait for all chunks processed
4. Stitch chunks together
5. Generate final exports
6. Notify user via email/push

User Experience:
├─ 90% already processed during recording
├─ Final stitching: 2-3 minutes
├─ Can start editing immediately
└─ Export ready in ~5 minutes total
```

---

## 🗄️ Database Schema

### Users Table
```sql
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255),
  name VARCHAR(255),
  avatar_url TEXT,
  subscription_tier VARCHAR(50) DEFAULT 'free',
  subscription_status VARCHAR(50),
  stripe_customer_id VARCHAR(255),
  storage_used_bytes BIGINT DEFAULT 0,
  storage_limit_bytes BIGINT DEFAULT 5368709120, -- 5GB
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_stripe ON users(stripe_customer_id);
```

### Sessions Table
```sql
CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_id UUID REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  status VARCHAR(50) DEFAULT 'draft', -- draft, recording, processing, ready, failed
  recording_started_at TIMESTAMP,
  recording_ended_at TIMESTAMP,
  duration_seconds INT,
  participant_count INT DEFAULT 1,
  settings JSONB DEFAULT '{}',
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_sessions_owner ON sessions(owner_id);
CREATE INDEX idx_sessions_status ON sessions(status);
CREATE INDEX idx_sessions_created ON sessions(created_at DESC);
```

### Participants Table
```sql
CREATE TABLE participants (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID REFERENCES sessions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  name VARCHAR(255) NOT NULL,
  role VARCHAR(50) DEFAULT 'guest', -- host, co-host, guest
  join_token VARCHAR(255) UNIQUE,
  joined_at TIMESTAMP,
  left_at TIMESTAMP,
  audio_track_url TEXT,
  video_track_url TEXT,
  metadata JSONB DEFAULT '{}'
);

CREATE INDEX idx_participants_session ON participants(session_id);
CREATE INDEX idx_participants_token ON participants(join_token);
```

### Recordings Table
```sql
CREATE TABLE recordings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID REFERENCES sessions(id) ON DELETE CASCADE,
  participant_id UUID REFERENCES participants(id),
  track_type VARCHAR(50) NOT NULL, -- video, audio, screen
  quality VARCHAR(50) NOT NULL, -- 4k, 1080p, 720p, 480p
  file_path TEXT NOT NULL,
  file_size_bytes BIGINT,
  duration_seconds INT,
  codec VARCHAR(50),
  bitrate_kbps INT,
  resolution VARCHAR(20),
  status VARCHAR(50) DEFAULT 'uploading', -- uploading, processing, ready, failed
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_recordings_session ON recordings(session_id);
CREATE INDEX idx_recordings_status ON recordings(status);
```

### Chunks Table (Temporary during recording)
```sql
CREATE TABLE chunks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  recording_id UUID REFERENCES recordings(id) ON DELETE CASCADE,
  sequence_number INT NOT NULL,
  file_path TEXT NOT NULL,
  file_size_bytes BIGINT,
  duration_ms INT,
  upload_complete BOOLEAN DEFAULT FALSE,
  processed BOOLEAN DEFAULT FALSE,
  transcribed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_chunks_recording ON chunks(recording_id, sequence_number);
```

### Transcripts Table
```sql
CREATE TABLE transcripts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID REFERENCES sessions(id) ON DELETE CASCADE,
  participant_id UUID REFERENCES participants(id),
  start_time_ms INT NOT NULL,
  end_time_ms INT NOT NULL,
  text TEXT NOT NULL,
  confidence FLOAT,
  words JSONB DEFAULT '[]',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_transcripts_session ON transcripts(session_id);
```

---

## 🔐 Authentication & Authorization

### JWT Token Structure
```javascript
{
  "sub": "user-uuid",
  "email": "user@example.com",
  "role": "user",
  "tier": "pro",
  "iat": 1234567890,
  "exp": 1234571490
}
```

### OAuth Providers
- Google
- GitHub
- Apple (future)

### Permissions System
```javascript
const permissions = {
  'free': {
    maxRecordingHours: 2,
    maxParticipants: 2,
    maxQuality: '720p',
    aiFeatures: ['transcription'],
    storageGB: 5
  },
  'creator': {
    maxRecordingHours: 10,
    maxParticipants: 4,
    maxQuality: '1080p',
    aiFeatures: ['transcription', 'chapters', 'highlights', 'noise-removal'],
    storageGB: 50
  },
  'pro': {
    maxRecordingHours: -1, // unlimited
    maxParticipants: 8,
    maxQuality: '4k',
    aiFeatures: ['all'],
    storageGB: 200
  }
};
```

---

## 🎨 Frontend Architecture (Next.js 14)

```
frontend/
├── app/
│   ├── (auth)/
│   │   ├── login/
│   │   ├── signup/
│   │   └── forgot-password/
│   ├── (dashboard)/
│   │   ├── dashboard/
│   │   ├── recordings/
│   │   ├── settings/
│   │   └── billing/
│   ├── studio/
│   │   └── [sessionId]/
│   ├── editor/
│   │   └── [recordingId]/
│   └── api/
│       └── (API routes)
├── components/
│   ├── ui/ (shadcn/ui components)
│   ├── studio/
│   │   ├── DeviceSelector.tsx
│   │   ├── ParticipantGrid.tsx
│   │   ├── RecordingControls.tsx
│   │   └── RealTimePreview.tsx
│   ├── editor/
│   │   ├── Timeline.tsx
│   │   ├── VideoPlayer.tsx
│   │   └── EffectsPanel.tsx
│   └── shared/
├── lib/
│   ├── api.ts (API client)
│   ├── webrtc.ts (WebRTC logic)
│   ├── upload.ts (Chunk upload)
│   └── utils.ts
└── hooks/
    ├── useRecording.ts
    ├── useWebRTC.ts
    └── useUpload.ts
```

---

## 🚀 Deployment Strategy

### Development
```
Local:
├── Frontend: localhost:3000
├── Backend: localhost:4000
├── AI Service: localhost:5000
├── PostgreSQL: localhost:5432
└── Redis: localhost:6379
```

### Staging
```
Vercel (Frontend):
└── opus-staging.vercel.app

AWS (Backend):
├── ECS Fargate (API)
├── RDS PostgreSQL
├── ElastiCache Redis
└── S3 for media
```

### Production
```
Cloudflare (CDN):
└── opus.studio

Vercel (Frontend):
└── app.opus.studio

AWS (Backend):
├── ECS Fargate (multi-region)
├── RDS Aurora (multi-AZ)
├── ElastiCache Redis (cluster)
├── S3 (multi-region)
└── CloudFront CDN

Optional:
├── GCP (AI Service - for GPU)
└── Replicate (on-demand ML)
```

---

## 📊 Monitoring & Observability

### Metrics to Track
```
Performance:
├── Upload chunk latency (p50, p95, p99)
├── Processing time per chunk
├── WebRTC connection quality
├── API response times
└── CDN cache hit rate

Business:
├── Daily Active Users (DAU)
├── Recording sessions per day
├── Average recording duration
├── Conversion rate (free → paid)
└── Churn rate

Costs:
├── Storage costs per user
├── Processing costs per minute
├── CDN bandwidth costs
└── AI API costs
```

### Tools
- **Application Monitoring:** Sentry
- **User Analytics:** PostHog
- **Session Replay:** LogRocket
- **Logs:** CloudWatch / Datadog
- **Uptime:** UptimeRobot

---

## 🔒 Security Considerations

### Data Protection
- All data encrypted at rest (S3 encryption)
- All data encrypted in transit (TLS 1.3)
- WebRTC streams use DTLS-SRTP encryption
- Signed URLs for media access (expire after 1 hour)

### Access Control
- JWT tokens expire after 1 hour
- Refresh tokens expire after 30 days
- Session tokens rotate on each use
- Rate limiting on all API endpoints

### Compliance
- GDPR compliant (data export, deletion)
- SOC 2 Type II (future)
- CCPA compliant
- Data residency options (EU/US/Asia)

---

**This architecture is designed to SCALE from 0 to 100,000 users without major rewrites!** 🚀
