# Debug: 2x2 Canvas Issue - Detailed Investigation

## Date: 2025-11-03

## Summary

The WebRTC fix is working (log shows "No background effect - using original stream"), but VideoPlayer is still showing 2x2 canvas. We've added detailed debug logging to trace exactly where the problem is.

## Changes Made

### 1. WebRTCStreamManager.ts (ALREADY FIXED)
**Lines 116-122**: Skip canvas processing when blur:0 or none
```typescript
if (!effect ||
    effect.type === 'none' ||
    (effect.type === 'blur' && (!effect.value || effect.value === '0'))) {
  console.log('📹 [WebRTC] No background effect - using original stream');
  this.processedStream = this.mediaStream;
  return;
}
```

### 2. ResilientStudioContext.tsx (NEW DEBUG LOGGING)
**Lines 171-186**: Log stream details when retrieved from manager
```typescript
// DEBUG: Log stream details
if (stream) {
  const videoTrack = stream.getVideoTracks()[0];
  const settings = videoTrack?.getSettings();
  console.log('🎥 [ResilientStudio] Got local stream from manager:', {
    streamId: stream.id,
    videoTracks: stream.getVideoTracks().length,
    audioTracks: stream.getAudioTracks().length,
    videoTrackSettings: settings,
    trackWidth: settings?.width,
    trackHeight: settings?.height,
    frameRate: settings?.frameRate,
  });
}
```

### 3. VideoPlayer.tsx (NEW DEBUG LOGGING)
**Lines 35-46**: Log stream track details when setting on video element
```typescript
// DEBUG: Log stream track details
const videoTracks = stream.getVideoTracks();
const videoTrack = videoTracks[0];
const settings = videoTrack?.getSettings();
console.log('📹 [VideoPlayer] Setting stream on video element', {
  streamId: stream.id,
  videoTracksCount: videoTracks.length,
  videoTrackSettings: settings,
  trackWidth: settings?.width,
  trackHeight: settings?.height,
  frameRate: settings?.frameRate,
});
```

## Testing Instructions

### Step 1: Hard Refresh Browser
**CRITICAL**: You MUST do a hard refresh to get the new code!

- **Mac**: Cmd + Shift + R
- **Windows**: Ctrl + Shift + R
- **Or**: Clear browser cache and reload

### Step 2: Open Browser Console
Press F12 to open developer tools and go to Console tab.

### Step 3: Join as Host
Join the session as host and watch the console logs.

## Expected Console Logs

### ✅ SUCCESS (If everything is working):

```
📹 [WebRTC] Requesting media stream
✅ [WebRTC] Got media stream
📹 [WebRTC] No background effect - using original stream
📤 [WebRTC] Publishing to: http://localhost:8889/studio_.../whip
✅ [WebRTC] Publisher connected to MediaMTX

🎥 [ResilientStudio] Got local stream from manager: {
  streamId: "abc123...",
  videoTracks: 1,
  audioTracks: 1,
  videoTrackSettings: {
    deviceId: "...",
    facingMode: "user",
    frameRate: 30,
    width: 1920,
    height: 1080
  },
  trackWidth: 1920,        ← SHOULD BE 1920
  trackHeight: 1080,       ← SHOULD BE 1080
  frameRate: 30
}

📹 [VideoPlayer] Setting stream on video element {
  streamId: "abc123...",
  videoTracksCount: 1,
  trackWidth: 1920,        ← SHOULD BE 1920
  trackHeight: 1080,       ← SHOULD BE 1080
  frameRate: 30
}

📹 [VideoPlayer] Canvas sized: 1920 x 1080    ← SHOULD BE 1920x1080
✅ [VideoPlayer] Video ready
```

### ❌ PROBLEM (If still broken):

**Scenario A**: Stream from manager is 2x2
```
📹 [WebRTC] No background effect - using original stream

🎥 [ResilientStudio] Got local stream from manager: {
  trackWidth: 2,           ← PROBLEM: Should be 1920
  trackHeight: 2,          ← PROBLEM: Should be 1080
  ...
}
```
**This means**: WebRTCStreamManager is returning wrong stream despite fix

**Scenario B**: Stream from manager is correct, but VideoPlayer gets 2x2
```
🎥 [ResilientStudio] Got local stream from manager: {
  trackWidth: 1920,        ← CORRECT
  trackHeight: 1080,       ← CORRECT
  ...
}

📹 [VideoPlayer] Setting stream on video element {
  trackWidth: 2,           ← PROBLEM: Changed to 2x2
  trackHeight: 2,
  ...
}
```
**This means**: Stream is lost/changed between Context and VideoPlayer

**Scenario C**: VideoPlayer gets correct stream, but video element is 2x2
```
📹 [VideoPlayer] Setting stream on video element {
  trackWidth: 1920,        ← CORRECT
  trackHeight: 1080,       ← CORRECT
  ...
}

📹 [VideoPlayer] Canvas sized: 2 x 2    ← PROBLEM: video.videoWidth/Height wrong
```
**This means**: Video element hasn't loaded properly or timing issue

## What to Report Back

Please copy and paste ALL console logs from joining the session, especially:
1. All logs with `[WebRTC]` prefix
2. All logs with `[ResilientStudio]` prefix
3. All logs with `[VideoPlayer]` prefix

Specifically look for these values and report them:
- Track width/height from ResilientStudio log
- Track width/height from VideoPlayer "Setting stream" log
- Canvas width/height from "Canvas sized" log

## Additional Debugging

If the logs show Scenario C (stream is correct but video element is wrong), try this:

**In browser console**, type:
```javascript
document.querySelectorAll('video').forEach((v, i) => {
  console.log(`Video ${i}:`, {
    srcObject: v.srcObject,
    videoWidth: v.videoWidth,
    videoHeight: v.videoHeight,
    readyState: v.readyState,
    paused: v.paused,
    videoTracks: v.srcObject?.getVideoTracks().length,
    trackSettings: v.srcObject?.getVideoTracks()[0]?.getSettings()
  });
});
```

This will show ALL video elements on the page and their states.

## Files Modified

1. `frontend/lib/streaming/WebRTCStreamManager.ts` - Lines 116-122 (blur:0 fix)
2. `frontend/contexts/ResilientStudioContext.tsx` - Lines 171-186 (debug logging)
3. `frontend/components/studio/VideoPlayer.tsx` - Lines 35-46 (debug logging)

## Next Steps Based on Results

- **If Scenario A**: WebRTCStreamManager fix isn't working - investigate why processedStream is still 2x2
- **If Scenario B**: Stream is being modified between Context and VideoPlayer - investigate state updates
- **If Scenario C**: Video element loading issue - may need to wait longer or force dimensions

---

**Status**: ✅ Debug logging added, ready for testing
**Action Required**: Hard refresh browser and join as host, then report console logs
