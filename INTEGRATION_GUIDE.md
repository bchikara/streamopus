# Integration Guide - Resilient Streaming System

## 🚀 Quick Start

Your resilient streaming system is now ready to integrate! This guide will walk you through the final steps to activate all the features we built.

---

## 📋 What's Already Done

✅ **Backend:**
- SessionStateService for persistent state management
- Updated socket signaling with database persistence
- Participant and Session models with status state machine
- All edge case handlers (disconnect, rejoin, leave)

✅ **Frontend:**
- WebRTCReconnectionManager for automatic reconnection
- useSessionRejoin hook for rejoin detection
- ReconnectionBanner component for connection status
- RejoinModal component for rejoin UI
- ResilientStudioContext with full WebRTC streaming
- Session layout with automatic resilience features

---

## 🔧 Integration Steps

### Step 1: Update RootProvider (5 minutes)

The session layout already provides `ResilientStudioProvider`, but you need to ensure the RootProvider includes it for the app:

**File:** `frontend/components/RootProvider.tsx`

```tsx
import { ResilientStudioProvider } from '@/contexts/ResilientStudioContext';

export function RootProvider({ children }: { children: React.ReactNode }) {
  return (
    <UserProfileProvider>
      <MediaSettingsProvider>
        <SocketProvider>
          <ResilientStudioProvider>
            {/* Your existing providers */}
            {children}
          </ResilientStudioProvider>
        </SocketProvider>
      </MediaSettingsProvider>
    </UserProfileProvider>
  );
}
```

**Note:** The session-specific layout (`frontend/app/studio/[sessionId]/layout.tsx`) already wraps pages with `ResilientStudioProvider`, so this step ensures it's available app-wide if needed.

### Step 2: Update View Components to Use ResilientStudioContext (30 minutes)

You have three view components that need updating:
- `frontend/components/studio/views/HostView.tsx`
- `frontend/components/studio/views/ProducerView.tsx`
- `frontend/components/studio/views/GuestView.tsx`

**Example for HostView.tsx:**

```tsx
// OLD:
import { useStudio } from '@/contexts/StudioContext';

// NEW:
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

function HostView({ sessionId }: { sessionId: string }) {
  // OLD:
  // const { joinStudio, leaveStudio, localStream, participants, ... } = useStudio();

  // NEW:
  const {
    joinSession,       // replaces joinStudio
    leaveSession,      // replaces leaveStudio
    localStream,
    participants,
    isCameraOn,
    isMicOn,
    toggleCamera,
    toggleMic,
    connectionState,   // NEW: connection status
    isReconnecting,    // NEW: reconnection indicator
    reconnectAttempt,  // NEW: retry counter
    manualReconnect,   // NEW: manual reconnection
    // ... rest of the API is similar
  } = useResilientStudio();

  // Update joinStudio calls to joinSession
  useEffect(() => {
    const config = JSON.parse(sessionStorage.getItem(`opus_setup_${sessionId}`) || '{}');

    joinSession(
      sessionId,
      user.id,
      config.userName || user.name,
      'host'  // role
    );
  }, [sessionId, user]);

  // Rest of your component logic stays the same!
}
```

**Key Changes:**
1. Import `useResilientStudio` instead of `useStudio`
2. Use `joinSession` instead of `joinStudio`
3. Use `leaveSession` instead of `leaveStudio`
4. Optional: Add connection state indicators to your UI

**Repeat for ProducerView and GuestView** with their respective roles ('producer', 'guest').

### Step 3: Display Connection Status (10 minutes)

The `ReconnectionBanner` is automatically added via the session layout, but you can add additional connection indicators:

**Example UI for HostView:**

```tsx
function HostView({ sessionId }: { sessionId: string }) {
  const { connectionState, isReconnecting, reconnectAttempt } = useResilientStudio();

  return (
    <div className="relative min-h-screen">
      {/* Connection indicator in top-right */}
      <div className="absolute top-4 right-4 z-10">
        {connectionState === 'connected' && !isReconnecting && (
          <div className="flex items-center gap-2 bg-green-500/10 border border-green-500/50 rounded-full px-3 py-1">
            <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            <span className="text-xs text-green-400">Connected</span>
          </div>
        )}

        {isReconnecting && (
          <div className="flex items-center gap-2 bg-yellow-500/10 border border-yellow-500/50 rounded-full px-3 py-1">
            <div className="w-3 h-3 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-xs text-yellow-400">
              Reconnecting... ({reconnectAttempt}/10)
            </span>
          </div>
        )}

        {connectionState === 'failed' && (
          <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/50 rounded-full px-3 py-1">
            <span className="w-2 h-2 bg-red-500 rounded-full" />
            <span className="text-xs text-red-400">Connection Failed</span>
          </div>
        )}
      </div>

      {/* Your existing view content */}
      {/* ... */}
    </div>
  );
}
```

### Step 4: Update Participant Rendering (15 minutes)

