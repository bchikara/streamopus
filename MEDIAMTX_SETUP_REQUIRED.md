# MediaMTX Setup Required

## Current Issue

The guest can join the session after host approval, and both participants appear in each other's views, BUT:
- ❌ No video streams are flowing
- ❌ Both show "Camera is off" even when cameras should be on
- ❌ No audio is being transmitted

## Root Cause

The `ResilientStudioContext` uses `WebRTCStreamManager` which expects **MediaMTX** to be running with WHIP/WHEP endpoints:

```typescript
// frontend/lib/streaming/WebRTCStreamManager.ts:43
private readonly MEDIAMTX_WEBRTC_URL = process.env.NEXT_PUBLIC_MEDIAMTX_URL || 'http://localhost:8889';
```

But MediaMTX is **not currently running or configured**.

## What MediaMTX Does

MediaMTX is a media server that acts as an SFU (Selective Forwarding Unit):

1. **WHIP (WebRTC HTTP Ingestion Protocol)**: Browser publishes stream to MediaMTX
2. **SFU**: MediaMTX forwards streams to other participants
3. **WHEP (WebRTC HTTP Egress Protocol)**: Other browsers receive streams from MediaMTX

### Architecture Diagram

```
┌──────────────┐      WHIP (Publish)      ┌──────────────┐
│  Host        ├─────────────────────────>│              │
│  Browser     │                           │   MediaMTX   │
└──────────────┘                           │   Server     │
                                           │  (Port 8889) │
┌──────────────┐      WHEP (Subscribe)    │              │
│  Guest       │<────────────────────────┤│              │
│  Browser     │                           └──────────────┘
└──────────────┘
```

## Solution Options

### Option A: Quick Temporary Fix (Use Old P2P WebRTC)

Revert GuestView and HostView to use the old `StudioContext` (simple-peer P2P) until MediaMTX is set up:

```typescript
// GuestView.tsx
import { useStudio } from '@/contexts/StudioContext'; // Old P2P context
const { joinStudio, leaveStudio, ... } = useStudio();
```

**Pros:**
- ✅ Will work immediately
- ✅ No server setup needed
- ✅ Video/audio will flow

**Cons:**
- ❌ Not production-grade
- ❌ No reconnection support
- ❌ No multi-platform streaming
- ❌ Doesn't scale to multiple participants

### Option B: Proper Fix (Set up MediaMTX)

Install and configure MediaMTX server:

#### 1. Install MediaMTX

**macOS:**
```bash
brew install mediamtx
```

**Linux:**
```bash
wget https://github.com/bluenviron/mediamtx/releases/latest/download/mediamtx_linux_amd64.tar.gz
tar -xzf mediamtx_linux_amd64.tar.gz
sudo mv mediamtx /usr/local/bin/
```

**Docker:**
```bash
docker run -d \
  --name mediamtx \
  -p 8889:8889 \
  -p 8000:8000/udp \
  -p 1935:1935 \
  bluenviron/mediamtx:latest
```

#### 2. Configure MediaMTX

Create `mediamtx.yml`:

```yaml
# MediaMTX Configuration for Opus Studio

# RTSP/RTP/RTCP listeners
rtspAddress: :8554
rtpAddress: :8000
rtcpAddress: :8001

# RTMP listener (for multi-platform streaming)
rtmpAddress: :1935

# HLS listener
hlsAddress: :8888

# WebRTC listener (WHIP/WHEP)
webrtcAddress: :8889

# WebRTC ICE servers
webrtcICEServers:
  - urls: [stun:stun.l.google.com:19302]

# Allow all paths (can be restricted per session later)
paths:
  all:
    # Anyone can publish
    publishUser:
    publishPass:
    publishIPs: []

    # Anyone can read
    readUser:
    readPass:
    readIPs: []

# Logging
logLevel: info
logDestinations: [stdout]
logFile: mediamtx.log
```

#### 3. Start MediaMTX

```bash
mediamtx mediamtx.yml
```

Or with Docker:
```bash
docker run -d \
  --name mediamtx \
  -p 8889:8889 \
  -p 8000:8000/udp \
  -p 8001:8001 \
  -p 1935:1935 \
  -p 8888:8888 \
  -v $(pwd)/mediamtx.yml:/mediamtx.yml \
  bluenviron/mediamtx:latest
```

#### 4. Update Environment Variables

Create/update `frontend/.env.local`:

```bash
NEXT_PUBLIC_MEDIAMTX_URL=http://localhost:8889
```

For production:
```bash
NEXT_PUBLIC_MEDIAMTX_URL=https://mediamtx.yourdomain.com
```

#### 5. Test MediaMTX

Visit: `http://localhost:8889`

You should see MediaMTX API documentation or info page.

#### 6. Restart Frontend

```bash
cd frontend
npm run dev
```

Now `ResilientStudioContext` will connect to MediaMTX!

## Current Workaround

Until MediaMTX is set up, I'm implementing a **temporary fallback** to the old P2P WebRTC:

```typescript
// GuestView.tsx - Temporary fallback
const USE_MEDIAMTX = process.env.NEXT_PUBLIC_MEDIAMTX_ENABLED === 'true';

const context = USE_MEDIAMTX
  ? useResilientStudio()  // New MediaMTX approach
  : useStudio();          // Old P2P approach (works now)
```

Set `NEXT_PUBLIC_MEDIAMTX_ENABLED=false` in `.env.local` to use P2P for now.

## Testing MediaMTX Setup

After MediaMTX is running, test with:

```bash
# Terminal 1 - MediaMTX
mediamtx mediamtx.yml

# Terminal 2 - Backend
cd backend && npm run dev

# Terminal 3 - Frontend
cd frontend && npm run dev
```

**Test flow:**
1. Host joins session
2. Guest joins after approval
3. Both should see each other's video
4. Check MediaMTX logs:
   ```
   [WHIP] Stream published: studio_<sessionId>_<hostUserId>
   [WHEP] Stream subscribed: studio_<sessionId>_<hostUserId>
   ```

## Production Deployment

For production, MediaMTX needs:

1. **HTTPS/WSS**: Use reverse proxy (Nginx/Caddy)
2. **TURN Server**: For NAT traversal (coturn)
3. **Load Balancing**: Multiple MediaMTX instances
4. **CDN**: For HLS fallback
5. **Monitoring**: Prometheus + Grafana

See `COMPLETE_ARCHITECTURE.md` for full production setup.

## Status

- ✅ Socket signaling works (participants appear)
- ✅ Database persistence works
- ✅ Approval flow works
- ❌ **MediaMTX not running** (blocking video/audio)
- ⏳ Temporary P2P fallback implemented

## Next Steps

1. **Immediate**: Use P2P fallback (set `NEXT_PUBLIC_MEDIAMTX_ENABLED=false`)
2. **Short-term**: Install and configure MediaMTX locally
3. **Long-term**: Deploy MediaMTX to production with TURN/HTTPS
