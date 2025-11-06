# WebSocket Connection Handling - Implementation Checklist

Quick reference checklist for implementing robust WebSocket connection handling in your video conferencing app.

---

## Phase 1: Frontend Connection State Tracking

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/contexts/SocketContext.tsx`

- [ ] Add `connectionState` state: `'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'timeout'`
- [ ] Add `reconnectAttempt` state (number)
- [ ] Configure Socket.IO client with reconnection settings:
  - [ ] `reconnection: true`
  - [ ] `reconnectionAttempts: Infinity`
  - [ ] `reconnectionDelay: 1000`
  - [ ] `reconnectionDelayMax: 5000`
  - [ ] `timeout: 20000`
- [ ] Add event handler: `socket.on('connect', ...)`
- [ ] Add event handler: `socket.on('disconnect', (reason, details) => ...)`
  - [ ] Check disconnect reason to determine reconnection behavior
  - [ ] Set state to 'reconnecting' for network issues
  - [ ] Set state to 'disconnected' for intentional disconnects
- [ ] Add event handler: `socket.on('connect_error', ...)`
- [ ] Add event handler: `socket.on('reconnect_attempt', ...)`
- [ ] Add event handler: `socket.on('reconnect', ...)`
- [ ] Add event handler: `socket.on('reconnect_failed', ...)`
- [ ] Export `connectionState` and `reconnectAttempt` in context value
- [ ] Test: Connection state updates correctly on network changes

---

## Phase 2: Participant Reconnection Tracking

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx`

- [ ] Add `connectionState` field to `ResilientParticipant` interface:
  - [ ] Type: `'connected' | 'reconnecting' | 'removed'`
- [ ] Add optional `disconnectedAt` field (timestamp)
- [ ] Add socket event handler: `participant-reconnecting`
  - [ ] Update participant state to 'reconnecting'
  - [ ] Store `disconnectedAt` timestamp
- [ ] Add socket event handler: `participant-timeout`
  - [ ] Remove participant from map
  - [ ] Show toast notification
- [ ] Update existing `participant-left` handler:
  - [ ] Check `isPermanent` flag
  - [ ] Remove immediately if permanent
  - [ ] Mark as reconnecting if temporary
- [ ] Test: Participants show reconnecting state when another user disconnects

---

## Phase 3: Backend Timeout Management

**File:** `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts`

- [ ] Add timeout tracking map at top of file:
  ```typescript
  const participantTimeouts = new Map<string, NodeJS.Timeout>();
  const RECONNECTION_TIMEOUT = 60000; // 60 seconds
  ```
- [ ] Enhance `socket.on('disconnect', ...)` handler:
  - [ ] Get participant by socketId
  - [ ] Start timeout (setTimeout for 60 seconds):
    - [ ] Check if participant reconnected
    - [ ] Mark as 'left' if timeout expires
    - [ ] Emit `participant-timeout` event
    - [ ] Clean up timeout from map
  - [ ] Store timeout ID in map
  - [ ] Mark participant as 'disconnected' (not 'left')
  - [ ] Emit `participant-reconnecting` event to session
- [ ] Update `socket.on('join-studio', ...)` handler:
  - [ ] Check for existing participant with status 'disconnected'
  - [ ] Cancel their timeout if rejoining:
    - [ ] Get timeout ID from map
    - [ ] Call `clearTimeout()`
    - [ ] Delete from map
  - [ ] Log successful rejoin
- [ ] Add new event handler: `socket.on('browser-close', ...)`
  - [ ] Cancel timeout (explicit leave, not disconnect)
  - [ ] Call `handleLeaveStudio()` with `isPermanent: true`
- [ ] Add cleanup on server shutdown:
  ```typescript
  process.on('SIGTERM', () => {
    participantTimeouts.forEach(timeout => clearTimeout(timeout));
    participantTimeouts.clear();
  });
  ```
- [ ] Test: Participant is removed after 60 seconds of disconnect
- [ ] Test: Timeout is cancelled when participant rejoins

---

## Phase 4: Browser Close Detection

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx`

