# Critical Fix: Host Self-Stream Subscription Bug

## Date: 2025-11-03

## Problem Summary

**Symptom**: Host's camera view not showing, only avatar visible with "Camera is off" or "No stream - check console (F12)"

**Root Cause**: Host was trying to **subscribe (WHEP)** to their own stream, causing infinite reconnection loops and preventing the local camera from displaying.

## Technical Analysis

### What Was Happening:

1. ✅ Host captures camera successfully (`Stream: ✅`, `Camera: ON`, `Tracks: V:1 A:1`)
2. ✅ Host publishes stream to MediaMTX via WHIP
3. ❌ **BUG**: Host gets added to their own participants Map
4. ❌ Host tries to subscribe to their own stream via WHEP
5. ❌ MediaMTX returns error: `"no stream is available on path '..."`
6. ❌ Publisher disconnects, reconnection loop begins
7. ❌ Local camera view never shows because component thinks stream should come from MediaMTX

### Console Errors Observed:

```
[WebRTC Player] WHEP error response: {"error","no stream is available on path 'studio_68f5a28f9317c5c267c7e9f5_69071e68a7499db7aa719d64'"}
[Player Reconnection] Connection failed: Error: WHEP request failed: 404 Not Found
[VideoPlayer] Error playing video: AbortError: The play() request was interrupted by a new load request
[WebRTC] Publishing stopped
[Reconnection] State: connected → disconnected
```

### Root Cause: Stale Closure in React useEffect

The previous fix used a **state variable** `currentUserId` to track the current user:

```typescript
// ❌ PROBLEMATIC CODE
const [currentUserId, setCurrentUserId] = useState<string | null>(null);

// In joinSession:
setCurrentUserId(userId); // Sets state

// In useEffect with socket handlers:
useEffect(() => {
  const handleParticipantJoined = (p) => {
    if (p.userId === currentUserId) { // currentUserId is null here!
      return; // Skip self
    }
    // Add participant...
  };

  socket.on('participant-joined', handleParticipantJoined);
  // ...
}, [socket, sessionId, currentUserId]); // Re-runs when currentUserId changes
```

**The Problem:**

1. Component mounts → `currentUserId = null`
2. useEffect runs → Socket handlers registered with `currentUserId = null`
3. `joinSession()` called → Sets `currentUserId = "69071e68a7499db7aa719d64"`
4. **Socket events arrive** (participant-joined, etc.)
5. **Handlers execute with OLD closure** → `currentUserId` is still `null`!
6. Self-check fails: `p.userId === null` → false
7. Host gets added to participants
8. useEffect re-runs with new `currentUserId`
9. Handlers re-register, but damage already done

This is a **classic React stale closure bug** - the event handlers captured the initial `null` value and used it even after state updated.

## The Fix: Use React Ref Instead of State

Refs update **immediately** and don't suffer from stale closures:

```typescript
// ✅ FIXED CODE
const currentUserIdRef = useRef<string | null>(null);

// In joinSession:
currentUserIdRef.current = userId; // Updates immediately

// In useEffect with socket handlers:
useEffect(() => {
  const handleParticipantJoined = (p) => {
    if (p.userId === currentUserIdRef.current) { // Always current value!
      return; // Skip self
    }
    // Add participant...
  };

  socket.on('participant-joined', handleParticipantJoined);
  // ...
}, [socket, sessionId]); // No need for currentUserIdRef in dependencies
```

**Why This Works:**

- ✅ Ref updates **immediately** when `joinSession()` is called
- ✅ Event handlers always read the **current value** via `.current`
- ✅ No stale closures - handlers use live value
- ✅ No unnecessary re-renders or effect re-runs

## Files Modified

### frontend/contexts/ResilientStudioContext.tsx

**Changes:**

1. **Line 91**: Changed from state to ref:
   ```typescript
   // Before:
   const [currentUserId, setCurrentUserId] = useState<string | null>(null);

   // After:
   const currentUserIdRef = useRef<string | null>(null);
   ```

2. **Line 125**: Update ref instead of state:
   ```typescript
   // Before:
   setCurrentUserId(userId);

   // After:
   currentUserIdRef.current = userId;
   ```

3. **Lines 343, 402**: Use ref in self-checks:
   ```typescript
   // Before:
   if (p.socketId === socket.id || p.userId === currentUserId) {

   // After:
   if (p.socketId === socket.id || p.userId === currentUserIdRef.current) {
   ```

4. **Line 525**: Remove from dependencies:
   ```typescript
   // Before:
   }, [socket, sessionId, currentUserId]);

   // After:
   }, [socket, sessionId]);
   ```

## Expected Behavior After Fix

### ✅ Host View:
- Host's camera displays immediately via **local stream** (no MediaMTX round-trip)
- Host does NOT appear in their own participants list
- Host does NOT try to subscribe to their own stream
- Console shows: `⚠️ [ResilientStudio] Ignoring self in participant-joined event`

### ✅ Guest View:
- Guests subscribe to host's stream via WHEP
- Guests can see host's camera
- Guests can see other guests' cameras
- Host can see all guests' cameras

### ✅ MediaMTX:
- Only WHIP (publish) connections from host, no WHEP (subscribe)
- WHIP + WHEP connections from guests (publish own + subscribe to others)

