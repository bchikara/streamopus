# Opus Studio - Professional Architecture Analysis

## 🎯 Goal
Build a production-grade video conferencing platform comparable to Zoom, Google Meet, and Microsoft Teams.

## 📊 Professional Product Analysis

### How Zoom/Meet/Teams Handle Sessions

#### 1. **Session Lifecycle**

```
┌─────────────────────────────────────────────────────────┐
│ SESSION STATES                                          │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  SCHEDULED → WAITING → ACTIVE → ENDED                   │
│      │          │         │        │                    │
│      │          │         │        └─→ Can't rejoin    │
│      │          │         │                             │
│      │          │         └─→ Active recording/streams │
│      │          │                                       │
│      │          └─→ Waiting room (guests)              │
│      │              Host in pre-join                    │
│      │                                                  │
│      └─→ Not started yet                               │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

#### 2. **User States in Session**

```
┌──────────────────────────────────────────────────────────┐
│ USER STATES                                              │
├──────────────────────────────────────────────────────────┤
│                                                          │
│  NOT_JOINED → WAITING_ROOM → CONNECTED → DISCONNECTED   │
│       │            │              │            │         │
│       │            │              │            └─→ Left  │
│       │            │              │                      │
│       │            │              └─→ Active in call    │
│       │            │                                     │
│       │            └─→ Pending approval (guests)        │
│       │                                                  │
│       └─→ Haven't clicked "Join"                        │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

#### 3. **Streaming States**

```
┌──────────────────────────────────────────────────────────┐
│ STREAM STATES                                            │
├──────────────────────────────────────────────────────────┤
│                                                          │
│  NO_STREAM → INITIALIZING → STREAMING → STOPPED         │
│      │            │             │           │            │
│      │            │             │           └─→ Ended    │
│      │            │             │                        │
│      │            │             └─→ Active RTMP stream  │
│      │            │                                      │
│      │            └─→ Connecting to MediaMTX            │
│      │                                                   │
│      └─→ Not streaming yet                              │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

## 🔄 Complete Flow Analysis

### Flow 1: Host Starts a Session

```
1. Host clicks "Start Studio" (or joins scheduled session)
   ↓
2. Navigate to /studio/setup/[sessionId]
   ↓
3. Setup Page:
   - Check permissions (camera/mic)
   - Select devices
   - Preview video with background effects
   - Click "Join Studio"
   ↓
4. Save preferences to MediaSettingsContext (localStorage)
   ↓
5. Navigate to /studio/[sessionId]?fromSetup=true
   ↓
6. Studio Page (HostView):
   - Initialize RTMP stream
   - Start streaming to MediaMTX
   - Session status → ACTIVE
   - Show "Waiting for others to join..."
   ↓
7. Other users can now join
```

### Flow 2: Guest Joins Active Session

```
1. Guest clicks invite link
   ↓
2. Check authentication:
   - If logged in → continue
   - If not logged in → /login?redirect=...
   ↓
3. Navigate to /studio/setup/[sessionId]?role=guest
   ↓
4. Setup Page:
   - Enter name (if not logged in)
   - Check permissions
   - Select devices
   - Preview with background
   - Click "Join Studio"
   ↓
5. Navigate to /studio/[sessionId]?fromSetup=true
   ↓
6. Studio Page (GuestView):
   - Send join request to host
   - Show "Waiting Room" UI
   ↓
7. Host sees join request notification
   - Host clicks "Accept" or "Reject"
   ↓
8. If accepted:
   - Guest's RTMP stream initializes
   - Guest sees host + other participants
   - All participants see guest
```

### Flow 3: Page Reload During Active Session

**Current Problem:** On reload, RTMP stream closes and we lose connection.

**Professional Solution (How Zoom does it):**

```
1. User reloads page (accidentally or intentionally)
   ↓
2. Page loads → Check if session is still active
   ↓
3. Backend checks:
   - Is session.status === 'ACTIVE'?
   - Is user already a participant?
   - Is their stream still alive in MediaMTX?
   ↓
4. If YES to all:
   - Redirect to /studio/setup/[sessionId]
   - Show "You were in this session. Rejoin?"
   - Auto-fill previous settings
   ↓
5. User clicks "Rejoin"
   ↓
6. Initialize new RTMP stream
   - New stream key: studio_[sessionId]_[userId]_[timestamp]
   - Replace old stream in participant list
   - Clean up old stream from MediaMTX
```

**Alternative Solution (Simpler):**

```
On reload:
→ Always go to /studio/setup/[sessionId]
→ Show: "Ready to rejoin?"
→ One-click rejoin with saved settings
→ New RTMP stream created
```

## 💾 Database Schema Design

### Current Schema Issues:
1. No stream tracking
2. No participant state tracking
3. No session lifecycle states

### Proposed New Schema:

```typescript
// Session Model
interface Session {
  _id: ObjectId;
  title: string;
  userId: ObjectId; // Host
  status: 'SCHEDULED' | 'WAITING' | 'ACTIVE' | 'ENDED';

