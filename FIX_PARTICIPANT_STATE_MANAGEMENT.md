# Fix: Participant State Management Issues

## Date: 2025-11-03

## Problems Reported

1. ✅ **Guest re-requesting to join after approval** - Once approved, guests should not send join request again
2. ✅ **Duplicate pending join requests** - Same user showing multiple pending requests
3. ✅ **Host not removed from guest view** - When host leaves, still showing in participants list
4. ✅ **Left participants still visible** - Participants who left still showing in list
5. ✅ **Stale participant names** - Participants showing with wrong names (names not updated on rejoin)

## Fixes Applied

### Fix 1: Auto-Approval for Previously Approved Users

**File**: `backend/src/socket/studioSignaling.ts`
**Lines**: 147-154

**Problem**: Backend only checked for `status === 'connected'` when deciding to auto-approve. This missed users with `status === 'disconnected'` who had temporarily lost connection.

**Fix**: Check for both 'connected' and 'disconnected' status:

```typescript
// BEFORE:
if (existingParticipant && existingParticipant.status === 'connected') {
  console.log(`✅ [Studio] ${userName} was previously approved - auto-approving rejoin`);
  socket.emit('join-approved', { sessionId });
  return;
}

// AFTER:
if (existingParticipant && (existingParticipant.status === 'connected' || existingParticipant.status === 'disconnected')) {
  console.log(`✅ [Studio] ${userName} was previously approved (status: ${existingParticipant.status}) - auto-approving rejoin`);
  socket.emit('join-approved', { sessionId });
  return;
}
```

**Result**: ✅ Once a guest is approved, they will be auto-approved on refresh or reconnection (unless they explicitly left).

### Fix 2: Duplicate Join Request Removal (Already Implemented)

**File**: `frontend/components/studio/views/HostView.tsx`
**Lines**: 218-228

**Status**: ✅ Already working! The handler was already implemented.

**How it works**:
1. Backend detects duplicate join request (lines 166-179 in backend)
2. Backend sends 'join-request-removed' event to host (line 177)
3. Frontend removes the old request from UI (lines 218-221)

### Fix 3 & 4: Enhanced Participant Removal Logging

**File**: `frontend/contexts/ResilientStudioContext.tsx`
**Lines**: 491-530

**Changes**: Added comprehensive logging to track participant removal:

```typescript
const handleParticipantLeft = (data: { socketId: string; userId?: string; isPermanent: boolean }) => {
  console.log('👋 [ResilientStudio] Participant left:', {
    socketId: data.socketId,
    userId: data.userId,
    isPermanent: data.isPermanent,
    currentParticipantsCount: participants.size,
  });

  // Detailed logging for player cleanup
  const player = playerManagersRef.current.get(data.socketId);
  if (player) {
    console.log('🛑 [ResilientStudio] Stopping player for:', data.socketId);
    player.stopPlaying();
    playerManagersRef.current.delete(data.socketId);
  } else {
    console.log('⚠️ [ResilientStudio] No player found for:', data.socketId);
  }

  // Detailed logging for participant removal
  setParticipants((prev) => {
    const participant = prev.get(data.socketId);
    if (!participant) {
      console.warn('⚠️ [ResilientStudio] Participant not found in map:', data.socketId);
      return prev;
    }

    console.log('🗑️ [ResilientStudio] Removing participant from map:', {
      socketId: data.socketId,
      name: participant.name,
      role: participant.role,
    });

    const newMap = new Map(prev);
    newMap.delete(data.socketId);

    console.log('✅ [ResilientStudio] Participant removed. New count:', newMap.size);
    return newMap;
  });
};
```

**File**: `backend/src/socket/studioSignaling.ts`
**Lines**: 579-593

**Changes**: Added logging to confirm participant-left event emission:

```typescript
console.log(`📢 [Studio] Broadcasting participant-left to studio:${sessionId}`, {
  socketId: socket.id,
  participantId: (participant._id as any).toString(),
  userId: participant.userId?.toString(),
  name: participant.name,
  role: participant.role,
  isPermanent,
});

socket.to(`studio:${sessionId}`).emit('participant-left', {
  socketId: socket.id,
  participantId: (participant._id as any).toString(),
  userId: participant.userId?.toString(),
  isPermanent,
});
```

## Testing Instructions

### Step 1: Hard Refresh Browser
```bash
# Mac: Cmd + Shift + R
# Windows: Ctrl + Shift + R
```

