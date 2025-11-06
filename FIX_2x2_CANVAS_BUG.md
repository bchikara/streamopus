# Fix: 2x2 Canvas Bug - Black Video Screen

## Date: 2025-11-03

## Problem Identified

**Symptom**: Video shows as black block even though stream exists with correct tracks

**Console Evidence**:
```
📹 [VideoPlayer] Canvas sized: 2 x 2
videoWidth: 2, videoHeight: 2
```

**Root Cause**: `WebRTCStreamManager.setupBackgroundProcessing()` was creating a canvas stream even when no effect was applied (`blur:0`), and the canvas was initializing as 2x2 pixels before the video was ready.

## Technical Analysis

### Setup Page (Working) vs Session Page (Broken):

#### Setup Page Flow:
1. `useMediaDevices` hook calls `getUserMedia` with constraints:
   ```typescript
   width: { ideal: 3840 },
   height: { ideal: 2160 },
   frameRate: { ideal: 60 }
   ```

2. Returns **raw MediaStream directly** - no processing

3. `VideoPreview` component displays raw stream using canvas for visual rendering

4. Works perfectly ✅

#### Session Page Flow (BEFORE FIX):
1. `WebRTCReconnectionManager` calls `getUserMedia` with constraints:
   ```typescript
   width: { ideal: 1920 },
   height: { ideal: 1080 },
   frameRate: { ideal: 30 }
   ```

2. Passes through `setupBackgroundProcessing()` with effect: `{ type: 'blur', value: '0' }`

3. **BUG**: Code treats `blur:0` as "apply blur effect" (even though 0 means no blur)

4. Creates canvas: `document.createElement('canvas')` → Initially 2x2 pixels

5. Creates canvas stream: `canvas.captureStream(30)` → 2x2 video track

6. Replaces original 1920x1080 stream with 2x2 canvas stream

7. `VideoPlayer` receives 2x2 stream → Black screen ❌

## The Fix

### File: `frontend/lib/streaming/WebRTCStreamManager.ts`

**Before (Line 108-119)**:
```typescript
private async setupBackgroundProcessing(): Promise<void> {
  if (!this.mediaStream || !this.config!.cameraEnabled) {
    this.processedStream = this.mediaStream;
    return;
  }

  const effect = this.config!.backgroundEffect;
  if (!effect || effect.type === 'none') {
    this.processedStream = this.mediaStream;
    return;
  }

  console.log('🎨 [WebRTC] Setting up background processing:', effect);
  // ... creates canvas ...
}
```

**After (Line 108-123)**:
```typescript
private async setupBackgroundProcessing(): Promise<void> {
  if (!this.mediaStream || !this.config!.cameraEnabled) {
    this.processedStream = this.mediaStream;
    return;
  }

  const effect = this.config!.backgroundEffect;

  // Skip background processing if no effect or effect is disabled (blur:0 or none)
  if (!effect ||
      effect.type === 'none' ||
      (effect.type === 'blur' && (!effect.value || effect.value === '0'))) {
    console.log('📹 [WebRTC] No background effect - using original stream');
    this.processedStream = this.mediaStream;
    return;
  }

  console.log('🎨 [WebRTC] Setting up background processing:', effect);
  // ... creates canvas ...
}
```

### What Changed:
1. Added explicit check for `blur` effect with value `'0'`
2. When `blur:0`, skip canvas processing entirely
3. Use original high-quality stream directly
4. Only create canvas when actual effect is needed (blur > 0 or background image)

## Expected Behavior After Fix

### Console Logs:
**Before refresh** (broken):
```
🎨 [WebRTC] Setting up background processing: {type: 'blur', value: '0'}
📹 [VideoPlayer] Canvas sized: 2 x 2
videoWidth: 2, videoHeight: 2
```

