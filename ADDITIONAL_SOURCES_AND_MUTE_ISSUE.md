# Additional Audio Sources and Mute Issue - EXPLAINED

## 🐛 Problem Report

**User Issue**: "Arya Singh's audio is muted but still hearing her audio" + WebRTC connection failures

### Screenshot Analysis:
- Arya Singh's **main microphone** is muted (red icon with slash) ✅
- But there's an **additional audio source** called "**Arya Audio**" still playing ❌
- Console shows WebRTC connection timeout errors

---

## 🔍 Root Cause Analysis

### Issue 1: Additional Sources Are Independent from Main Mic

**Problem**: Muting the main mic does NOT affect additional sources.

**Why**:
- Main mic = part of "camera stream" (video + mic audio)
- Additional sources = completely separate WebRTC streams
- Each has its own mute control in the expandable participant card

### Issue 2: Additional Sources Persist in Database

**Problem**: "Arya Audio" was added at some point and **never removed from the database**.

**Data Flow**:
```typescript
// When user adds a source (frontend)
socket.emit('additional-source-added', {
  sessionId,
  sourceId,
  sourceName: "Arya Audio",
  sourceType: "audio"
});

// Backend stores it in database (backend/src/socket/studioSignaling.ts:913)
participant.additionalSources.push({ sourceId, sourceName, sourceType });
await participant.save(); // ← Persists to MongoDB

// On rejoin/reload (backend/src/socket/studioSignaling.ts:487)
socket.emit('existing-participants', [{
  ...participantData,
  additionalSources: p.additionalSources || [], // ← Loaded from database
}]);

// Frontend receives and creates WHEP player (frontend/contexts/ResilientStudioContext.tsx:988-1017)
// Creates player for each additional source
// Audio plays independently
```

**Database Persistence Location**:
- **Model**: `backend/src/models/Participant.ts` (lines 28-32)
- **Field**: `additionalSources: Array<{ sourceId, sourceName, sourceType }>`
- **Storage**: MongoDB, persists across sessions
- **Cleanup**: ❌ NOT cleared when user leaves (bug!)

---

## 🔧 Current Solutions

### Solution 1: Manual Removal (Immediate)

**Steps**:
1. Open People sidebar (right side)
2. Click on Arya Singh's participant card
3. Click expand button (▼)
4. Find "Arya Audio" in the list
5. Click the **X** button to remove

**Location in Code**: `frontend/components/studio/ExpandableParticipantCard.tsx`

### Solution 2: Mute Additional Source (Temporary)

**Steps**:
1. Expand Arya Singh's participant card
2. Find "Arya Audio"
3. Click the **mute button** (VolumeX icon)
4. Audio will stop but source remains

**Code Location**: `frontend/components/studio/ExpandableParticipantCard.tsx:531-544`

```typescript
// Mute button implementation
<button
  onClick={() => onToggleMute?.(source.id)}
  className={cn(
    "p-2 rounded-md transition-colors",
    isMuted
      ? "bg-red-500/10 text-red-400"
      : "hover:bg-white/5"
  )}
>
  {isMuted ? (
    <VolumeX className="w-4 h-4" />
  ) : (
    <Volume2 className="w-4 h-4" />
  )}
</button>
```

---

## ✅ Permanent Fix Needed (Backend)

### Fix 1: Clear Additional Sources on Explicit Leave

**File**: `backend/src/socket/studioSignaling.ts`
**Function**: `handleLeaveStudio` (line 1365)

**Current Code** (lines 1380-1386):
```typescript
if (isPermanent) {
  // User explicitly left - mark as 'left' (cannot rejoin without approval)
  await SessionStateService.updateParticipantStatus((participant._id as any).toString(), 'left');
} else {
  // Disconnect - mark as 'disconnected' (can rejoin automatically)
  await SessionStateService.updateParticipantStatus((participant._id as any).toString(), 'disconnected');
}
```

**Needed Addition**:
```typescript
if (isPermanent) {
  // User explicitly left - mark as 'left' (cannot rejoin without approval)
  await SessionStateService.updateParticipantStatus((participant._id as any).toString(), 'left');

  // ✅ NEW: Clear additional sources on explicit leave
  if (participant.additionalSources && participant.additionalSources.length > 0) {
    console.log(`🧹 [Studio] Clearing ${participant.additionalSources.length} additional sources for ${participant.name}`);
    participant.additionalSources = [];
    await participant.save();
  }
} else {
  // Disconnect - mark as 'disconnected' (can rejoin automatically)
  // DON'T clear sources here - user may rejoin and want them back
  await SessionStateService.updateParticipantStatus((participant._id as any).toString(), 'disconnected');
}
```

### Fix 2: Optional Cleanup on Timeout

**File**: `backend/src/socket/studioSignaling.ts`
**Location**: Disconnect timeout handler (around line 665)

**Option**: Clear additional sources after 20-second timeout expires:

```typescript
// After timeout expires and user is removed
if (participant.additionalSources && participant.additionalSources.length > 0) {
  console.log(`🧹 [Studio] Clearing additional sources after timeout for ${participant.name}`);
  participant.additionalSources = [];
  await participant.save();
}
```

---

## 🎯 Issue 3: WebRTC Connection Timeout Errors

### Problem: Race Condition During ICE Gathering