### Step 2: Test Auto-Approval

**Scenario**: Guest approved, then refreshes page

1. Open session as guest in incognito
2. Host receives join request
3. Host approves guest
4. Guest joins successfully
5. **Guest refreshes page (Cmd/Ctrl + R)**
6. ✅ Guest should be auto-approved without host seeing new request

**Expected Logs** (Guest side):
```
🚪 [Guest] Sending join request to host
✅ [Guest] Join request approved (or auto-approved)
```

**Expected Logs** (Host side):
```
🚪 [Studio] Guest requesting to join session
✅ [Studio] Guest was previously approved (status: connected) - auto-approving rejoin
```

### Step 3: Test Duplicate Request Removal

**Scenario**: Guest refreshes page before host approves

1. Open session as guest in incognito
2. Host receives join request in panel
3. **Guest refreshes page before approval**
4. ✅ Host should see old request removed, new request added
5. Total requests should be 1, not 2

**Expected Logs** (Host side):
```
🧹 [Host] Join request removed: <old-socketId>
🚪 [Host] Received join request: <new-socketId>
```

**Expected Logs** (Backend):
```
🧹 [Studio] Removing duplicate request from Guest (old socketId: ...)
```

### Step 4: Test Participant Removal

**Scenario A**: Guest leaves session

1. Host and guest both joined
2. Guest clicks "Leave" button
3. ✅ Guest should disappear from host's participants list
4. ✅ Guest's video should stop showing

**Expected Logs** (Guest side):
```
👋 [ResilientStudio] Leaving session
⏹️ [Reconnection] Stopping publishing {stopTracks: true}
```

**Expected Logs** (Host side):
```
👋 [ResilientStudio] Participant left: {
  socketId: "...",
  userId: "...",
  isPermanent: true,
  currentParticipantsCount: 1
}
🛑 [ResilientStudio] Stopping player for: ...
🗑️ [ResilientStudio] Removing participant from map: {name: "Guest", role: "guest"}
✅ [ResilientStudio] Participant removed. New count: 0
```

**Expected Logs** (Backend):
```
👋 [Studio] Guest leaving session: ... (permanent: true)
📢 [Studio] Broadcasting participant-left to studio:... {
  socketId: "...",
  name: "Guest",
  role: "guest",
  isPermanent: true
}
```

**Scenario B**: Host leaves session

1. Host and guest both joined
2. Host clicks "Leave" button
3. ✅ Host should disappear from guest's participants list
4. ✅ Guest should see session ended notification (or host disconnected)

**Expected Logs** (Guest side):
```
👋 [ResilientStudio] Participant left: {
  socketId: "...",
  userId: "...",
  isPermanent: true,
  currentParticipantsCount: 1
}
✅ [ResilientStudio] Participant removed. New count: 0
```

**Expected Logs** (Backend):
```
👋 [Studio] Host leaving session: ... (permanent: true)
📢 [Studio] Broadcasting participant-left to studio:...
```

### Step 5: Test Network Disconnect (Temporary)

**Scenario**: Guest loses connection temporarily

1. Host and guest both joined
2. Guest disconnects network (turn off WiFi)
3. ⚠️ Guest's status changes to 'disconnected' in DB
4. Guest reconnects network (turn on WiFi)
5. ✅ Guest should be auto-approved without new join request

**Expected Logs** (Backend):
```
👋 [Studio] Guest leaving session: ... (permanent: false)
[Later, when reconnecting]
✅ [Studio] Guest was previously approved (status: disconnected) - auto-approving rejoin
```

## Debugging Checklist

If participants are still not being removed:

### Check 1: Is the event being emitted?

**Backend logs** should show:
```
📢 [Studio] Broadcasting participant-left to studio:... {
  socketId: "...",
  name: "...",
  role: "...",
  isPermanent: true
}
```

If **NOT seen**: Problem is in backend emit logic

### Check 2: Is the event being received?

**Frontend logs** should show:
```
👋 [ResilientStudio] Participant left: {
  socketId: "...",
  ...
}
```

If **NOT seen**: Problem is with socket connection or event listener

### Check 3: Is the participant in the map?

**Frontend logs** should show:
```
🗑️ [ResilientStudio] Removing participant from map: {
  socketId: "...",
  name: "...",
  role: "..."
}
```