- [ ] Add useEffect for page lifecycle:
  - [ ] Define `handlePageHide` function:
    - [ ] Check `event.persisted === false`
    - [ ] Emit `browser-close` socket event
    - [ ] Use `navigator.sendBeacon` as backup
    - [ ] Call `socket.disconnect()`
  - [ ] Detect correct event type (pagehide vs unload)
  - [ ] Add event listener
  - [ ] Return cleanup function
- [ ] Test: Browser close sends explicit leave signal

**Backend File:** `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts`

- [ ] Event handler already added in Phase 3 ✓

**Backend REST Endpoint (optional but recommended):**

**File:** `/Users/vipul/Desktop/Project/Opus/backend/src/server.ts` or create new route file

- [ ] Create POST endpoint: `/api/studio/leave`
- [ ] Accept body: `{ socketId, sessionId, userId }`
- [ ] Find participant by socketId/userId
- [ ] Mark as 'left'
- [ ] Emit `participant-left` via Socket.IO
- [ ] Return 200 OK
- [ ] Test: sendBeacon successfully triggers cleanup

---

## Phase 5: Rejoin Flow Enhancement

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/app/studio/[sessionId]/page.tsx`

- [ ] Add useEffect to check session state before joining:
  - [ ] Emit `check-session-state` event
  - [ ] Listen for `session-state` response
  - [ ] Handle `canRejoin: false`:
    - [ ] If reason is "Session has ended" → redirect to dashboard
    - [ ] If reason is "You left the session" → redirect to setup page
    - [ ] Show toast notification
  - [ ] Handle `canRejoin: true`:
    - [ ] Call `joinSession()` normally
  - [ ] Clean up listener in return function
- [ ] Test: Participant cannot rejoin after explicit leave
- [ ] Test: Participant can rejoin after disconnect
- [ ] Test: Participant redirected when session ends

**Backend File:** `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts`

- [ ] Event handler `check-session-state` already exists ✓

---

## Phase 6: UI Components

### Reconnection Banner Component

**File:** Create `/Users/vipul/Desktop/Project/Opus/frontend/components/studio/ReconnectionBanner.tsx`

- [ ] Create functional component
- [ ] Accept props: `connectionState`, `reconnectAttempt`
- [ ] Show banner for 'reconnecting' state:
  - [ ] Display loading spinner
  - [ ] Show "Reconnecting... (Attempt X)"
  - [ ] Yellow background
- [ ] Show banner for 'timeout' state:
  - [ ] Display "Connection lost. Please refresh the page."
  - [ ] Red background
- [ ] Hide for 'connected' state
- [ ] Style with Tailwind CSS

**File:** Update `/Users/vipul/Desktop/Project/Opus/frontend/app/studio/[sessionId]/page.tsx`

- [ ] Import ReconnectionBanner
- [ ] Get connectionState from useSocket()
- [ ] Render banner at top of layout:
  ```tsx
  <ReconnectionBanner
    connectionState={connectionState}
    reconnectAttempt={reconnectAttempt}
  />
  ```

### Video Player Reconnecting Overlay

**File:** Update `/Users/vipul/Desktop/Project/Opus/frontend/components/studio/VideoPlayer.tsx`

- [ ] Check participant.connectionState
- [ ] Show overlay when 'reconnecting':
  - [ ] Dark semi-transparent background
  - [ ] Loading spinner
  - [ ] Text: "{userName} is reconnecting..."
  - [ ] Timer showing seconds since disconnect
- [ ] Calculate elapsed time:
  ```typescript
  const elapsedSeconds = Math.floor(
    (Date.now() - participant.disconnectedAt!) / 1000
  );
  ```
- [ ] Update timer every second (use setInterval)

---

## Phase 7: Testing

### Unit Tests

- [ ] Test timeout cancellation logic
- [ ] Test disconnect reason handling
- [ ] Test rejoin eligibility check

### Integration Tests

- [ ] Test full reconnection flow (disconnect → reconnect)
- [ ] Test timeout flow (disconnect → 60s → removal)
- [ ] Test browser close cleanup
- [ ] Test rejoin after disconnect
- [ ] Test blocked rejoin after explicit leave

### Manual Testing Scenarios

- [ ] **Normal reconnect:**
  - Turn off WiFi for 5 seconds
  - Turn WiFi back on
  - Verify auto-reconnect
  - Verify video/audio resume

- [ ] **Timeout removal:**
  - Turn off WiFi for 65 seconds
  - Verify "reconnecting" shown to others for 60s
  - Verify participant removed after 60s
  - Verify cannot rejoin without approval

- [ ] **Browser close:**
  - Close browser tab
  - Verify immediate removal (no reconnecting)
  - Verify cannot rejoin without approval

- [ ] **Page refresh:**
  - Refresh page during session
  - Verify leave signal sent
  - Verify can rejoin automatically

- [ ] **Multiple tabs:**
  - Open same session in two tabs
  - Close one tab
  - Verify other tab continues working

- [ ] **Network fluctuation:**
  - Toggle WiFi on/off multiple times
  - Verify no duplicate participants
  - Verify clean reconnection

---

## Performance & Monitoring

### Backend Optimizations

- [ ] Add database indexes:
  ```typescript
  ParticipantSchema.index({ sessionId: 1, userId: 1, status: 1 });
  ParticipantSchema.index({ socketId: 1 });
  ```

- [ ] Add rate limiting for reconnections:
  - [ ] Track last reconnection attempt per user
  - [ ] Enforce 5-second cooldown
  - [ ] Reject rapid reconnection spam

- [ ] Add timeout cleanup on shutdown:
  - [ ] SIGTERM handler
  - [ ] Clear all timeouts
  - [ ] Clean up maps

### Frontend Optimizations

- [ ] Debounce connection state updates (avoid UI flicker)
- [ ] Memoize participant lists
- [ ] Sort participants by connection state (connected first)

### Monitoring & Logging

- [ ] Log all disconnect reasons
- [ ] Log reconnection attempts
- [ ] Log timeout removals
- [ ] Log rejoin successes/failures
- [ ] Add metrics:
  - [ ] Average reconnection time
  - [ ] Reconnection success rate
  - [ ] Timeout removal rate

---

## Documentation

- [ ] Update README with connection handling behavior
- [ ] Document timeout configuration (how to change 60s default)
- [ ] Document disconnect reasons
- [ ] Add troubleshooting guide for connection issues

---

## Deployment Checklist

- [ ] Test in production-like environment
- [ ] Test with actual network issues (not just simulated)
- [ ] Test with multiple concurrent users
- [ ] Verify Socket.IO server configuration (pingInterval, pingTimeout)
- [ ] Verify nginx/proxy timeout settings (must be > 45 seconds)
- [ ] Add monitoring alerts for connection issues
- [ ] Document rollback plan

---

## Rollout Strategy

### Phase 1: Canary (10% of users)
- [ ] Deploy to staging
- [ ] Enable for 10% of production users
- [ ] Monitor error rates
- [ ] Monitor reconnection metrics

### Phase 2: Gradual Rollout (50%)
- [ ] Increase to 50% of users
- [ ] Monitor for 24 hours
- [ ] Check user feedback

### Phase 3: Full Rollout (100%)
- [ ] Deploy to all users
- [ ] Monitor closely for first week
- [ ] Gather user feedback
- [ ] Iterate on UX improvements

---

## Success Metrics

- [ ] Reconnection success rate > 95%
- [ ] Average reconnection time < 3 seconds
- [ ] Timeout removal rate < 5%
- [ ] No duplicate participant errors
- [ ] No memory leaks from orphaned timeouts

---

## Support & Maintenance

### Common Issues & Solutions

**Issue:** Participants stuck in "reconnecting" state
- **Solution:** Check timeout is properly set and cancelling on rejoin

**Issue:** Duplicate participants after reconnect
- **Solution:** Ensure old socketId is removed from map on disconnect

**Issue:** Cannot rejoin after refresh
- **Solution:** Check participant status is 'disconnected' not 'left' on disconnect

**Issue:** Memory leaks from timeouts
- **Solution:** Always clear timeouts on rejoin or server shutdown

---

**Start with Phase 1 and work through sequentially. Test thoroughly after each phase before moving to the next.**