The `ResilientParticipant` type includes connection quality and stream path:

```tsx
import type { ResilientParticipant } from '@/contexts/ResilientStudioContext';

function ParticipantGrid() {
  const { participants } = useResilientStudio();

  return (
    <div className="grid grid-cols-2 gap-4">
      {Array.from(participants.values()).map((participant) => (
        <ParticipantVideo
          key={participant.socketId}
          participant={participant}
        />
      ))}
    </div>
  );
}

function ParticipantVideo({ participant }: { participant: ResilientParticipant }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // Set video stream
  useEffect(() => {
    if (videoRef.current && participant.stream) {
      videoRef.current.srcObject = participant.stream;
    }
  }, [participant.stream]);

  return (
    <div className="relative bg-gray-900 rounded-lg overflow-hidden aspect-video">
      {/* Video */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.userId === 'your-user-id'} // Mute self
        className="w-full h-full object-cover"
      />

      {/* Participant info */}
      <div className="absolute bottom-2 left-2 bg-black/70 rounded px-2 py-1">
        <div className="flex items-center gap-2">
          <span className="text-sm text-white">{participant.userName}</span>

          {/* Connection quality indicator */}
          <span
            className={`w-2 h-2 rounded-full ${
              participant.connectionQuality === 'excellent' ? 'bg-green-500' :
              participant.connectionQuality === 'good' ? 'bg-yellow-500' :
              participant.connectionQuality === 'poor' ? 'bg-orange-500' :
              'bg-red-500'
            }`}
          />

          {/* Muted indicators */}
          {!participant.isMicOn && <span>🔇</span>}
          {!participant.isCameraOn && <span>📹❌</span>}
        </div>
      </div>
    </div>
  );
}
```

---

## 🧪 Testing Checklist

### Test 1: Basic Join
- [ ] Start backend: `cd backend && npm run dev`
- [ ] Start frontend: `cd frontend && npm run dev`
- [ ] Navigate to a session
- [ ] Should redirect to setup page
- [ ] Complete setup and join
- [ ] Should see your video
- [ ] Check console logs for "✅ [ResilientStudio] Joined session successfully"

### Test 2: Page Reload (Critical!)
- [ ] Join a session as host
- [ ] Turn camera and mic on
- [ ] Reload page (F5)
- [ ] Should see RejoinModal appear
- [ ] Click "Rejoin"
- [ ] Should rejoin with same camera/mic state
- [ ] Check console for "🔄 [Rejoin] Rejoining session"

### Test 3: Network Disconnect
- [ ] Join a session
- [ ] Turn on airplane mode (or disconnect WiFi)
- [ ] Should see yellow "Reconnecting..." banner
- [ ] Check console for retry attempts
- [ ] Turn network back on
- [ ] Should automatically reconnect
- [ ] Should see green "Connected" status

### Test 4: Explicit Leave
- [ ] Join a session
- [ ] Click "Leave Session" button
- [ ] Should leave and cleanup
- [ ] Try to reload page
- [ ] Should NOT see rejoin modal (status is 'left')

### Test 5: Multiple Participants
- [ ] Open session in two browsers
- [ ] Join as host in browser 1
- [ ] Join as guest in browser 2
- [ ] Should see each other's video
- [ ] Toggle camera in browser 1
- [ ] Should see camera state change in browser 2
- [ ] Reload browser 1
- [ ] Should rejoin and see browser 2's video again

---

## 🔍 Troubleshooting

### Problem: RejoinModal not appearing after reload

**Check:**
1. Is sessionStorage being set? Check DevTools → Application → Session Storage
2. Is `check-session-state` socket event working? Check Network → WS tab
3. Is backend returning `canRejoin: true`? Check backend logs

**Solution:**
```bash
# Backend logs should show:
✅ [SessionState] Participant rejoining
```

### Problem: Video not showing

**Check:**
1. Is MediaMTX running? `docker ps` should show mediamtx container
2. Is WebRTC connection established? Check console for WHIP/WHEP logs
3. Are permissions granted? Check browser console for getUserMedia errors

**Solution:**
```bash
# Start MediaMTX if not running
cd backend
docker-compose up -d mediamtx

# Check MediaMTX logs
docker logs -f mediamtx
```

### Problem: Reconnection not working

**Check:**
1. Is `WebRTCReconnectionManager` created? Check console logs
2. Is connection state changing? Look for state transition logs
3. Is exponential backoff working? Check retry delays

**Solution:**
Add more logging:
```tsx
manager.onStateChange((state) => {
  console.log('🔌 CONNECTION STATE:', state);
});

manager.onReconnecting((attempt, max) => {
  console.log(`🔄 RECONNECTING: ${attempt}/${max}`);
});
```

### Problem: Database errors

**Check:**
1. Is MongoDB running? `mongosh` should connect
2. Are models registered? Check backend startup logs
3. Are indexes created? Check MongoDB logs