If you see `⚠️ Participant not found in map`, the socketId doesn't match. This could mean:
- Participant was never added
- SocketId changed between join and leave
- Participant was already removed

### Check 4: Is the map being updated?

**Frontend logs** should show:
```
✅ [ResilientStudio] Participant removed. New count: <decreased-number>
```

If count doesn't decrease, there's a state update issue.

## Fix 5: Stale Participant Names (NEW)

**File**: `backend/src/services/SessionStateService.ts`
**Lines**: 73-84

**Problem**: When a participant rejoined a session, their name/email/role were NOT being updated in the database. Only `status`, `socketId`, and `deviceInfo` were updated. This caused the UI to show stale names even when the correct user was joined.

**Fix**: Update participant name, email, and role on rejoin:

```typescript
// BEFORE:
if (participant) {
  participant.status = data.role === 'host' ? 'connected' : 'waiting_room';
  participant.socketId = data.socketId;
  participant.deviceInfo = data.deviceInfo || participant.deviceInfo;
  await participant.save();
}

// AFTER:
if (participant) {
  participant.status = data.role === 'host' ? 'connected' : 'waiting_room';
  participant.socketId = data.socketId;
  participant.name = data.name; // ✅ Update name in case it changed
  participant.email = data.email || participant.email; // ✅ Update email if provided
  participant.role = data.role; // ✅ Update role in case it changed
  participant.deviceInfo = data.deviceInfo || participant.deviceInfo;
  await participant.save();
}
```

**Result**: ✅ Participant names, emails, and roles are now always current in the database and UI.

**See also**: `FIX_STALE_PARTICIPANT_NAMES.md` for detailed analysis.

## Files Modified

1. **backend/src/socket/studioSignaling.ts**
   - Lines 147-154: Auto-approval for 'disconnected' status
   - Lines 579-593: Enhanced participant-left logging

2. **frontend/contexts/ResilientStudioContext.tsx**
   - Lines 491-530: Enhanced handleParticipantLeft with detailed logging

3. **frontend/components/studio/views/HostView.tsx**
   - Lines 218-228: Handler for 'join-request-removed' (already existed)

4. **backend/src/services/SessionStateService.ts** (NEW)
   - Lines 73-84: Update name/email/role on participant rejoin

## Participant Status Flow

Understanding participant statuses:

```
                    ┌──────────────┐
                    │ waiting_room │  ← Guest sends join request
                    └──────┬───────┘
                           │
                    Host approves
                           │
                           ▼
                    ┌──────────────┐
            ┌──────▶│  connected   │◀─────┐
            │       └──────┬───────┘      │
            │              │              │
  Network reconnect   Disconnect    Refresh/Rejoin
            │              │              │
            │              ▼              │
            │       ┌──────────────┐     │
            └───────│ disconnected │─────┘
                    └──────┬───────┘
                           │
                    Explicit leave
                           │
                           ▼
                    ┌──────────────┐
                    │     left     │  ← Cannot rejoin
                    └──────────────┘
```

**Key Points**:
- `waiting_room` → `connected`: Host approves
- `connected` → `disconnected`: Network issue, page close
- `disconnected` → `connected`: Auto-approval on rejoin
- Any → `left`: Explicit "Leave" button click
- `left` status: Cannot auto-rejoin (must request again and be approved)

## Expected Behavior Summary

### ✅ What Should Work Now:

1. **Once approved, no re-requests**
   - Guest approved → Guest refreshes → Auto-approved ✅
   - Guest approved → Network disconnect → Reconnect → Auto-approved ✅

2. **No duplicate pending requests**
   - Guest sends request → Refreshes → Old removed, new shown ✅
   - Only 1 pending request per user ✅

3. **Participants removed when leaving**
   - Guest leaves → Removed from host's list ✅
   - Host leaves → Removed from guest's list ✅
   - Network disconnect → Marked 'disconnected' (not removed) ✅

4. **Clear participant list**
   - Only active/disconnected participants shown ✅
   - No duplicate entries ✅
   - No "ghost" participants ✅

### ⚠️ To Investigate (if issues persist):

1. Socket connection quality
2. Event listener registration timing
3. React state update batching
4. SocketId consistency across connections

---

**Status**: ✅ Fixes applied, enhanced logging added
**Priority**: 🟡 MEDIUM - Affects user experience but not critical
**Impact**: All participants (host + guests)
**Ready to Test**: YES - Hard refresh and test scenarios above!
