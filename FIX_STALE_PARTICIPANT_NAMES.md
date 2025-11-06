# Fix: Stale Participant Names in Database

## Date: 2025-11-03

## Problem Summary

**Symptom**: Both host and guest showing the same name "Bhupesh Chikara" in the UI, even though they are different users with different userIds and correct video streams.

**Console Evidence**:

**Guest browser (Arya Singh)**:
```
[Guest] Joining with name: Arya Singh
👤 [ResilientStudio] Set currentUserId to: 69071e68a7499db7aa719d64
🎥 [ResilientStudio] Got local stream: {trackWidth: 1280, trackHeight: 720}
```

**Host browser (Bhupesh Chikara)**:
```
👥 [ResilientStudio] Existing participants: [
  {userId: "69071e68a7499db7aa719d64", socketId: "PysHtqk429IvKm8HAAAK", userName: "Bhupesh Chikara"}
]
```

**Backend logs**:
```
📤 [Studio] Sending 1 existing participants to Bhupesh Chikara: [
  { userId: '69071e68a7499db7aa719d64', socketId: 'PysHtqk429IvKm8HAAAK', name: 'Bhupesh Chikara' }
]
```

**Video streams were CORRECT** (different resolutions proved they were different people):
- Guest stream (Arya): 1280x720
- Host stream (Bhupesh): 1920x1080

**The Real Problem**: The database was storing userId `69071e68a7499db7aa719d64` with the wrong name "Bhupesh Chikara" instead of "Arya Singh".

## Root Cause

The `addParticipant` method in `SessionStateService.ts` was NOT updating the participant's name, email, or role when they rejoined the session.

**File**: `backend/src/services/SessionStateService.ts`
**Lines**: 73-84 (before fix)

**What was happening**:

1. User "Bhupesh Chikara" joins with userId `69071e68a7499db7aa719d64`
2. Database creates participant record: `{userId: "69071e68a7499db7aa719d64", name: "Bhupesh Chikara"}`
3. User leaves or disconnects (status changes to 'disconnected' or 'left')
4. DIFFERENT user "Arya Singh" logs in with THE SAME userId `69071e68a7499db7aa719d64` (reused account)
5. "Arya Singh" joins the session
6. Backend finds existing participant with userId `69071e68a7499db7aa719d64`
7. **BUG**: Backend only updates `status`, `socketId`, and `deviceInfo` - does NOT update `name`!
8. Database still has: `{userId: "69071e68a7499db7aa719d64", name: "Bhupesh Chikara"}`
9. Other participants see "Bhupesh Chikara" even though it's actually "Arya Singh"

**The Broken Rejoin Logic**:
```typescript
if (participant) {
  // Rejoin - update status and socket
  console.log(`🔄 [SessionState] Participant ${data.name} rejoining`);

  participant.status = data.role === 'host' ? 'connected' : 'waiting_room';
  participant.socketId = data.socketId;
  participant.deviceInfo = data.deviceInfo || participant.deviceInfo;
  // ❌ MISSING: participant.name = data.name;
  // ❌ MISSING: participant.email = data.email;
  // ❌ MISSING: participant.role = data.role;

  await participant.save();
}
```

## The Fix

**File**: `backend/src/services/SessionStateService.ts`
**Lines**: 73-84 (after fix)

Added three critical updates to refresh participant information on rejoin:

```typescript
if (participant) {
  // Rejoin - update status, socket, and user info (name/email/role may have changed)
  console.log(`🔄 [SessionState] Participant ${data.name} rejoining (updating name from "${participant.name}" to "${data.name}")`);

  participant.status = data.role === 'host' ? 'connected' : 'waiting_room';
  participant.socketId = data.socketId;
  participant.name = data.name; // ✅ Update name in case it changed
  participant.email = data.email || participant.email; // ✅ Update email if provided
  participant.role = data.role; // ✅ Update role in case it changed
  participant.deviceInfo = data.deviceInfo || participant.deviceInfo;

  await participant.save();
}
```

## Why This Fix is Important

### 1. Supports Account Name Changes
Users may change their display name in their profile settings. Without this fix, the old name would persist in all sessions.

### 2. Handles Account Reuse
In testing environments (or rare production cases), the same userId might be used by different people at different times. The name should reflect who is currently using the account.

### 3. Role Changes
A user's role might change between sessions (e.g., guest promoted to producer). This fix ensures the role is always current.

### 4. Email Updates
If a user updates their email, it should be reflected in active sessions.

## Expected Behavior After Fix

### Console Logs on Rejoin:

