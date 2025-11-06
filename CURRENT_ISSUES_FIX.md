# Current Issues & Fixes

## Issue 1: Guest Stuck on "Joining studio..."

### Problem
Guest gets approved by host but stays on loading screen showing "Joining studio..." indefinitely.

### Root Cause
The `joinSession()` call in GuestView is likely:
1. Throwing an error silently
2. Taking too long / hanging
3. MediaMTX connection failing

### Debug Steps

**Open Browser Console (F12) on the guest's browser:**

Look for these logs:
```javascript
[Guest] Starting auto-join after approval...
[Guest] Joining with name: Bhupesh Chikara
[Guest] Calling joinSession with userId: 673c...
// Should see:
✅ [Guest] joinSession completed successfully!

// Or error:
❌ [Guest] Failed to join studio: Error message here
```

**If you see MediaMTX/WebRTC errors:**
```
❌ [WebRTC] Failed to start publishing
❌ WHIP request failed: 404
❌ Failed to fetch
```

**Solution:**
1. Check MediaMTX is running: `curl http://localhost:8889`
2. Check browser permissions: Allow camera/mic
3. Check console for specific error

### Fix Applied
Added debug logging and error display in GuestView.tsx:
- Lines 115-155: Enhanced logging in auto-join effect
- Lines 195-205: Show error message on loading screen if join fails

**After this change, you'll see the actual error message on screen**

## Issue 2: Duplicate Host Participants

### Problem
Participants sidebar shows 2 hosts + 1 guest (3 total) when should only show 1 host + 1 guest (2 total).

### Root Cause
Likely causes:
1. **Host joining twice** - `joinSession()` called multiple times
2. **Old participants not cleaned up** - Previous session data still in MongoDB
3. **Socket reconnection creating duplicate** - Same user with different socketId

### Debug Steps

**Check MongoDB:**
```bash
mongosh opus-dev

// Find duplicate participants
db.participants.find({
  sessionId: ObjectId("YOUR_SESSION_ID")
}).pretty()

// Should show:
// - Only 2 participants for 2 people
// - Each userId should appear only once
// - Check socketId - duplicates will have different socketIds
```

**Expected output for 2 people:**
```javascript
[
  {
    _id: ObjectId("..."),
    userId: ObjectId("673c..."),  // Host
    name: "Bhupesh Chikara",
    role: "host",
    status: "connected",
    socketId: "xyz123"
  },
  {
    _id: ObjectId("..."),
    userId: ObjectId("673d..."),  // Guest (different userId!)
    name: "Bhupesh Chikara",
    role: "guest",
    status: "connected",
    socketId: "abc456"
  }
]
```

**If you see 3 participants with same name:**
- Check if `userId` is the same → Duplicate join issue
- Check if `userId` is different → Multiple accounts issue

### Fixes

#### Fix 1: Clean MongoDB
```bash
# Remove all disconnected/left participants
mongosh opus-dev --eval "
  db.participants.deleteMany({
    status: { \$in: ['disconnected', 'left'] }
  })
"

# Or remove all participants to start fresh
mongosh opus-dev --eval "db.participants.deleteMany({})"

# Then restart
pkill -9 mediamtx node
npm run dev
```

#### Fix 2: Prevent Duplicate Joins in Frontend

The issue might be `joinSession()` being called multiple times. We need to add a guard.

**In ResilientStudioContext.tsx**, we should add:
```typescript
const [isJoining, setIsJoining] = useState(false);

const joinSession = useCallback(async (...) => {
  if (isJoining) {
    console.warn('[ResilientStudio] Already joining, skipping duplicate call');
    return;
  }

  setIsJoining(true);
  try {
    // ... existing join logic
  } finally {
    setIsJoining(false);
  }
}, [isJoining, ...]);
```

#### Fix 3: Backend De-duplication

The backend should de-duplicate by userId. Check `SessionStateService.addParticipant()`:

```typescript
// backend/src/services/SessionStateService.ts
async addParticipant(sessionId, userId, data) {
  // Find existing participant by userId (not socketId)
  let participant = await Participant.findOne({
    sessionId,
    userId,  // ← Must match by userId to detect rejoins
    status: { $ne: 'left' }
  });

  if (participant) {
    // REJOIN - update existing participant
    console.log(`🔄 Participant ${data.name} rejoining (updating socketId)`);
    participant.socketId = data.socketId;
    participant.status = 'connected';
    await participant.save();
    return participant;
  }

  // New participant
  participant = await Participant.create({ ...data });
  return participant;
}
```

This ensures the same user doesn't create multiple participant entries.