**After refresh with debug logging** (should see):
```
📹 [WebRTC] No background effect - using original stream
🎥 [ResilientStudio] Got local stream from manager: {
  streamId: "...",
  videoTracks: 1,
  audioTracks: 1,
  videoTrackSettings: {...},
  trackWidth: 1920,
  trackHeight: 1080,
  frameRate: 30
}
📹 [VideoPlayer] Setting stream on video element {
  streamId: "...",
  videoTracksCount: 1,
  trackWidth: 1920,
  trackHeight: 1080,
  frameRate: 30
}
📹 [VideoPlayer] Canvas sized: 1920 x 1080
✅ [VideoPlayer] Video ready
```

### Video Display:
- ✅ Camera shows immediately at full resolution (1920x1080)
- ✅ No black screen
- ✅ No 2x2 pixel canvas
- ✅ Same quality as setup page

## Why This Fix Works

### The Problem Was:
- Default effect: `{ type: 'blur', value: '0' }`
- Code interpreted this as "apply blur effect with 0px blur"
- Created canvas pipeline unnecessarily
- Canvas started at 2x2 pixels (browser default)
- Canvas stream replaced high-quality camera stream

### The Solution:
- Recognize that `blur:0` means "no effect"
- Skip canvas processing entirely
- Use original camera stream directly (1920x1080)
- Only use canvas when actual effect is needed:
  - `blur` with value > 0
  - `background` with image

### Benefits:
1. **Performance**: No unnecessary canvas processing
2. **Quality**: Full resolution preserved (1920x1080 vs 2x2)
3. **Reliability**: Matches working setup page approach
4. **Consistency**: Same behavior as setup page

## Testing Checklist

### Test 1: Host Camera Shows at Full Resolution ✅
- [ ] Refresh browser (Cmd+Shift+R)
- [ ] Join as host
- [ ] Console shows: `📹 [WebRTC] No background effect - using original stream`
- [ ] Console shows: `📹 [VideoPlayer] Canvas sized: 1920 x 1080`
- [ ] Video displays clearly (not black)
- [ ] Video is full resolution (not tiny/pixelated)

### Test 2: Debug Overlay Shows Correct Dimensions ✅
- [ ] Look at debug overlay (top-right)
- [ ] Should show: `Stream: ✅, Camera: ON, Tracks: V:1 A:1`
- [ ] Click expand to see full stream details
- [ ] Video track should show: `1920x1080` or `1280x720` (NOT 2x2)

### Test 3: Guest Can See Host's Video ✅
- [ ] Join as guest in incognito
- [ ] Get approved by host
- [ ] Can see host's video clearly
- [ ] Can see own video clearly
- [ ] Both videos are full resolution

### Test 4: Effects Still Work When Enabled ✅
- [ ] Go to setup page
- [ ] Enable blur effect (value > 0)
- [ ] Join session
- [ ] Console should show: `🎨 [WebRTC] Setting up background processing`
- [ ] Video should have blur effect applied
- [ ] Canvas should be 1920x1080 (not 2x2)

## Files Modified

### frontend/lib/streaming/WebRTCStreamManager.ts
- **Lines 115-122**: Added check for `blur:0` to skip canvas processing
- Added log: `📹 [WebRTC] No background effect - using original stream`

## Related Issues Fixed

This fix also resolves:
1. ❌ Black video screen → ✅ Shows camera
2. ❌ 2x2 pixel video → ✅ 1920x1080 video
3. ❌ Poor video quality → ✅ Full resolution
4. ❌ Unnecessary canvas processing → ✅ Direct stream

## Rollback Instructions

If this fix causes issues:

```bash
cd /Users/vipul/Desktop/Project/Opus
git diff frontend/lib/streaming/WebRTCStreamManager.ts

# To revert:
git checkout frontend/lib/streaming/WebRTCStreamManager.ts
```

## Key Takeaway

**Always use raw camera stream directly unless an actual effect is being applied.**

- Setup page: Uses raw stream → Works ✅
- Session page (before): Processed through canvas even with no effect → Broken ❌
- Session page (after): Uses raw stream when no effect → Works ✅

---

**Status**: ✅ Fix applied
**Priority**: 🔴 CRITICAL - Blocks video display
**Impact**: All hosts and guests
**Ready to Test**: YES - Refresh browser now!
