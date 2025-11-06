# Debug Guide - Fixing Current Issues

## 🚨 Current Problems (From Screenshots)

### Problem 1: Duplicate Participants
**Screenshot 1 shows**: 3 participants (2 labeled "Host", 1 labeled "Guest")
**Expected**: 2 participants (1 host, 1 guest)

### Problem 2: No Video Streams
**Both screenshots show**: Everyone has "Camera is off" even though cameras should be on
**Expected**: Video streams showing actual camera feeds

## 🔍 Root Cause Analysis

The issues suggest:

1. **WebRTC streams NOT reaching MediaMTX** → That's why cameras show as "off"
2. **Participant de-duplication not working** → Same user creating multiple entries
3. **Camera state not syncing properly** → `isCameraOn` not matching actual camera state

## 📋 Step-by-Step Debug Process

### Step 1: Start Fresh

```bash
# 1. Kill all processes
pkill -9 mediamtx
pkill -9 node
lsof -ti:8000 | xargs kill -9 2>/dev/null
lsof -ti:3000 | xargs kill -9 2>/dev/null

# 2. Clear MongoDB participants
mongosh opus-dev --eval "db.participants.deleteMany({})"

# 3. Start everything
cd /Users/vipul/Desktop/Project/Opus
npm run dev
```

**What to watch:**
- MediaMTX should show: `[WebRTC] listener opened on :8889`
- Backend should start without errors
- Frontend should compile successfully

### Step 2: Test Host Joining

**Open browser:** `http://localhost:3000`

1. Login/go to dashboard
2. Create new session
3. **BEFORE clicking "Join"**, open DevTools (F12)
4. Go to Console tab
5. Click "Join Session"

**Expected console logs:**
```
🎙️ [ResilientStudio] Joining session: 673...
📹 [WebRTC] Requesting media stream: {video: {...}, audio: {...}}
✅ [WebRTC] Got media stream
🎨 [WebRTC] Setting up background processing: {type: "none"}
✅ [WebRTC] Background processing set up
📤 [WebRTC] Publishing to: http://localhost:8889/studio_673.../whip
🔌 [WebRTC] Connection state: connecting
🔌 [WebRTC] Connection state: connected
✅ [WebRTC] Publisher connected to MediaMTX
✅ [ResilientStudio] Joined session successfully
```

**If you see errors like:**
```
❌ NotAllowedError: Permission denied
```
→ Camera/mic permissions denied. Fix:
- Click camera icon in address bar
- Allow camera and microphone
- Refresh page

```
❌ TypeError: Failed to fetch
❌ WHIP request failed: 404
```
→ MediaMTX not running or wrong URL. Fix:
```bash
curl http://localhost:8889  # Should return HTML page
cat frontend/.env.local     # Check NEXT_PUBLIC_MEDIAMTX_URL
```

### Step 3: Check MediaMTX Logs

**In another terminal:**
```bash
tail -f /Users/vipul/Desktop/Project/Opus/mediamtx.log
```

**Expected after host joins:**
```
2025/11/03 ... [WebRTC] [conn 127.0.0.1:63421] opened
2025/11/03 ... [WebRTC] [session ...] is publishing to path 'studio_673c...673d...'
2025/11/03 ... [WebRTC] [session ...] runOnPublish command started
```

**If MediaMTX logs show nothing:**
→ WebRTC connection never reached MediaMTX

**Possible causes:**
1. CORS issue
2. Wrong MediaMTX URL
3. MediaMTX not accepting connections
4. Browser blocking fetch to localhost:8889

### Step 4: Check Backend Logs

**In the terminal running `npm run dev`, look for:**

```
🎙️ [Studio] Bhupesh Chikara (host) joining session: 673c...
✅ [Studio] Participant 673d... added/updated in database
✅ [Studio] Bhupesh Chikara joined. Total active: 1
```

**If you see duplicate joins:**
```
✅ [Studio] Bhupesh Chikara joined. Total active: 2
✅ [Studio] Bhupesh Chikara joined. Total active: 3
```
→ Multiple `join-studio` events being fired