## Testing Checklist

### Before Testing:
```bash
# Clean MongoDB
mongosh opus-dev --eval "db.participants.deleteMany({})"

# Restart services
pkill -9 mediamtx node
npm run dev
```

### Test Case 1: Host Joins
- [ ] Host opens session
- [ ] ✅ Host sees own camera immediately (not "Camera is off")
- [ ] ✅ Debug overlay shows: `Stream: ✅`, `Camera: ON`, `Tracks: V:1 A:1`
- [ ] ✅ Console shows: `👤 [ResilientStudio] Set currentUserId to: ...`
- [ ] ✅ No WHEP errors in console
- [ ] ✅ Participants sidebar shows "1 participant" (just host, labeled "You")

### Test Case 2: Guest Joins
- [ ] Guest opens session in incognito
- [ ] Guest requests to join
- [ ] Host approves
- [ ] ✅ Host sees guest's camera in video grid
- [ ] ✅ Guest sees host's camera in video grid
- [ ] ✅ Console shows self-exclusion logs for both:
   - Host: `⚠️ Ignoring self in participant-joined event`
   - Guest: `⚠️ Ignoring self in participant-joined event`

### Test Case 3: Multiple Guests
- [ ] Add 2nd guest
- [ ] ✅ Host sees both guests
- [ ] ✅ Each guest sees host + other guest
- [ ] ✅ No one sees themselves in participants list
- [ ] ✅ MediaMTX shows 3 publishing paths, 6+ subscribing paths

### Test Case 4: MediaMTX Logs
```bash
tail -f /Users/vipul/Desktop/Project/Opus/mediamtx.log
```

Expected for 1 host + 1 guest:
```
[WebRTC] [session xxx] is publishing to path 'studio_..._host_userId'
[WebRTC] [session yyy] is publishing to path 'studio_..._guest_userId'
[WebRTC] [session zzz] is reading from path 'studio_..._guest_userId' (host subscribing)
[WebRTC] [session www] is reading from path 'studio_..._host_userId' (guest subscribing)
```

**Should NOT see:**
- Host reading from their own publishing path
- Multiple failed connection attempts
- "no stream is available" errors

## Console Logs to Look For

### ✅ Success Indicators:

```
👤 [ResilientStudio] Set currentUserId to: 69071e68a7499db7aa719d64
🎙️ [ResilientStudio] Joining session: 68f5a28f... as host
📹 [WebRTC] Requesting media stream
✅ [WebRTC] Got media stream
📤 [WebRTC] Publishing to: http://localhost:8889/studio_.../whip
✅ [WebRTC] Publisher connected to MediaMTX
⚠️ [ResilientStudio] Ignoring self in participant-joined event: {
  matchedSocketId: false,
  matchedUserId: true,
  ourUserId: "69071e68a7499db7aa719d64"
}
🎬 [Host] Rendering session view: {
  isJoined: true,
  hasLocalStream: true,
  isCameraOn: true,
  participantsCount: 1 (for 1 guest)
}
```

### ❌ Error Indicators (Should NOT Appear):

```
❌ [WebRTC Player] WHEP error response: {"error","no stream is available..."}
❌ [Player Reconnection] Connection failed: Error: WHEP request failed: 404 Not Found
❌ [WebRTC] Publishing stopped
❌ [Reconnection] State: connected → disconnected
```

## Why This Fix is Critical

### Defense-in-Depth:

The fix provides **multiple layers** of self-exclusion:

1. **Backend filtering** - `socket.to()` excludes sender
2. **Frontend socketId check** - `p.socketId === socket.id`
3. **Frontend userId check** - `p.userId === currentUserIdRef.current` ← **NEW, RELIABLE**

Even if backend sends incorrect data or socketId changes during reconnection, the userId check will catch it.

### Performance Impact:

- ✅ No wasted WHEP connections trying to subscribe to own stream
- ✅ No reconnection loops consuming resources
- ✅ Faster initial load (no failed connection attempts)
- ✅ Lower MediaMTX server load

### User Experience:

- ✅ Host sees camera immediately (no "Camera is off" state)
- ✅ Clean participants list (no duplicate host)
- ✅ Reliable video for all participants

## Rollback Instructions

If this fix causes issues:

```bash
cd /Users/vipul/Desktop/Project/Opus
git diff frontend/contexts/ResilientStudioContext.tsx

# To revert:
git checkout frontend/contexts/ResilientStudioContext.tsx
```

## Related Issues

This fix also resolves:
- **Issue #1**: Duplicate host in participants list
- **Issue #2**: "Camera is off" shown despite camera being on
- **Issue #3**: Infinite reconnection loops in MediaMTX
- **Issue #4**: `AbortError: The play() request was interrupted` in VideoPlayer

## Next Steps

After verifying this works:

1. ✅ Remove debug overlay from HostView (lines 651-657)
2. ✅ Remove excessive console logs (keep critical ones only)
3. ✅ Test with 3+ participants
4. ✅ Test reconnection scenarios (disconnect/reconnect)
5. ✅ Test camera/mic toggle during session

---

**Status**: ✅ Fix applied and ready for testing
**Priority**: 🔴 CRITICAL - Blocks all video functionality
**Impact**: All users (host + guests)