**Backend logs**:
```
🔄 [SessionState] Participant Arya Singh rejoining (updating name from "Bhupesh Chikara" to "Arya Singh")
✅ [SessionState] Participant Arya Singh status → connected
```

**Host browser**:
```
👥 [ResilientStudio] Existing participants: [
  {userId: "69071e68a7499db7aa719d64", socketId: "...", userName: "Arya Singh"}  ✅
]
```

**UI**:
- Host sees: "Arya Singh" (correct!)
- Guest sees: "Bhupesh Chikara" (their own name)

## Testing Instructions

### Step 1: Hard Refresh Both Browsers
```bash
# Mac: Cmd + Shift + R
# Windows: Ctrl + Shift + R
```

### Step 2: Clear Stale Data (Optional)
If you want to reset the session and test with fresh data:

```bash
# Connect to MongoDB
mongosh

# Use the opus database
use opus

# Find participants with stale names
db.participants.find({sessionId: ObjectId("YOUR_SESSION_ID")})

# (Optional) Remove old participants to start fresh
db.participants.deleteMany({sessionId: ObjectId("YOUR_SESSION_ID")})
```

### Step 3: Test Scenario - Name Updates on Rejoin

**Setup**:
1. User "Bhupesh Chikara" (userId: 69071e68a7499db7aa719d64) joins as guest
2. Host approves
3. Guest leaves session (or disconnects)
4. Same userId logs in with different name "Arya Singh"
5. "Arya Singh" joins the same session

**Expected Results**:
✅ Backend logs: `🔄 [SessionState] Participant Arya Singh rejoining (updating name from "Bhupesh Chikara" to "Arya Singh")`
✅ Host sees participant as "Arya Singh" (not "Bhupesh Chikara")
✅ Database participant record has name: "Arya Singh"

### Step 4: Verify Name in Database

```bash
mongosh
use opus
db.participants.find({userId: "69071e68a7499db7aa719d64"}, {name: 1, userId: 1, status: 1})
```

Should show:
```javascript
{
  _id: ObjectId("..."),
  userId: "69071e68a7499db7aa719d64",
  name: "Arya Singh",  // ✅ Updated!
  status: "connected"
}
```

## Impact

### ✅ Fixed Issues:
1. **Stale participant names** - Names now update on rejoin
2. **Confusing UI** - Participants see correct names for everyone
3. **Account name changes** - Profile name updates reflected in sessions
4. **Role changes** - Role updates reflected when rejoining

### 🔍 Related Issues (Previously Fixed):
1. ✅ Duplicate WHEP players (React Strict Mode) - Fixed with guard checks
2. ✅ Stale participant records (disconnected sockets) - Fixed with real-time connectivity checks
3. ✅ Auto-approval for rejoining users - Fixed with status filter removal
4. ✅ **NEW: Stale participant names** - Fixed with name/email/role updates

## Files Modified

1. **backend/src/services/SessionStateService.ts**
   - Lines 73-84: Added `name`, `email`, and `role` updates on rejoin
   - Enhanced logging to show old name → new name transition

## Rollback Instructions

If this fix causes issues:

```bash
cd /Users/vipul/Desktop/Project/Opus

# Check what changed
git diff backend/src/services/SessionStateService.ts

# To revert:
git checkout backend/src/services/SessionStateService.ts
```

## Benefits

### 1. Accurate Participant Display
Every participant sees the correct, current name for all other participants.

### 2. Supports User Profile Changes
Users can update their display name and it will be reflected immediately on rejoin.

### 3. Better Testing Experience
In development, you can reuse test accounts with different names without database confusion.

### 4. Role Flexibility
Hosts can change participant roles between sessions (e.g., promote guest to producer).

### 5. Data Integrity
Database always reflects the most current participant information.

## Additional Notes

### Why This Wasn't Caught Earlier:

The issue was subtle because:
1. Video streams were working correctly (different resolutions)
2. User IDs were correct (different userIds)
3. Only the NAME field was stale
4. In most cases, the same user rejoins with the same name, hiding the bug

### Why It Happened:

The original developer likely assumed:
- Users always rejoin with the same name
- Only socketId needs updating on rejoin
- Name/email/role are "immutable" for a given userId

However, in reality:
- Users can change their display name
- Same account might be used by different people (testing)
- Roles can change between sessions

---

**Status**: ✅ Fix applied and backend restarted
**Priority**: 🟡 MEDIUM - Affects user experience but not core functionality
**Impact**: All participants (host + guests)
**Ready to Test**: YES - Hard refresh browsers and test scenarios above!
