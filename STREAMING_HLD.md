# High-Level Design: Opus Studio Video Streaming System

## 1. Overview

Opus Studio is a video conferencing and podcasting platform similar to Google Meet/Zoom, with features for recording, live streaming, and collaborative content creation.

## 2. System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         CLIENT (Browser)                         │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌──────────────┐    ┌──────────────┐    ┌─────────────────┐  │
│  │   Host View  │    │  Guest View  │    │  Producer View  │  │
│  └──────┬───────┘    └──────┬───────┘    └────────┬────────┘  │
│         │                    │                      │            │
│         └────────────────────┴──────────────────────┘            │
│                              │                                    │
│                    ┌─────────▼──────────┐                       │
│                    │ ResilientStudio    │                       │
│                    │ Context            │                       │
│                    └─────────┬──────────┘                       │
│                              │                                    │
│         ┌────────────────────┼────────────────────┐             │
│         │                    │                     │             │
│    ┌────▼─────┐      ┌──────▼──────┐      ┌──────▼──────┐     │
│    │  Local   │      │   WebRTC    │      │   Socket    │     │
│    │  Stream  │      │   Manager   │      │   Client    │     │
│    │(Camera/  │      │(WHIP/WHEP)  │      │(Signaling)  │     │
│    │  Mic)    │      │             │      │             │     │
│    └────┬─────┘      └──────┬──────┘      └──────┬──────┘     │
│         │                    │                     │             │
└─────────┼────────────────────┼─────────────────────┼────────────┘
          │                    │                     │
          │                    │                     │
          │                    │                     │
┌─────────▼────────────────────▼─────────────────────▼────────────┐
│                       BACKEND SERVICES                            │
├───────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌────────────────────────────────────────────────────────┐     │
│  │              Socket.IO Server (Port 5001)              │     │
│  │  • Session Management (join, leave, reconnect)         │     │
│  │  • Participant State Sync                              │     │
│  │  • Join Request Approval                               │     │
│  │  • Media State Broadcasting (camera/mic on/off)        │     │
│  └────────────┬───────────────────────────────────────────┘     │
│               │                                                   │
│  ┌────────────▼───────────────────────────────────────────┐     │
│  │         SessionStateService (MongoDB)                  │     │
│  │  • Persistent participant tracking                     │     │
│  │  • Session status (waiting, active, ended)             │     │
│  │  • Reconnection eligibility                            │     │
│  │  • Participant deduplication by userId                 │     │
│  └────────────────────────────────────────────────────────┘     │
│                                                                   │
└───────────────────────────────────────────────────────────────────┘
          │
          │
┌─────────▼─────────────────────────────────────────────────────┐
│                    MediaMTX SFU (Port 8889)                    │
├────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌─────────────────────────────────────────────────────┐      │
│  │              WebRTC Streaming Paths                 │      │
│  │                                                       │      │
│  │  Path Pattern: studio_{sessionId}_{userId}          │      │
│  │                                                       │      │
│  │  ┌────────────┐         ┌────────────┐             │      │
│  │  │   WHIP     │         │    WHEP    │             │      │
│  │  │ (Publish)  │         │ (Subscribe)│             │      │
│  │  └─────┬──────┘         └──────┬─────┘             │      │
│  │        │                       │                     │      │
│  │        └───────────┬───────────┘                     │      │
│  │                    │                                 │      │
│  │            ┌───────▼────────┐                       │      │
│  │            │  Stream Router │                       │      │
│  │            │  (SFU Logic)   │                       │      │
│  │            └────────────────┘                       │      │
│  └─────────────────────────────────────────────────────┘      │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

## 3. Data Flow

### 3.1 Host Joins Session

```
┌──────┐     ┌──────────┐     ┌─────────┐     ┌─────────┐
│ Host │     │  Socket  │     │ Backend │     │MediaMTX │
└───┬──┘     └────┬─────┘     └────┬────┘     └────┬────┘
    │             │                 │                │
    │ 1. GET camera/mic             │                │
    │─────────────────────────────> │                │
    │ <── Local MediaStream ────────│                │
    │             │                 │                │
    │ 2. join-studio                │                │
    │────────────>│                 │                │
    │             │ 3. Save to DB   │                │
    │             │────────────────>│                │
    │             │ <── Participant │                │
    │             │                 │                │
    │ 4. POST /whip (SDP offer)     │                │
    │──────────────────────────────────────────────>│
    │             │                 │                │
    │ <────────── SDP answer ───────────────────────│
    │             │                 │                │
    │ 5. WebRTC connection established              │
    │ <────────── Stream publishing ────────────────│
    │             │                 │                │
```

### 3.2 Guest Joins Session

