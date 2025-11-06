# Fixes Applied - 2025-11-03

## Summary

Fixed two critical issues that were preventing proper session functionality:

1. **Duplicate join requests** - Guests were sending multiple join requests
2. **Host self-tracking** - Host was appearing in their own participants list

## Issue 1: Duplicate Join Requests ✅

### Problem
- Guests were sending multiple `request-join-studio` events
- Same user appeared multiple times in the host's join requests panel
- User complaint: "Once the request was approved should not request again for the join session by guest...."

### Root Cause
The `useEffect` that sends join requests had two issues:
1. **`router` in dependencies** - Next.js router can trigger re-renders, causing the effect to re-run
2. **No request tracking** - No flag to prevent duplicate requests in the same session

### Fix Applied

**File**: `frontend/components/studio/views/GuestView.tsx`

1. Added state to track if request was sent:
```typescript
const [hasRequestedJoin, setHasRequestedJoin] = useState(false);
```

2. Updated request effect to check this flag:
```typescript
useEffect(() => {
  if (!socket || !user || isApproved || isJoined || hasRequestedJoin) {
    if (hasRequestedJoin) {
      console.log('⏸️ [Guest] Skipping join request - already requested');
    }
    return;
  }

  // ... send request ...

  // Mark that we've sent the request
  setHasRequestedJoin(true);
}, [socket, user, sessionId, isApproved, isJoined, hasRequestedJoin]); // Removed 'router'
```

### Changes
- Line 44: Added `hasRequestedJoin` state
- Lines 93-119: Updated request effect with flag check and removed `router` dependency

### Benefits
- ✅ Guest only sends ONE join request per session
- ✅ No duplicate requests even if component re-renders
- ✅ Cleaner host UI (no duplicate join request cards)
- ✅ Better user experience

## Issue 2: Host Self-Tracking ✅

### Problem
- Host was appearing in their own participants list
- Screenshots showed "2 hosts" in the participants panel
- User complaint: "duplicate host still coming"

### Root Cause
While the backend correctly filtered by `socketId`, if a participant's `socketId` changed (reconnection), the userId check was missing. The frontend only checked `socketId === socket.id`, which could fail if:
- Socket reconnects with new ID
- Backend sends stale data
- Timing issues during connection

### Fix Applied

**File**: `frontend/contexts/ResilientStudioContext.tsx`

1. Added state to store current user's ID:
```typescript
const [currentUserId, setCurrentUserId] = useState<string | null>(null);
```

2. Set userId when joining:
```typescript
const joinSession = useCallback(
  async (sessionId: string, userId: string, userName: string, role: StudioRole) => {
    // ...
    setSessionId(sessionId);
    setCurrentUserId(userId); // Store current user's ID to prevent self-tracking
    // ...
  }
);
```

3. Updated participant filtering to check BOTH socketId AND userId:

**In `handleExistingParticipants`:**
```typescript
existingParticipants.forEach((p) => {
  // Skip if this is ourselves - check both socketId AND userId for extra safety
  if (p.socketId === socket.id || p.userId === currentUserId) {
    console.log('⚠️ [ResilientStudio] Ignoring self in existing-participants:', {
      matchedSocketId: p.socketId === socket.id,
      matchedUserId: p.userId === currentUserId,
      theirSocketId: p.socketId,
      ourSocketId: socket.id,
      theirUserId: p.userId,
      ourUserId: currentUserId,
    });
    return;
  }
  // ... add participant ...
});
```

**In `handleParticipantJoined`:**
```typescript
const handleParticipantJoined = (p: any) => {
  console.log('👋 [ResilientStudio] Participant joined:', p);

  // Skip if this is ourselves - check both socketId AND userId for extra safety
  if (p.socketId === socket.id || p.userId === currentUserId) {
    console.log('⚠️ [ResilientStudio] Ignoring self in participant-joined event:', {
      matchedSocketId: p.socketId === socket.id,
      matchedUserId: p.userId === currentUserId,
      theirSocketId: p.socketId,
      ourSocketId: socket.id,
      theirUserId: p.userId,
      ourUserId: currentUserId,
    });
    return;
  }
  // ... add participant ...
};
```

4. Added `currentUserId` to useEffect dependencies:
```typescript
}, [socket, sessionId, currentUserId]);
```

### Changes
- Line 94: Added `currentUserId` state
- Line 125: Set `currentUserId` in `joinSession`
- Lines 342-352: Enhanced self-check in `handleExistingParticipants` with userId
- Lines 401-411: Enhanced self-check in `handleParticipantJoined` with userId
- Line 524: Added `currentUserId` to dependencies