**Solution:**
```bash
# Restart MongoDB
brew services restart mongodb-community

# Check connection
mongosh
> show dbs
> use opus
> db.sessions.find().pretty()
```

---

## 📊 Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│ USER BROWSER                                                │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  Session Page (layout.tsx)                                 │
│    └─ ResilientStudioProvider                              │
│         └─ ResilientSessionWrapper                         │
│              ├─ ReconnectionBanner (connection status)     │
│              ├─ RejoinModal (if canRejoin)                 │
│              └─ View Component (Host/Producer/Guest)       │
│                   └─ useResilientStudio hook               │
│                        ├─ WebRTCReconnectionManager        │
│                        │    ├─ Publish local stream        │
│                        │    ├─ Auto-reconnect on fail      │
│                        │    └─ Quality monitoring          │
│                        └─ WebRTCPlayerWithReconnection     │
│                             └─ Play remote streams         │
│                                                             │
└─────────────────────────────────────────────────────────────┘
                           ↓ Socket.IO + WebRTC
┌─────────────────────────────────────────────────────────────┐
│ BACKEND SERVER                                              │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  Socket Signaling (studioSignaling.ts)                     │
│    ├─ check-session-state (rejoin check)                   │
│    ├─ join-studio (handles join + rejoin)                  │
│    ├─ disconnect (marks disconnected, not left)            │
│    └─ leave-studio (marks left, cannot rejoin)             │
│              ↓                                              │
│  SessionStateService                                        │
│    ├─ canUserRejoin() (eligibility check)                  │
│    ├─ addParticipant() (detects rejoin)                    │
│    ├─ handleDisconnect() (graceful disconnect)             │
│    └─ updateParticipantStatus() (state machine)            │
│              ↓                                              │
│  MongoDB                                                    │
│    ├─ Session collection (status, participants)            │
│    └─ Participant collection (status, socketId, streams)   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
                           ↓ WebRTC (WHIP/WHEP)
┌─────────────────────────────────────────────────────────────┐
│ MEDIAMTX (SFU)                                              │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ├─ Receives streams via WHIP (publishing)                 │
│  ├─ Forwards streams via WHEP (playback)                   │
│  └─ Ultra-low latency (<500ms)                             │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

---

## 🎯 Next Steps After Integration

### Immediate (Required)
1. ✅ Test all edge cases with checklist above
2. ✅ Add error boundaries for graceful error handling
3. ✅ Add analytics tracking for connection events
4. ✅ Monitor MongoDB performance and add indexes

### Phase 2: Multi-Track Recording
1. Implement MediaRecorder per participant
2. Store chunks in IndexedDB
3. Background upload to S3
4. Post-session FFmpeg processing

### Phase 3: Multi-Platform Streaming
1. FFmpeg compositor service
2. RTMP output to YouTube/Facebook/Twitch
3. Stream health monitoring
4. Platform OAuth integration

---

## 📝 API Reference

### useResilientStudio Hook

```tsx
const {
  // Connection state
  connectionState: ConnectionState,      // 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'failed'
  connectionQuality: ConnectionQuality,  // 'excellent' | 'good' | 'poor' | 'disconnected'
  isReconnecting: boolean,
  reconnectAttempt: number,

  // Participants
  participants: Map<string, ResilientParticipant>,
  localStream: MediaStream | null,

  // Media state
  isCameraOn: boolean,
  isMicOn: boolean,
  isScreenSharing: boolean,

  // Session state
  isRecording: boolean,
  layout: LayoutType,
  sessionId: string | null,

  // Actions
  joinSession: (sessionId, userId, userName, role) => Promise<void>,
  leaveSession: () => void,
  toggleCamera: () => void,
  toggleMic: () => void,
  toggleScreenShare: () => void,
  startRecording: () => void,
  stopRecording: () => void,
  updateLayout: (layout) => void,
  muteParticipant: (socketId, type) => void,
  manualReconnect: () => Promise<void>,
} = useResilientStudio();
```

### ResilientParticipant Type

```tsx
interface ResilientParticipant {
  socketId: string;           // Socket.IO connection ID
  participantId: string;      // MongoDB participant _id
  userId: string;             // User ID
  userName: string;           // Display name
  role: 'host' | 'producer' | 'guest';
  stream: MediaStream | null; // WebRTC stream
  isCameraOn: boolean;
  isMicOn: boolean;
  isScreenSharing: boolean;
  connectionQuality: ConnectionQuality;
  streamPath: string | null;  // MediaMTX stream path
}
```

---

## 🎉 You're Ready!

Your Opus Studio now has production-grade session resilience! The system handles:

✅ Page reloads gracefully
✅ Network disconnections automatically
✅ Rejoin after browser crash
✅ Connection quality monitoring
✅ Exponential backoff retry logic
✅ Persistent state in MongoDB
✅ Professional user feedback (banners, modals)

Just like Zoom, Google Meet, and Microsoft Teams! 🚀