## Issue 3: Video Not Showing ("Camera is off")

### Problem
All participants show "Camera is off" placeholder instead of actual video feeds.

### Root Cause
WebRTC streams not publishing to MediaMTX or not being received.

### Debug Steps

**1. Check Browser Console:**
```javascript
// Should see:
📹 [WebRTC] Requesting media stream
✅ [WebRTC] Got media stream
📤 [WebRTC] Publishing to: http://localhost:8889/studio_.../whip
🔌 [WebRTC] Connection state: connecting
🔌 [WebRTC] Connection state: connected
✅ [WebRTC] Publisher connected to MediaMTX

// If you see errors:
❌ NotAllowedError: Permission denied  → Camera permissions
❌ Failed to fetch  → MediaMTX not running
❌ WHIP request failed: 404  → Wrong path or MediaMTX config
```

**2. Check MediaMTX Logs:**
```bash
tail -f /Users/vipul/Desktop/Project/Opus/mediamtx.log
```

**Should see when someone joins:**
```
[WebRTC] [conn 127.0.0.1:xxxxx] opened
[WebRTC] [session xxx] is publishing to path 'studio_68f5a28f..._673c...'
```

**If MediaMTX shows nothing:**
- WebRTC connection never reached MediaMTX
- Check CORS: Add `webrtcAllowOrigin: "*"` to mediamtx.yml
- Check URL: Should be `http://localhost:8889`

**3. Check Network Tab:**

In DevTools → Network:
- Look for POST to `http://localhost:8889/studio_.../whip`
- Status should be `200 OK` or `201 Created`
- If `404` → MediaMTX path not found
- If `CORS error` → Need to fix CORS in MediaMTX

### Fixes

#### Fix 1: Browser Permissions
1. Click camera icon in address bar
2. Select "Always allow localhost"
3. Refresh page

#### Fix 2: MediaMTX CORS
Update `mediamtx.yml`:
```yaml
webrtcAllowOrigin: "*"
```

Then restart:
```bash
pkill mediamtx
mediamtx mediamtx.yml
```

#### Fix 3: Check Environment Variable
```bash
cat frontend/.env.local
```

Should contain:
```
NEXT_PUBLIC_MEDIAMTX_URL=http://localhost:8889
```

## Testing After Fixes

### Step 1: Clean Start
```bash
# 1. Clean MongoDB
mongosh opus-dev --eval "db.participants.deleteMany({})"

# 2. Kill all processes
pkill -9 mediamtx node

# 3. Clear browser data
# In browser: F12 → Application → Clear storage → Clear site data

# 4. Start fresh
npm run dev
```

### Step 2: Test Host Join
1. Open `http://localhost:3000`
2. Join as host
3. **Check console**: Should see WebRTC publishing logs
4. **Check MediaMTX**: `tail -f mediamtx.log` should show publishing
5. **Check video**: Should see YOUR camera (not "Camera is off")
6. **Check MongoDB**:
   ```bash
   mongosh opus-dev --eval "db.participants.count({ status: 'connected' })"
   ```
   Should return: `1`

### Step 3: Test Guest Join
1. Open incognito window
2. Go to session URL
3. Join as guest → Wait for approval
4. Host approves
5. **Check console**: Should see `[Guest] joinSession completed successfully!`
6. **Check**: Guest should see studio (not stuck on "Joining...")
7. **Check**: Both see each other's video
8. **Check MongoDB**:
   ```bash
   mongosh opus-dev --eval "db.participants.count({ status: 'connected' })"
   ```
   Should return: `2` (not 3!)

## Summary of Changes

### Files Modified:
1. **`frontend/components/studio/views/GuestView.tsx`**
   - Added debug logging in auto-join effect (lines 115-155)
   - Added error display on loading screen (lines 195-205)

### Next Steps:
1. **Test with the new logging** - Browser console will now show exactly where it's failing
2. **Check MediaMTX logs** - See if streams are reaching MediaMTX
3. **Clean MongoDB** - Remove duplicate participants
4. **Add join guard** - Prevent duplicate `joinSession()` calls (if needed)

## Quick Commands

```bash
# Check MediaMTX status
curl http://localhost:8889

# Check MediaMTX logs
tail -f mediamtx.log

# Check MongoDB participants
mongosh opus-dev --eval "db.participants.find().pretty()"

# Clean participants
mongosh opus-dev --eval "db.participants.deleteMany({})"

# Restart everything
pkill -9 mediamtx node && npm run dev
```

---

**After applying these fixes, the browser console will show the actual error preventing the guest from joining!**
