# 🚀 Quick Start - Get Running in 30 Minutes

## ✅ Pre-Integration Checklist

Before integrating, make sure these are running:

```bash
# 1. MongoDB
mongosh  # Should connect without error

# 2. Backend
cd backend
npm run dev
# Should show: "✅ Studio signaling handlers initialized"

# 3. MediaMTX
docker ps  # Should show mediamtx container running
# If not: docker-compose up -d mediamtx

# 4. Frontend
cd frontend
npm run dev
# Should show: "Ready on http://localhost:3000"
```

---

## 🎯 Integration Steps (30 minutes)

### Step 1: Update HostView (10 min)

**File:** `frontend/components/studio/views/HostView.tsx`

**Find this:**
```tsx
import { useStudio } from '@/contexts/StudioContext';

const { joinStudio, leaveStudio, localStream, participants } = useStudio();
```

**Replace with:**
```tsx
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

const {
  joinSession,        // was: joinStudio
  leaveSession,       // was: leaveStudio
  localStream,
  participants,
  connectionState,    // NEW
  isReconnecting,     // NEW
} = useResilientStudio();
```

**Find joinStudio call:**
```tsx
await joinStudio(sessionId, user.id, config.userName, 'host');
```

**Replace with:**
```tsx
await joinSession(sessionId, user.id, config.userName, 'host');
```

**Find leaveStudio call:**
```tsx
leaveStudio();
```

**Replace with:**
```tsx
leaveSession();
```

**That's it for HostView!** ✅

### Step 2: Update ProducerView (5 min)

**File:** `frontend/components/studio/views/ProducerView.tsx`

Same changes as HostView, but use role `'producer'`:
```tsx
await joinSession(sessionId, user.id, config.userName, 'producer');
```

### Step 3: Update GuestView (5 min)

**File:** `frontend/components/studio/views/GuestView.tsx`

Same changes as HostView, but use role `'guest'`:
```tsx
await joinSession(sessionId, user.id, config.userName, 'guest');
```

### Step 4: Test! (10 min)

```bash
# 1. Start everything
cd backend && npm run dev  # Terminal 1
cd frontend && npm run dev  # Terminal 2

# 2. Open browser
open http://localhost:3000

# 3. Create a session or join existing one
# Should redirect to setup page

# 4. Complete setup and join
# Should see your video feed

# 5. TEST REJOIN:
# - Press F5 to reload
# - Should see RejoinModal
# - Click "Rejoin"
# - Should work! ✅

# 6. TEST RECONNECT:
# - Disconnect WiFi
# - See "Reconnecting..." banner
# - Reconnect WiFi
# - Should auto-reconnect! ✅
```

---

## 🐛 Quick Fixes

### Problem: "useResilientStudio must be used within a ResilientStudioProvider"

**Fix:** The layout file provides it automatically. Make sure:
```tsx
// frontend/app/studio/[sessionId]/layout.tsx exists
// (Already created for you!)
```

### Problem: RejoinModal not showing after reload

**Fix:** Check browser console. Look for:
```
📊 [Rejoin] Session state: { canRejoin: true }
```

If you see `canRejoin: false`, check backend logs:
```
✅ [SessionState] Participant rejoining
```

### Problem: Video not showing

**Fix:** Check MediaMTX logs:
```bash
docker logs -f mediamtx

# Should see:
# [WHIP] connection opened
# [WebRTC] stream published: studio_SESSION_USER
```

### Problem: Backend errors about Participant model

**Fix:** Restart backend to register new model:
```bash
cd backend
npm run dev

# Should see in logs:
# ✅ Studio signaling handlers initialized
```

---

## 📊 Success Indicators

When everything is working, you should see these logs:

### Backend:
```
✅ [SessionState] Participant added/updated in database
✅ [Studio] Participant joined. Total active: 1
🎙️ [Studio] User joining session: SESSION_ID
```

### Frontend:
```
✅ [ResilientStudio] Joined session successfully
✅ [Reconnection] Connected successfully
🔌 [Reconnection] State: connecting → connected
📊 [Rejoin] Session state: { canRejoin: true }
```

---

## 🎯 What to Test

### Test 1: Basic Join ✅
- [ ] Navigate to session
- [ ] Redirects to setup
- [ ] Join session
- [ ] See your video
- [ ] Console shows success logs

### Test 2: Page Reload ✅
- [ ] Join session
- [ ] Reload page (F5)
- [ ] See RejoinModal
- [ ] Click "Rejoin"
- [ ] Back in session
- [ ] Camera/mic state restored

### Test 3: Network Drop ✅
- [ ] Join session
- [ ] Disconnect WiFi
- [ ] See yellow banner "Reconnecting..."
- [ ] Reconnect WiFi
- [ ] Auto-reconnects
- [ ] See green status

### Test 4: Multiple Users ✅
- [ ] Open in 2 browsers
- [ ] Join as host in browser 1
- [ ] Join as guest in browser 2
- [ ] See each other
- [ ] Toggle camera in browser 1
- [ ] See state change in browser 2

---

## 📦 Files You Modified

You only need to modify **3 files**:

1. ✅ `frontend/components/studio/views/HostView.tsx`
2. ✅ `frontend/components/studio/views/ProducerView.tsx`
3. ✅ `frontend/components/studio/views/GuestView.tsx`

**Everything else is already created and wired up!**

---

## 🎉 You're Done!

If all 4 tests pass, you have:

✅ Production-grade session resilience
✅ Automatic reconnection
✅ Page reload recovery
✅ Professional UX

**Time to celebrate!** 🎊

---

## 📚 Need More Details?

- **Integration Guide:** `INTEGRATION_GUIDE.md` - Detailed steps with code examples
- **Architecture Docs:** `RESILIENT_STREAMING_IMPLEMENTATION.md` - How everything works
- **Implementation Summary:** `IMPLEMENTATION_COMPLETE.md` - What was built

---

## 💡 Pro Tips

1. **Keep browser console open** during testing - We added extensive logging
2. **Check backend logs** - They show state transitions
3. **Test with incognito mode** for multiple users - Avoids cookie conflicts
4. **Use network throttling** in DevTools to test reconnection

---

## 🆘 Still Stuck?

Check these in order:

1. ✅ Is MongoDB running? `mongosh` should connect
2. ✅ Is backend running? Should see studio signaling logs
3. ✅ Is MediaMTX running? `docker ps` should show it
4. ✅ Did you update all 3 view components?
5. ✅ Are you using the correct hooks? (useResilientStudio not useStudio)
6. ✅ Check browser console for errors
7. ✅ Check backend logs for errors

If all else fails, review the `INTEGRATION_GUIDE.md` troubleshooting section!

---

**Good luck! You've got this!** 💪