### Benefits
- ✅ Host NEVER appears in their own participants list
- ✅ Works even if socketId changes during reconnection
- ✅ Detailed logging to debug any edge cases
- ✅ Defense-in-depth: checks BOTH socketId and userId

## Why These Fixes Work

### Layered Defense
Both fixes use a **defense-in-depth** approach:

1. **Backend filtering** (already in place) - Primary defense
2. **Frontend socketId check** (already in place) - Secondary defense
3. **Frontend userId check** (NEW) - Tertiary defense
4. **Request tracking flag** (NEW) - Prevents re-runs

### Reliability
- Even if backend sends incorrect data, frontend filters it
- Even if socketId changes, userId remains stable
- Even if component re-renders, request flag prevents duplicates

## Testing Checklist

### Before Testing
1. Clean MongoDB participants:
   ```bash
   mongosh opus-dev --eval "db.participants.deleteMany({})"
   ```

2. Restart services:
   ```bash
   pkill -9 mediamtx node
   npm run dev
   ```

### Test Case 1: Host Joins
- [ ] Host opens session
- [ ] Check: Host sees own camera locally
- [ ] Check: Participants sidebar shows "0 participants" (excluding self)
- [ ] Check: Video grid shows only host's local camera

### Test Case 2: Guest Requests to Join
- [ ] Guest opens session in incognito
- [ ] Check: Guest sees waiting room
- [ ] Check: Host receives ONE join request
- [ ] Check: No duplicate requests appear

### Test Case 3: Guest Refresh Before Approval
- [ ] Guest sends join request
- [ ] Guest refreshes page (before host approves)
- [ ] Check: Host still sees only ONE join request
- [ ] Check: Old request is replaced, not duplicated

### Test Case 4: Guest Joins After Approval
- [ ] Host approves guest
- [ ] Guest auto-joins session
- [ ] Check: Host sees guest in participants (total: 1)
- [ ] Check: Guest sees host in participants (total: 1)
- [ ] Check: Neither sees themselves in participants list

### Test Case 5: Both See Each Other's Streams
- [ ] Host and guest both joined
- [ ] Check: Host sees guest's camera/video
- [ ] Check: Guest sees host's camera/video
- [ ] Check: MediaMTX shows 2 publishing streams
- [ ] Check: Both can toggle camera/mic

### Test Case 6: Multiple Guests
- [ ] Add 2nd guest in new incognito window
- [ ] Check: Host sees 2 join requests (or 1 if first approved)
- [ ] Host approves 2nd guest
- [ ] Check: Host sees 2 participants
- [ ] Check: Each guest sees host + other guest (2 participants each)
- [ ] Check: No one sees themselves

## Expected Console Logs

### When Self-Exclusion Works
```
⚠️ [ResilientStudio] Ignoring self in existing-participants: {
  matchedSocketId: true,
  matchedUserId: true,
  theirSocketId: "abc123",
  ourSocketId: "abc123",
  theirUserId: "68f3d45dab478f5aeae8e2c6",
  ourUserId: "68f3d45dab478f5aeae8e2c6"
}
```

### When Request is Skipped
```
⏸️ [Guest] Skipping join request - already requested
```

## Files Modified

1. **frontend/components/studio/views/GuestView.tsx**
   - Added `hasRequestedJoin` state tracking
   - Updated request effect to prevent duplicates
   - Removed `router` from dependencies

2. **frontend/contexts/ResilientStudioContext.tsx**
   - Added `currentUserId` state
   - Set `currentUserId` in `joinSession`
   - Enhanced self-checks with userId in participant handlers
   - Added detailed logging for debugging

## Rollback Instructions

If these fixes cause issues, revert with:

```bash
cd /Users/vipul/Desktop/Project/Opus
git diff frontend/components/studio/views/GuestView.tsx
git diff frontend/contexts/ResilientStudioContext.tsx

# If needed:
git checkout frontend/components/studio/views/GuestView.tsx
git checkout frontend/contexts/ResilientStudioContext.tsx
```

## Next Steps

After verifying these fixes work:

1. **Test end-to-end flow** with host + multiple guests
2. **Check MediaMTX logs** to ensure streams are publishing correctly
3. **Verify audio/video** works in both directions
4. **Test reconnection** - disconnect and reconnect to ensure no duplicates

---

**Status**: ✅ All fixes applied and ready for testing
**Date**: 2025-11-03
**Issues Fixed**: Duplicate join requests, Host self-tracking
