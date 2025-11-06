# Opus Studio - RTMP Streaming Architecture

## Overview

Opus Studio now uses a professional RTMP-based streaming architecture instead of peer-to-peer WebRTC. This provides:

- **Better quality** - Centralized media server ensures consistent quality
- **Background effects** - Apply blur or custom backgrounds using canvas processing
- **Scalability** - Can handle many participants without browser limitations
- **Recording** - Easy server-side recording capabilities

## Architecture Diagram

```
┌─────────────────────────────────────────────┐
│  Browser (Host/Guest)                       │
│                                             │
│  1. getUserMedia() → Camera + Microphone    │
│  2. Canvas Processing → Background Effects  │
│  3. MediaRecorder → WebM chunks             │
│  4. Socket.IO → Send chunks to backend      │
└──────────────────┬──────────────────────────┘
                   │ WebSocket (Binary chunks)
                   ▼
┌─────────────────────────────────────────────┐
│  Backend Server (Node.js + Socket.IO)       │
│                                             │
│  StreamRelayService:                        │
│  - Receives WebM chunks via Socket.IO       │
│  - Spawns FFmpeg process per user           │
│  - FFmpeg transcodes WebM → H.264 + AAC     │
│  - Streams to MediaMTX via RTMP             │
└──────────────────┬──────────────────────────┘
                   │ RTMP (H.264 + AAC)
                   ▼
┌─────────────────────────────────────────────┐
│  MediaMTX Server (Media Server)             │
│                                             │
│  - Receives RTMP streams from each user     │
│  - Converts to HLS for web playback         │
│  - Also supports WebRTC for ultra-low       │
│    latency (optional)                       │
└──────────────────┬──────────────────────────┘
                   │ HLS/WebRTC
                   ▼
┌─────────────────────────────────────────────┐
│  All Participants (Browsers)                │
│                                             │
│  - Watch other streams via HLS/WebRTC       │
│  - Low latency (1-3 seconds)                │
└─────────────────────────────────────────────┘
```

## Components

### 1. Frontend - RTMPStreamManager

**Location:** `/frontend/lib/streaming/RTMPStreamManager.ts`

**Responsibilities:**
- Capture camera and microphone using `getUserMedia()`
- Apply background effects (blur/image) using Canvas API
- Encode to WebM using `MediaRecorder`
- Send binary chunks to backend via Socket.IO

**Usage:**
```typescript
import { RTMPStreamManager } from '@/lib/streaming/RTMPStreamManager';
import { useSocket } from '@/contexts/SocketContext';

const streamManager = new RTMPStreamManager();
const { socket } = useSocket();

// Set socket
streamManager.setSocket(socket);

// Start streaming
await streamManager.startStream({
  sessionId: 'session-123',
  userId: 'user-456',
  userName: 'John Doe',
  cameraDeviceId: 'camera-id',
  micDeviceId: 'mic-id',
  cameraEnabled: true,
  micEnabled: true,
  backgroundEffect: {
    type: 'blur',
    value: '10',
  },
});

// Get local preview stream
const previewStream = streamManager.getStream();

// Stop streaming
streamManager.stopStream();
```

### 2. Backend - StreamRelayService

**Location:** `/backend/src/services/StreamRelayService.ts`

**Responsibilities:**
- Listen for `start-rtmp-stream` events
- Spawn FFmpeg process for each user
- Receive binary chunks via `stream-data` events
- Pipe chunks to FFmpeg stdin
- FFmpeg transcodes and streams to MediaMTX

**FFmpeg Command:**
```bash
ffmpeg \
  -i pipe:0 \                     # Input from stdin (WebM)
  -re \                           # Real-time mode
  -c:v libx264 \                  # H.264 video codec
  -preset ultrafast \             # Low latency
  -tune zerolatency \
  -b:v 2500k \                    # 2.5 Mbps video bitrate
  -c:a aac \                      # AAC audio codec
  -b:a 128k \                     # 128 kbps audio bitrate
  -f flv \                        # FLV format for RTMP
  rtmp://localhost:1935/studio_sessionId_userId
```

### 3. MediaMTX Server

**Location:** `/backend/mediamtx.yml`

**Configuration:**
- RTMP server on port `1935`
- HLS server on port `8888`
- WebRTC server on port `8889`
- API server on port `9997`

**Stream Paths:**
- Each user streams to: `rtmp://localhost:1935/studio_{sessionId}_{userId}`
- Viewers watch via: `http://localhost:8888/studio_{sessionId}_{userId}/index.m3u8`

## Setup Instructions

### 1. Install MediaMTX

```bash
# macOS
brew install mediamtx

# Linux
wget https://github.com/bluenviron/mediamtx/releases/latest/download/mediamtx_vX.X.X_linux_amd64.tar.gz
tar -xzf mediamtx_*.tar.gz
sudo mv mediamtx /usr/local/bin/
```