  // New fields
  startedAt?: Date; // When host actually joined
  endedAt?: Date;

  // Settings
  settings: {
    waitingRoomEnabled: boolean;
    autoRecord: boolean;
    allowGuestVideo: boolean;
    allowGuestAudio: boolean;
    maxParticipants: number;
  };

  // Streams (denormalized for performance)
  activeStreams: {
    userId: ObjectId;
    streamKey: string;
    hlsUrl: string;
    startedAt: Date;
    quality: {
      resolution: string;
      bitrate: number;
      fps: number;
    };
  }[];

  createdAt: Date;
  updatedAt: Date;
}

// Participant Model (NEW)
interface Participant {
  _id: ObjectId;
  sessionId: ObjectId;
  userId?: ObjectId; // Optional for guests

  // Identity
  name: string;
  email?: string;
  role: 'host' | 'producer' | 'guest';

  // State
  status: 'WAITING_ROOM' | 'CONNECTED' | 'DISCONNECTED' | 'LEFT';

  // Stream info
  streamKey?: string;
  rtmpUrl?: string;
  hlsUrl?: string;

  // Media state
  isCameraOn: boolean;
  isMicOn: boolean;
  isScreenSharing: boolean;

  // Metadata
  joinedAt: Date;
  leftAt?: Date;
  connectionQuality: 'excellent' | 'good' | 'poor' | 'disconnected';

  // Device info (for debugging)
  deviceInfo: {
    cameraId?: string;
    micId?: string;
    browser: string;
    os: string;
  };
}

// StreamSession Model (NEW - for RTMP tracking)
interface StreamSession {
  _id: ObjectId;
  sessionId: ObjectId;
  participantId: ObjectId;

  // Stream details
  streamKey: string;
  rtmpUrl: string;
  hlsUrl: string;

  // Status
  status: 'INITIALIZING' | 'STREAMING' | 'STOPPED' | 'ERROR';

  // Metrics
  startedAt: Date;
  endedAt?: Date;
  duration?: number; // seconds

  bytesTransferred: number;
  averageBitrate: number;

  // Quality metrics
  metrics: {
    droppedFrames: number;
    keyFrames: number;
    averageFps: number;
  };

  // Error tracking
  errors: {
    timestamp: Date;
    code: string;
    message: string;
  }[];
}
```

## 🎭 State Machine Design

### Session State Machine

```typescript
type SessionState = 'SCHEDULED' | 'WAITING' | 'ACTIVE' | 'ENDED';

const sessionTransitions = {
  SCHEDULED: ['WAITING', 'ENDED'], // Can cancel before start
  WAITING: ['ACTIVE', 'ENDED'],    // Host in setup, not streaming yet
  ACTIVE: ['ENDED'],                // Session running
  ENDED: [],                        // Terminal state
};

// Triggers
// SCHEDULED → WAITING: Host navigates to /studio/setup
// WAITING → ACTIVE: Host starts streaming
// ANY → ENDED: Host ends session or timeout
```

### Participant State Machine

```typescript
type ParticipantState = 'WAITING_ROOM' | 'CONNECTED' | 'DISCONNECTED' | 'LEFT';

const participantTransitions = {
  WAITING_ROOM: ['CONNECTED', 'LEFT'],
  CONNECTED: ['DISCONNECTED', 'LEFT'],
  DISCONNECTED: ['CONNECTED', 'LEFT'], // Can reconnect
  LEFT: [],                             // Terminal state
};

// Triggers
// WAITING_ROOM → CONNECTED: Host approves
// CONNECTED → DISCONNECTED: Network issue or reload
// DISCONNECTED → CONNECTED: Rejoin
// ANY → LEFT: Explicitly leaves
```

### Stream State Machine

```typescript
type StreamState = 'INITIALIZING' | 'STREAMING' | 'PAUSED' | 'STOPPED' | 'ERROR';

const streamTransitions = {
  INITIALIZING: ['STREAMING', 'ERROR', 'STOPPED'],
  STREAMING: ['PAUSED', 'STOPPED', 'ERROR'],
  PAUSED: ['STREAMING', 'STOPPED'],
  STOPPED: ['INITIALIZING'],     // Can restart
  ERROR: ['INITIALIZING', 'STOPPED'],
};