**Debug this by checking:**
```javascript
// In GuestView or HostView, add console.log
useEffect(() => {
  console.log('[DEBUG] joinSession called with:', sessionId, userId);
  joinSession(...);
}, [dependencies]);
```

Look for multiple calls to `joinSession`.

### Step 5: Check Network Tab

**In Browser DevTools → Network tab:**

**Look for these requests:**

1. **WebSocket connection:**
   - URL: `ws://localhost:8000/socket.io/...`
   - Status: `101 Switching Protocols`
   - If failed → Backend not running or blocked

2. **WHIP request:**
   - URL: `http://localhost:8889/studio_.../whip`
   - Method: `POST`
   - Type: `application/sdp`
   - Status: `200 OK` or `201 Created`
   - If `404` → MediaMTX path not found
   - If `CORS error` → Need to fix CORS in MediaMTX

3. **GraphQL queries:**
   - URL: `http://localhost:8000/graphql`
   - Should see session queries

### Step 6: Inspect Participant State

**Open MongoDB:**
```bash
mongosh opus-dev

// Find session
db.sessions.findOne({ _id: ObjectId("YOUR_SESSION_ID") })

// Find participants
db.participants.find({ sessionId: ObjectId("YOUR_SESSION_ID") }).pretty()
```

**Expected for 1 host:**
```javascript
{
  _id: ObjectId("..."),
  sessionId: ObjectId("..."),
  userId: ObjectId("..."),
  name: "Bhupesh Chikara",
  role: "host",
  status: "connected",
  isCameraOn: true,  // ← Should be true!
  isMicOn: true,
  socketId: "xyz123"
}
```

**If `isCameraOn: false` but camera is actually on:**
→ State sync issue. The camera is on locally but backend thinks it's off.

**If you see 2+ participants for same user:**
→ Duplicate participant bug. They should be de-duplicated by `userId`.

## 🔧 Specific Fixes

### Fix 1: CORS for MediaMTX

If you see CORS errors when fetching to MediaMTX, update `mediamtx.yml`:

```yaml
# Add to mediamtx.yml
webrtcAllowOrigin: "*"
```

Then restart MediaMTX:
```bash
pkill mediamtx
mediamtx mediamtx.yml
```

### Fix 2: Duplicate Participants

The issue is that `join-studio` is being called multiple times. Check:

**In ResilientStudioContext:**
```typescript
// Add guard to prevent duplicate joins
const [hasJoined, setHasJoined] = useState(false);

const joinSession = useCallback(async (...) => {
  if (hasJoined) {
    console.warn('Already joined, skipping');
    return;
  }

  setHasJoined(true);
  // ... rest of join logic
}, [hasJoined, ...]);
```

**In GuestView/HostView:**
Make sure `joinSession` is only called once:
```typescript
useEffect(() => {
  if (isApproved && !isJoined && !hasCalledJoin.current) {
    hasCalledJoin.current = true;
    joinSession(...);
  }
}, [isApproved, isJoined]);
```

### Fix 3: Camera State Sync

The camera state should be set when calling `joinSession`:

```typescript
// In ResilientStudioContext.joinSession()
await manager.startPublishing({
  sessionId,
  userId,
  userName,
  cameraEnabled: mediaSettings?.cameraEnabled ?? true,  // ← Pass actual state
  micEnabled: mediaSettings?.microphoneEnabled ?? true,
  // ...
});

// Update local state
setIsCameraOn(mediaSettings?.cameraEnabled ?? true);
setIsMicOn(mediaSettings?.microphoneEnabled ?? true);

// Emit to backend
socket.emit('join-studio', {
  studioId: sessionId,
  userId,
  userName,
  role,
  // Backend should receive camera/mic state from Participant model defaults
});
```