### 2. Start MediaMTX

```bash
cd /Users/vipul/Desktop/Project/Opus/backend
mediamtx mediamtx.yml
```

You should see:
```
2025/01/XX XX:XX:XX INF [RTMP] listener opened on :1935
2025/01/XX XX:XX:XX INF [HLS] listener opened on :8888
2025/01/XX XX:XX:XX INF [WebRTC] listener opened on :8889
```

### 3. Start Backend

```bash
cd /Users/vipul/Desktop/Project/Opus/backend
npm run dev
```

### 4. Start Frontend

```bash
cd /Users/vipul/Desktop/Project/Opus/frontend
npm run dev
```

## Stream URL Format

### Publishing (from browser to MediaMTX):
```
Browser → Backend (WebSocket) → FFmpeg → RTMP → MediaMTX

RTMP URL: rtmp://localhost:1935/studio_{sessionId}_{userId}
```

### Consuming (from MediaMTX to browser):
```
HLS URL: http://localhost:8888/studio_{sessionId}_{userId}/index.m3u8
WebRTC URL: http://localhost:8889/studio_{sessionId}_{userId}/whep
```

## Background Effects

### Blur Background
```typescript
{
  type: 'blur',
  value: '10', // blur amount in pixels
}
```

The canvas applies a blur filter to the background while keeping the person in focus.

### Custom Background Image
```typescript
{
  type: 'image',
  value: 'https://example.com/background.jpg',
}
```

The canvas draws the image as background and overlays the person.

### No Effect
```typescript
{
  type: 'none',
}
```

## Future Improvements

### 1. Person Segmentation
Use TensorFlow.js or MediaPipe to segment the person from the background for professional effects:

```typescript
import * as bodyPix from '@tensorflow-models/body-pix';

const net = await bodyPix.load();
const segmentation = await net.segmentPerson(videoElement);

// Use segmentation mask to composite person over background
```

### 2. Server-Side Recording
MediaMTX can record streams automatically:

```yaml
# In mediamtx.yml
paths:
  all:
    record: yes
    recordPath: ./recordings/%path/%Y-%m-%d_%H-%M-%S
    recordFormat: mp4
```

### 3. Multi-Quality Adaptive Streaming
Generate multiple quality levels:

```bash
ffmpeg \
  -i pipe:0 \
  -map 0:v -map 0:a \
  -c:v libx264 -b:v 2500k -s 1920x1080 -f flv rtmp://localhost/high \
  -c:v libx264 -b:v 1000k -s 1280x720  -f flv rtmp://localhost/medium \
  -c:v libx264 -b:v 500k  -s 854x480   -f flv rtmp://localhost/low
```

### 4. Cloud Deployment
For production, deploy MediaMTX to a cloud server with a public IP:

```yaml
# mediamtx.yml for production
rtmpAddress: :1935
hlsAddress: :8888
webrtcAddress: :8889

webrtcICEServers:
  - urls: [stun:stun.l.google.com:19302]
  - urls: [turn:your-turn-server.com:3478]
    username: user
    password: pass
```

## Troubleshooting

### Issue: MediaMTX not receiving stream
Check if FFmpeg process is running:
```bash
ps aux | grep ffmpeg
```

Check MediaMTX logs:
```bash
# MediaMTX logs show incoming RTMP connections
```

### Issue: Browser can't play HLS
Modern browsers need Media Source Extensions (MSE). Use hls.js:
```typescript
import Hls from 'hls.js';

if (Hls.isSupported()) {
  const hls = new Hls();
  hls.loadSource('http://localhost:8888/studio_session_user/index.m3u8');
  hls.attachMedia(video);
}
```

### Issue: High latency
Reduce HLS segment duration in mediamtx.yml:
```yaml
hlsSegmentDuration: 500ms  # Lower = less latency
hlsPartDuration: 100ms
```

Or use WebRTC instead of HLS for sub-second latency.

## Performance Tips

1. **Use hardware acceleration** when available:
   ```bash
   ffmpeg -hwaccel auto ...
   ```

2. **Optimize Canvas rendering** - only process frames at 30fps max

3. **Use Web Workers** for heavy processing (e.g., background segmentation)

4. **Monitor bandwidth** - adjust bitrate based on network conditions

## Security Considerations

1. **Add authentication** to MediaMTX paths:
   ```yaml
   paths:
     all:
       publishUser: username
       publishPass: password
   ```

2. **Use HTTPS/WSS** in production

3. **Validate session IDs** before allowing streams

4. **Rate limit** stream creation to prevent abuse

## License

This streaming architecture is part of Opus Studio.
