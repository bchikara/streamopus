# Fix: React Strict Mode Stream Stopping Issue

## Date: 2025-11-03

## Problem Summary

**Symptom**: Video shows as 2x2 black block despite stream existing with correct 1920x1080 dimensions

**Console Evidence**:
```
🎥 [ResilientStudio] Got local stream from manager: {
  trackWidth: 1920,  ✅ CORRECT!
  trackHeight: 1080
}

⏹️ [Reconnection] Stopping publishing  ❌ TRACKS STOPPED HERE!
⏹️ [WebRTC] Stopping publishing

📹 [VideoPlayer] Setting stream on video element {
  trackWidth: undefined,  ❌ Tracks are stopped!
  trackHeight: undefined
}

✅ [VideoPlayer] Video ready: {videoWidth: 2, videoHeight: 2}  ❌ Stopped stream = 2x2
```

**Root Cause**:
React Strict Mode (in development) intentionally unmounts and remounts components to test cleanup logic. When the component unmounted, `stopPublishing()` was stopping the camera/mic tracks. When it remounted, VideoPlayer tried to use the stopped stream, which showed as 2x2 pixels.

## Technical Analysis

### The Problem Flow:

1. Component mounts → joinSession called
2. Stream created (1920x1080) ✅
3. **React Strict Mode unmounts component** (testing cleanup)
4. Cleanup runs → `stopPublishing()` called
5. `stopPublishing()` stops camera/mic tracks ❌
6. **React Strict Mode remounts component**
7. VideoPlayer gets the stream (same stream ID)
8. But tracks are stopped (`readyState: 'ended'`)
9. Video element shows 2x2 (default for no video) ❌

### Why This Happened:

The `stopPublishing()` method was too aggressive:
```typescript
// BEFORE (Lines 346-354):
// Stop media tracks
if (this.mediaStream) {
  this.mediaStream.getTracks().forEach(track => track.stop());  ❌ Always stopped!
  this.mediaStream = null;
}
```

This was correct for when a user **actually leaves** the studio, but NOT correct for React Strict Mode's temporary unmount/remount cycle.

## The Fix

### Separation of Concerns:

We separated two different operations:
1. **Stop publishing to MediaMTX** (close peer connection)
2. **Stop camera/mic** (release media devices)

### Changes Made:

#### 1. WebRTCStreamManager.ts (Lines 327-379)
Added `stopTracks` parameter to control whether to stop media tracks:

```typescript
stopPublishing(stopTracks: boolean = false): void {
  console.log('⏹️ [WebRTC] Stopping publishing', { stopTracks });

  // Always close peer connection
  if (this.peerConnection) {
    this.peerConnection.close();
    this.peerConnection = null;
  }

  // Only stop media tracks if explicitly requested
  if (stopTracks) {
    console.log('🛑 [WebRTC] Stopping media tracks');
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    }
  } else {
    console.log('📹 [WebRTC] Keeping media tracks alive (streams will be reused)');
  }
}
```

**Default `stopTracks=false`**: Keeps camera/mic alive for React remounting
**Explicit `stopTracks=true`**: Stops camera/mic when user actually leaves

#### 2. WebRTCReconnectionManager.ts (Lines 166-189)
Pass through the `stopTracks` parameter:

```typescript
stopPublishing(stopTracks: boolean = false): void {
  // Stop stream (pass through stopTracks parameter)
  this.streamManager.stopPublishing(stopTracks);

  // Reset state
  this.updateConnectionState('disconnected');
  ...
}
```

#### 3. ResilientStudioContext.tsx

**Cleanup Effect (Lines 564-588)**:
```typescript
useEffect(() => {
  return () => {
    // Stop publishing BUT keep media tracks alive (stopTracks=false)
    if (reconnectionManagerRef.current) {
      reconnectionManagerRef.current.stopPublishing(false);  // Keep tracks alive!
    }

    // DON'T stop local stream tracks here!
    // They will be stopped in leaveSession() when user actually leaves.
  };
}, []);  // Empty deps - only run on actual unmount
```

**Leave Session (Lines 238-248)**:
```typescript
const leaveSession = useCallback(() => {
  // Stop publishing AND stop media tracks (camera/mic)
  if (reconnectionManagerRef.current) {
    reconnectionManagerRef.current.stopPublishing(true);  // stopTracks=true
    reconnectionManagerRef.current = null;
  }
  ...
}, [socket, sessionId]);
```

#### 4. Added Track State Validation (Debug)

**ResilientStudioContext.tsx (Lines 171-199)**:
```typescript
// Check if tracks are stopped
if (videoTrack?.readyState === 'ended') {
  console.error('❌ [ResilientStudio] Video track is ENDED/STOPPED! Cannot use this stream.');
  setLocalStream(null);
  return;
}
```

**VideoPlayer.tsx (Lines 35-53)**:
```typescript
const videoTrack = videoTracks[0];
console.log('📹 [VideoPlayer] Setting stream on video element', {
  trackReadyState: videoTrack?.readyState,  // 'live' or 'ended'
  ...
});

if (videoTrack?.readyState === 'ended') {
  console.error('❌ [VideoPlayer] Video track is ENDED/STOPPED! Stream cannot be used.');
}
```