```
┌───────┐   ┌──────┐   ┌─────────┐   ┌─────────┐   ┌──────┐
│ Guest │   │ Host │   │ Socket  │   │ Backend │   │MediaMTX│
└───┬───┘   └───┬──┘   └────┬────┘   └────┬────┘   └───┬────┘
    │           │            │              │            │
    │ 1. request-join-studio │              │            │
    │───────────────────────>│              │            │
    │           │            │              │            │
    │           │<── join-request ──────────│            │
    │           │            │              │            │
    │           │ 2. approve-join-request   │            │
    │           │───────────>│              │            │
    │           │            │              │            │
    │ <── join-approved ─────│              │            │
    │           │            │              │            │
    │ 3. GET camera/mic      │              │            │
    │───────────────────────────────────────>│            │
    │ <── Local MediaStream ─────────────────│            │
    │           │            │              │            │
    │ 4. join-studio         │              │            │
    │───────────────────────>│              │            │
    │           │            │ 5. Save to DB│            │
    │           │            │─────────────>│            │
    │           │            │              │            │
    │ 6. POST /whip (publish own stream)    │            │
    │──────────────────────────────────────────────────>│
    │           │            │              │            │
    │ 7. GET /whep (subscribe to host stream)           │
    │──────────────────────────────────────────────────>│
    │           │            │              │            │
    │           │ 8. GET /whep (subscribe to guest)     │
    │           │───────────────────────────────────────>│
    │           │            │              │            │
```

## 4. Component Responsibilities

### 4.1 Frontend Components

#### ResilientStudioContext
**Purpose**: Central state management for WebRTC streaming and participants

**Responsibilities**:
- Manage local media stream (camera/mic)
- Track remote participants (Map<socketId, Participant>)
- Handle WebRTC publishing (WHIP) and playing (WHEP)
- Maintain connection state and quality
- Handle reconnection logic
- Media state toggles (camera/mic on/off)

**Key State**:
```typescript
{
  localStream: MediaStream | null,           // Own camera/mic (direct, not via MediaMTX)
  participants: Map<socketId, Participant>,  // Other people (via MediaMTX)
  connectionState: ConnectionState,
  isCameraOn: boolean,
  isMicOn: boolean,
  sessionId: string
}
```

#### HostView / GuestView
**Purpose**: UI components for different participant roles

**Responsibilities**:
- Display local video (using localStream directly)
- Display remote videos (from participants Map)
- Control bar (mic/camera/leave buttons)
- Participant list sidebar
- Join request handling (host only)

**Important**:
- Local video uses `localStream` directly (no MediaMTX round-trip)
- Remote videos use streams from `participants` Map (via MediaMTX)
- Host should NEVER appear in their own participants list

### 4.2 Backend Components

#### Socket.IO Signaling Server
**Purpose**: WebSocket-based signaling for session coordination

**Key Events**:
- `join-studio`: Participant joins session
- `leave-studio`: Participant leaves session
- `request-join-studio`: Guest requests to join
- `approve-join-request`: Host approves guest
- `reject-join-request`: Host rejects guest
- `camera-state-changed`: Broadcast camera on/off
- `mic-state-changed`: Broadcast mic on/off
- `participant-joined`: Notify others of new participant
- `participant-left`: Notify others of departed participant
- `existing-participants`: Send list to new joiner

**Important Rules**:
1. `existing-participants` must EXCLUDE self (filter by socketId)
2. `participant-joined` must use `socket.to()` to exclude self
3. De-duplicate participants by userId, not socketId

#### SessionStateService
**Purpose**: Persistent session and participant state in MongoDB

**Collections**:
- `sessions`: Session metadata (status, startedAt, endedAt)
- `participants`: Who's in the session (userId, socketId, role, status)

**Key Methods**:
```typescript
addParticipant(sessionId, userId, data) {
  // IMPORTANT: De-duplicate by userId
  // If user with this userId exists with status !== 'left', UPDATE it
  // Otherwise CREATE new participant
}

getActiveParticipants(sessionId) {
  // Return participants where status = 'connected'
  // Used to send existing-participants list
}

handleDisconnect(socketId) {
  // Mark participant as 'disconnected' (can rejoin)
  // Don't delete - allows reconnection
}
```

### 4.3 MediaMTX (SFU)

**Purpose**: WebRTC Selective Forwarding Unit for streaming

**Configuration**:
```yaml
paths:
  ~^studio_.*:  # Accept all paths matching studio_{sessionId}_{userId}
    source: publisher
```

**Endpoints**:
- `POST /{path}/whip`: Publish stream (WHIP protocol)
- `POST /{path}/whep`: Subscribe to stream (WHEP protocol)

**Path Naming Convention**:
```
studio_{sessionId}_{userId}
```

Example: `studio_68f5a28f9317c5c267c7e9f5_68f3d45dab478f5aeae8e2c6`

## 5. Key Design Decisions

### 5.1 Local vs Remote Video Display

**Local Video (Own Camera)**:
- Use `localStream` directly
- Display immediately (no WebRTC/MediaMTX delay)
- Mirror horizontally for natural self-view
- Always visible to self (not in participants list)