// Triggers
// INITIALIZING → STREAMING: MediaMTX accepts stream
// STREAMING → PAUSED: Camera/mic disabled
// STREAMING → ERROR: Network failure
// STOPPED → INITIALIZING: Rejoin
```

## 🐛 Edge Cases to Handle

### 1. Page Reload/Refresh
**Problem:** RTMP stream closes, participant disconnects
**Solution:**
- Store session state in backend DB
- On reload, check if still a participant
- Show "Rejoin" button with one-click reconnect
- Create new RTMP stream with new key
- Update participant record

### 2. Network Disconnection
**Problem:** User loses internet temporarily
**Solution:**
- Socket.IO auto-reconnect
- Keep participant record with status='DISCONNECTED'
- On reconnect, allow rejoin without approval
- Show reconnecting UI to other participants

### 3. Browser Crash
**Problem:** Same as reload but more abrupt
**Solution:**
- Same as page reload
- MediaMTX detects stream end
- Backend marks stream as STOPPED
- Can rejoin when browser restarts

### 4. Host Leaves
**Problem:** Should session end or continue?
**Solution (like Zoom):**
- If host leaves permanently → end session
- If host disconnects temporarily → session continues
- Can transfer host role to another participant
- Show "Host has left. Session will end in 10 minutes" warning

### 5. All Participants Leave
**Problem:** Empty session with no one
**Solution:**
- Keep session ACTIVE for 10 minutes
- If someone rejoins → continue
- After 10 minutes → auto-end session
- Clean up all streams from MediaMTX

### 6. MediaMTX Server Restart
**Problem:** All streams lost
**Solution:**
- Detect MediaMTX unavailable
- Show error to all participants
- Auto-retry connection
- When MediaMTX back → all participants auto-rejoin

### 7. Multiple Tabs
**Problem:** User opens session in multiple tabs
**Solution:**
- Detect duplicate session (same userId in same session)
- Close old tab's stream
- Show warning: "Session opened in another tab"
- Only allow one active tab per user per session

### 8. Guest Approval Timeout
**Problem:** Guest waits forever in waiting room
**Solution:**
- 10-minute timeout (already implemented)
- Send notification to host if not responded
- Auto-reject after timeout

### 9. Recording During Disconnection
**Problem:** Recording continues but participant missing
**Solution:**
- Keep participant's last frame frozen
- Add "Reconnecting..." overlay
- Resume when they rejoin
- Or exclude from recording if config allows

### 10. Background Effects Fail
**Problem:** Canvas processing crashes
**Solution:**
- Fallback to raw stream without effects
- Log error for debugging
- Show warning to user
- Allow retry

## 🏗️ Recommended Architecture Changes

### 1. Add Persistence Layer

```typescript
// New service: SessionStateService
class SessionStateService {
  async updateSessionStatus(sessionId: string, status: SessionState): Promise<void>;
  async addParticipant(sessionId: string, participant: Participant): Promise<void>;
  async updateParticipantStatus(participantId: string, status: ParticipantState): Promise<void>;
  async getActiveStreams(sessionId: string): Promise<StreamSession[]>;
  async canUserRejoin(sessionId: string, userId: string): Promise<boolean>;
}
```

### 2. Add Recovery Mechanism

```typescript
// New component: SessionRecovery
const SessionRecovery = ({ sessionId, userId }) => {
  const canRejoin = useCanRejoin(sessionId, userId);

  if (!canRejoin) {
    return <SessionEnded />;
  }

  return (
    <div>
      <h2>You were disconnected</h2>
      <button onClick={rejoinSession}>Rejoin Session</button>
    </div>
  );
};
```

### 3. Add Health Monitoring

```typescript
// Monitor stream health
setInterval(() => {
  // Check if MediaMTX is alive
  // Check if streams are active
  // Update participant connection quality
  // Auto-recovery if needed
}, 5000);
```

## 📋 Implementation Priority

### Phase 1: Critical (Do First)
1. ✅ RTMP streaming infrastructure
2. 🔲 Database schema updates (Session, Participant, StreamSession)
3. 🔲 Session state management
4. 🔲 Participant tracking

### Phase 2: Essential (Do Next)
5. 🔲 Page reload handling
6. 🔲 Reconnection logic
7. 🔲 Stream recovery
8. 🔲 HLS player component

### Phase 3: Important (After Core Works)
9. 🔲 Health monitoring
10. 🔲 Error recovery
11. 🔲 Multiple tab detection
12. 🔲 Host transfer

### Phase 4: Nice to Have
13. 🔲 Recording during disconnection
14. 🔲 Connection quality indicators
15. 🔲 Advanced analytics
16. 🔲 Stream quality adaptation

## 🎬 Next Steps

1. **Update Database Models** - Add new fields and models
2. **Create SessionStateService** - Centralized state management
3. **Update StudioContext** - Use RTMP instead of WebRTC
4. **Add HLS Player** - For viewing streams
5. **Implement Rejoin Flow** - Handle page reloads gracefully
6. **Add Health Checks** - Monitor everything
7. **Test All Edge Cases** - Ensure robust system

---

**Goal:** Make Opus Studio as reliable and professional as Zoom, with proper handling of all edge cases.