## Expected Behavior After Fix

### Console Logs:

**Before Fix**:
```
✅ [WebRTC] Publishing started successfully
🧹 [ResilientStudio] Cleanup running
⏹️ [Reconnection] Stopping publishing
⏹️ [WebRTC] Stopping publishing
🛑 [WebRTC] Stopping media tracks  ❌ Tracks stopped!
📹 [VideoPlayer] Video track is ENDED/STOPPED!  ❌
videoWidth: 2, videoHeight: 2  ❌
```

**After Fix**:
```
✅ [WebRTC] Publishing started successfully
🧹 [ResilientStudio] Cleanup running (unmount or strict mode)
⏹️ [Reconnection] Stopping publishing {stopTracks: false}
⏹️ [WebRTC] Stopping publishing {stopTracks: false}
📹 [WebRTC] Keeping media tracks alive (streams will be reused)  ✅
📹 [VideoPlayer] Setting stream {trackReadyState: 'live', trackWidth: 1920, trackHeight: 1080}  ✅
videoWidth: 1920, videoHeight: 1080  ✅
```

## Testing Instructions

### Step 1: Hard Refresh Browser
**CRITICAL**: Clear cache and hard refresh!
- Mac: Cmd + Shift + R
- Windows: Ctrl + Shift + R

### Step 2: Open Console (F12)

### Step 3: Join as Host

### Expected Results:

✅ **Stream tracks stay alive during React Strict Mode unmount/remount**
✅ **Video shows at full resolution (1920x1080, not 2x2)**
✅ **No "Track is ENDED/STOPPED" errors**
✅ **Camera displays immediately on host view**

### Test Scenarios:

#### Test 1: Normal Join (React Strict Mode)
- Join as host
- Console should show: `📹 [WebRTC] Keeping media tracks alive`
- Video should show immediately at 1920x1080
- No 2x2 canvas

#### Test 2: Explicit Leave
- Join as host
- Click "Leave" button
- Console should show: `⏹️ [Reconnection] Stopping publishing {stopTracks: true}`
- Console should show: `🛑 [WebRTC] Stopping media tracks`
- Camera light should turn off (tracks stopped)

#### Test 3: Reconnection
- Join as host
- Disconnect network briefly
- Reconnect
- Console should show: `📹 [WebRTC] Keeping media tracks alive`
- Video should continue using same tracks

## Files Modified

1. `frontend/lib/streaming/WebRTCStreamManager.ts`
   - Lines 327-379: Added `stopTracks` parameter

2. `frontend/lib/streaming/WebRTCReconnectionManager.ts`
   - Lines 166-189: Pass through `stopTracks` parameter

3. `frontend/contexts/ResilientStudioContext.tsx`
   - Lines 238-248: Pass `stopTracks=true` when leaving
   - Lines 564-588: Pass `stopTracks=false` in cleanup
   - Lines 171-199: Added track state validation

4. `frontend/components/studio/VideoPlayer.tsx`
   - Lines 35-53: Added track state logging and validation

## Benefits

### 1. Supports React Strict Mode
- Component can unmount/remount without stopping camera
- Works correctly in development and production
- Proper cleanup testing without breaking functionality

### 2. Efficient Resource Usage
- Camera/mic stay on during reconnections
- No unnecessary getUserMedia calls
- Faster reconnection times

### 3. Better User Experience
- No black screen during React remounting
- Instant video display (1920x1080)
- Seamless reconnection experience

### 4. Separation of Concerns
- Clear distinction between "stop publishing" and "stop camera"
- Explicit control over when to release media devices
- Easier to reason about and debug

## Rollback Instructions

If this fix causes issues:

```bash
cd /Users/vipul/Desktop/Project/Opus

# Check what changed
git diff frontend/lib/streaming/WebRTCStreamManager.ts
git diff frontend/lib/streaming/WebRTCReconnectionManager.ts
git diff frontend/contexts/ResilientStudioContext.tsx
git diff frontend/components/studio/VideoPlayer.tsx

# To revert all changes:
git checkout frontend/lib/streaming/WebRTCStreamManager.ts
git checkout frontend/lib/streaming/WebRTCReconnectionManager.ts
git checkout frontend/contexts/ResilientStudioContext.tsx
git checkout frontend/components/studio/VideoPlayer.tsx
```

## Related Fixes

This fix works together with the previous fixes:
1. ✅ WebRTC blur:0 fix - Skip canvas when no effect
2. ✅ Host self-tracking fix - Use ref instead of state
3. ✅ Duplicate join requests fix - Use hasRequestedJoin flag
4. ✅ **NEW: React Strict Mode fix - Keep tracks alive during remount**

---

**Status**: ✅ Fix applied and ready for testing
**Priority**: 🔴 CRITICAL - Blocks video display in development
**Impact**: All development environments using React Strict Mode
**Production Impact**: ✅ No negative impact - cleaner lifecycle management

**Ready to Test**: YES - Hard refresh browser now!