**Remote Video (Others)**:
- Use streams from `participants` Map
- Received via MediaMTX WHEP
- Not mirrored
- Only show OTHER participants, never self

### 5.2 Participant Tracking

**Frontend (ResilientStudioContext)**:
```typescript
participants: Map<socketId, Participant>
// KEY: socketId (unique per connection)
// VALUE: { socketId, userId, userName, role, stream, ... }
```

**Backend (MongoDB)**:
```typescript
Participant {
  userId: ObjectId,      // User's account ID
  sessionId: ObjectId,   // Which session
  socketId: string,      // Current socket connection
  name: string,
  role: 'host' | 'guest' | 'producer',
  status: 'connected' | 'disconnected' | 'left',
  isCameraOn: boolean,
  isMicOn: boolean
}
```

**De-duplication Rule**:
- MongoDB: De-duplicate by `userId` (one participant per user account)
- Frontend: De-duplicate by `socketId` AND exclude self

### 5.3 Stream Publishing Strategy

Each participant publishes their stream to a unique MediaMTX path:
```
studio_{sessionId}_{userId}
```

Why `userId` and not `socketId`?
- UserId is stable across reconnections
- Allows subscribers to keep playing same path even if publisher reconnects
- MediaMTX handles reconnection internally

### 5.4 Connection Flow Order

**Critical**: The order matters!

1. **Get local media** (camera/mic) - Browser prompt
2. **Join session** (Socket.IO) - Get existing participants
3. **Publish own stream** (WHIP) - Make own stream available
4. **Subscribe to others** (WHEP) - Start receiving their streams

If WHIP happens before socket join, others won't know to subscribe.
If socket join happens before media, can't publish yet.

## 6. Current Issues and Fixes Needed

### Issue 1: Duplicate Participants
**Root Cause**: Frontend not filtering self from participants list
**Fix**:
```typescript
// In handleParticipantJoined and handleExistingParticipants
if (p.socketId === socket.id) {
  console.log('⚠️ Ignoring self in participants');
  return; // Skip adding self
}
```

### Issue 2: Publisher Timeout
**Root Cause**: Not enough ICE candidates gathered before sending offer
**Fix**: Wait 500ms after `setLocalDescription` before POST to WHIP

### Issue 3: Host Seeing Self in Grid
**Root Cause**: Trying to subscribe to own stream via MediaMTX
**Fix**:
- Local video uses `localStream` directly
- Only subscribe to MediaMTX streams for `participants` (others)
- Never add self to participants Map

### Issue 4: Path Not Configured
**Root Cause**: MediaMTX config didn't accept dynamic paths
**Fix**: Add regex pattern `~^studio_.*` in mediamtx.yml

## 7. Testing Checklist

### Unit Tests
- [ ] Frontend filters self from participants
- [ ] Backend de-duplicates by userId
- [ ] MediaMTX accepts studio_* paths

### Integration Tests
- [ ] Host joins → sees own camera locally
- [ ] Guest joins → host sees guest, guest sees host
- [ ] No duplicate participants showing
- [ ] MediaMTX shows "publishing" for both
- [ ] Participant count accurate (N-1, excluding self)

### E2E Tests
- [ ] 1 host → camera works
- [ ] 1 host + 1 guest → both see each other
- [ ] 1 host + 2 guests → all see each other
- [ ] Guest leaves → host sees them disappear
- [ ] Host leaves → session ends for all

## 8. Metrics and Monitoring

### Frontend Metrics
- Local stream acquisition time
- WHIP connection time
- WHEP connection time
- Connection state transitions
- Reconnection attempts

### Backend Metrics
- Active sessions count
- Participants per session
- Socket connections count
- Join request approval rate
- Average session duration

### MediaMTX Metrics
- Active publishers count
- Active subscribers count
- Bandwidth usage per path
- Connection failures
- ICE gathering time

## 9. Rollout Plan

### Phase 1: Fix Core Issues (Now)
1. Fix duplicate participant filtering
2. Fix MediaMTX path configuration
3. Fix WHIP publisher timeout
4. Verify local vs remote video display

### Phase 2: Stabilization
1. Add comprehensive logging
2. Add error boundaries
3. Add reconnection testing
4. Performance profiling

### Phase 3: Features
1. Recording
2. Live streaming
3. Screen sharing
4. Breakout rooms

## 10. References

- WebRTC WHIP Spec: https://www.ietf.org/archive/id/draft-ietf-wish-whip-08.html
- WebRTC WHEP Spec: https://www.ietf.org/archive/id/draft-murillo-whep-00.html
- MediaMTX Docs: https://github.com/bluenviron/mediamtx
- Socket.IO Docs: https://socket.io/docs/v4/

---

**Last Updated**: 2025-11-03
**Version**: 1.0
**Status**: Draft - Pending Implementation