**Errors Seen**:
```
❌ [WebRTC] Connection timeout (state: new)
❌ PeerConnection or localDescription is null after ICE gathering
```

**Root Cause**:
1. ICE gathering starts (5-second async operation)
2. Component unmounts OR reconnection triggers cleanup
3. `stopPublishing()` or `stopPlaying()` called → sets `peerConnection = null`
4. ICE gathering promise resolves
5. Code tries to access `this.peerConnection` → **null reference error**

### Solution: Abort Flag ✅ FIXED

**File**: `frontend/lib/streaming/WebRTCStreamManager.ts`

**Changes Made**:

1. **Added abort flag** (line 60):
```typescript
private isAborting = false; // Flag to track if we're aborting the connection
```

2. **Reset flag on start** (lines 73 & 844):
```typescript
async startPublishing(config: StreamConfig): Promise<void> {
  // ...
  this.isAborting = false; // Reset abort flag
  // ...
}

async startPlaying(): Promise<void> {
  // ...
  this.isAborting = false; // Reset abort flag
  // ...
}
```

3. **Set flag on stop** (lines 693 & 1058):
```typescript
stopPublishing(stopTracks: boolean = false): void {
  // Set abort flag to signal any ongoing connection attempts to stop
  this.isAborting = true;
  // ...
}

stopPlaying(): void {
  // Set abort flag to signal any ongoing connection attempts to stop
  this.isAborting = true;
  // ...
}
```

4. **Check flag after ICE gathering** (lines 520-523 & 905-908):
```typescript
await this.waitForICEGathering();

// Check if we were aborted during ICE gathering (cleanup was called)
if (this.isAborting) {
  console.log('⚠️ [WebRTC] Connection aborted during ICE gathering - stopping');
  throw new Error('Connection aborted');
}
```

**Result**: Prevents null reference errors when cleanup happens during connection establishment.

---

## 📊 Complete Behavior Matrix

| Scenario | Main Mic | Additional Sources | Expected Behavior |
|----------|----------|-------------------|-------------------|
| **Mute main mic** | ❌ Muted | ✅ Still playing | Correct - sources are independent |
| **Mute additional source** | ✅ Playing | ❌ Muted | Correct - each has own control |
| **Leave session (explicit)** | Stopped | ❌ Persists in DB | Bug - should clear |
| **Disconnect (timeout)** | Stopped | ✅ Persists in DB | OK - allows rejoin |
| **Reload page** | Restarts | ✅ Loads from DB | OK - seamless rejoin |
| **ICE gathering + cleanup** | ✅ Aborts cleanly | ✅ Aborts cleanly | Fixed! |

---

## 🧪 Testing Instructions

### Test 1: Verify Independent Mute Controls

1. User A: Add additional audio source
2. User B: Join session, expand User A's card
3. User A: Mute main mic
4. **Expected**: Additional source still plays
5. User B: Mute the additional source
6. **Expected**: Additional source stops

### Test 2: Verify Database Persistence

1. User A: Add "Test Audio" additional source
2. User A: Reload page (F5)
3. **Expected**: "Test Audio" still shows (loaded from DB)
4. User A: Click "Leave" button
5. User A: Rejoin session
6. **Expected** (After Fix): "Test Audio" should be gone
7. **Current** (Before Fix): "Test Audio" still shows (bug)

### Test 3: Verify WebRTC Abort Handling

1. User A: Join session
2. User A: Rapidly toggle camera ON/OFF multiple times
3. **Expected** (After Fix): No console errors, smooth toggling
4. **Before Fix**: "PeerConnection or localDescription is null" errors

### Test 4: Verify Cleanup on Leave

1. User A: Add 2 additional sources
2. User A: Click "Leave" button
3. Check MongoDB: `db.participants.findOne({ userId: "..." })`
4. **Expected** (After Fix): `additionalSources: []`
5. **Current** (Before Fix): `additionalSources: [{...}, {...}]`

---

## 🎬 User Action Items

### Immediate Actions:

1. **Remove "Arya Audio"**:
   - Open People sidebar
   - Expand Arya Singh's card
   - Click X on "Arya Audio"

2. **Test WebRTC Fix**:
   - Try toggling camera/mic rapidly
   - Check console for errors (should be clean now)

### Backend Fix Needed:

- Apply the `handleLeaveStudio` fix to clear `additionalSources` on explicit leave
- Deploy to backend
- Test with MongoDB to verify cleanup

---

## 📝 Related Files

### Frontend:
- `frontend/lib/streaming/WebRTCStreamManager.ts` - WebRTC connection logic ✅ FIXED
- `frontend/contexts/ResilientStudioContext.tsx` - Additional source management
- `frontend/components/studio/ExpandableParticipantCard.tsx` - Mute controls UI

### Backend:
- `backend/src/socket/studioSignaling.ts` - Socket event handlers
- `backend/src/models/Participant.ts` - Database model
- `backend/src/services/SessionStateService.ts` - Participant status management

---

## ✅ Fixes Applied

- [x] WebRTC abort flag (prevents null reference errors)
- [x] Abort check after ICE gathering (publisher & player)
- [x] Documentation of additional source persistence issue
- [ ] Backend cleanup on explicit leave (pending)
- [ ] Optional: Cleanup on timeout (pending decision)

---

Generated: $(date)
Status: ✅ **WebRTC FIXED** | ⚠️ **Backend cleanup pending**