**In backend (studioSignaling.ts):**
```typescript
// When creating participant, use actual camera state
const participant = await SessionStateService.addParticipant(
  sessionId,
  userId,
  {
    name: userName,
    role,
    socketId: socket.id,
    // Backend defaults to true, but should match frontend
  }
);

// Make sure participant.isCameraOn is sent correctly
socket.to(`studio:${sessionId}`).emit('participant-joined', {
  socketId: socket.id,
  participantId: participant._id.toString(),
  userId,
  userName,
  role,
  isCameraOn: participant.isCameraOn,  // ← Must be true if camera is on
  isMicOn: participant.isMicOn,
  joinedAt: participant.joinedAt.getTime(),
});
```

### Fix 4: MediaMTX Path Pattern

Make sure the path pattern in `mediamtx.yml` matches what the frontend is publishing to:

**Frontend publishes to:**
```
studio_{sessionId}_{userId}
```

**MediaMTX config should have:**
```yaml
paths:
  ~^studio_.*$:  # Regex to match studio_*
    source: publisher
```

## 🧪 Test Procedure

### Test 1: Host Solo
1. Start `npm run dev`
2. Join as host
3. **Check:** Do you see YOUR camera? (not "Camera is off")
4. **Check:** MediaMTX logs show publishing
5. **Check:** MongoDB has 1 participant with `isCameraOn: true`

### Test 2: Guest Joins
1. Open incognito
2. Go to session URL
3. Click "Join" → wait for approval
4. Host approves
5. **Check:** Guest auto-joins
6. **Check:** Both see each other's video
7. **Check:** MongoDB has 2 participants, both with correct states

### Test 3: Toggle Camera
1. Host toggles camera off
2. **Check:** Host's video changes to avatar
3. **Check:** Guest sees host's avatar (not video)
4. **Check:** MongoDB has `isCameraOn: false` for host
5. Toggle back on
6. **Check:** Video returns

## 📊 Debug Checklist

Before reporting issues, check all of these:

- [ ] MediaMTX running (`curl http://localhost:8889` returns HTML)
- [ ] Backend running (visit `http://localhost:8000/health`)
- [ ] Frontend running (visit `http://localhost:3000`)
- [ ] MongoDB running (`mongosh` connects)
- [ ] Browser permissions granted (camera icon in address bar shows "allowed")
- [ ] No console errors in browser DevTools
- [ ] MediaMTX logs show `[WebRTC] listener opened`
- [ ] Network tab shows successful WHIP POST request
- [ ] Participant count in DB matches actual participants
- [ ] `isCameraOn` in DB matches actual camera state

## 🆘 Still Not Working?

Collect these logs and share:

```bash
# 1. MediaMTX logs
tail -200 mediamtx.log > debug-mediamtx.log

# 2. Browser console (F12 → Console → right-click → Save as)

# 3. Backend logs (copy from terminal)

# 4. MongoDB state
mongosh opus-dev --eval "
  db.sessions.find().limit(5).pretty();
  db.participants.find().limit(10).pretty();
" > debug-mongodb.log

# 5. Network tab (F12 → Network → Export HAR)

# 6. Screenshot of:
#    - Studio view showing "Camera is off"
#    - Browser console with errors
#    - MediaMTX logs
```

## ✅ Success Criteria

When everything is fixed:

1. ✅ Host joins → sees own camera feed (not "Camera is off")
2. ✅ MediaMTX logs show: `[WebRTC] is publishing to path 'studio_...'`
3. ✅ MongoDB has 1 participant with `isCameraOn: true, status: 'connected'`
4. ✅ Guest requests to join → Host sees request
5. ✅ Host approves → Guest auto-joins immediately
6. ✅ Both participants see each other's video streams
7. ✅ MongoDB has 2 participants, NO duplicates
8. ✅ Toggle camera works, state syncs across all views
9. ✅ Toggle mic works, muted indicator shows correctly
10. ✅ Page reload → Auto-rejoins with same state

---

**Next:** Once basic video works, we can add:
- Recording (MediaRecorder API)
- Multi-platform streaming (RTMP output)
- Layout switching
- Background effects optimization
- Screen sharing
