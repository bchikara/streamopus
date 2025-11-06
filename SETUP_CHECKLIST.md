# Setup Checklist ✅

## Current Status

### ✅ Completed
- [x] MediaMTX installed
- [x] MediaMTX configuration file created (`mediamtx.yml`)
- [x] MediaMTX is running on port 8889
- [x] Frontend environment variables configured (`.env.local`)
- [x] GuestView fixed to use real user IDs
- [x] GuestView fixed to prevent duplicate join requests
- [x] GuestView using ResilientStudioContext
- [x] Startup scripts created (`start-mediamtx.sh`, `start-all.sh`)

### ⏳ Ready to Test
- [ ] Start backend server
- [ ] Start frontend server
- [ ] Test host joining session
- [ ] Test guest requesting to join
- [ ] Test host approving guest
- [ ] Test video/audio working
- [ ] Test camera/mic toggles
- [ ] Test page reload (auto-rejoin)
- [ ] Test network disconnect (auto-reconnect)

## Pre-Flight Checks

### 1. MediaMTX Status
```bash
# Check if MediaMTX is running
curl -s http://localhost:9997/v3/config/global/get | jq .logLevel
```
**Expected output:** `"info"`

**If not running:**
```bash
cd /Users/vipul/Desktop/Project/Opus
mediamtx mediamtx.yml
```

### 2. MongoDB Status
```bash
# Check if MongoDB is running
brew services list | grep mongodb
```
**Expected:** `started`

**If not running:**
```bash
brew services start mongodb-community
```

### 3. Environment Variables
```bash
cat /Users/vipul/Desktop/Project/Opus/frontend/.env.local
```
**Should contain:**
```
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_GRAPHQL_URL=http://localhost:8000/graphql
NEXT_PUBLIC_MEDIAMTX_URL=http://localhost:8889
NEXT_PUBLIC_MEDIAMTX_ENABLED=true
```

### 4. Port Availability
```bash
# Check if ports are free (before starting)
lsof -i:8000  # Backend
lsof -i:3000  # Frontend
lsof -i:8889  # MediaMTX
```

**If occupied:**
```bash
# Kill processes
lsof -ti:8000 | xargs kill -9
lsof -ti:3000 | xargs kill -9
pkill mediamtx
```

## Start Services

### Method 1: All at Once (Recommended)
```bash
cd /Users/vipul/Desktop/Project/Opus
./start-all.sh
```

### Method 2: Individual Terminals

**Terminal 1:**
```bash
cd /Users/vipul/Desktop/Project/Opus
mediamtx mediamtx.yml
```
Wait for: `INF [WebRTC] listener opened on :8889`

**Terminal 2:**
```bash
cd /Users/vipul/Desktop/Project/Opus/backend
npm run dev
```
Wait for: Server running on port 8000

**Terminal 3:**
```bash
cd /Users/vipul/Desktop/Project/Opus/frontend
npm run dev
```
Wait for: Ready on http://localhost:3000

## Test Checklist

### Test 1: Host Joins Session
- [ ] Open `http://localhost:3000`
- [ ] Login to dashboard
- [ ] Click "New Session" or "Start Studio"
- [ ] Setup page loads with camera preview
- [ ] Select camera/mic/background effect
- [ ] Click "Join Session"
- [ ] **Expected:** See yourself in studio view
- [ ] **Check logs:** MediaMTX shows `[WebRTC] is publishing`

### Test 2: Guest Requests to Join
- [ ] Open incognito window
- [ ] Go to `http://localhost:3000/studio/[sessionId]`
- [ ] Setup page loads
- [ ] Configure camera/mic
- [ ] Click "Join Session"
- [ ] **Expected:** Waiting room shows "Waiting for host approval..."
- [ ] **Check logs:** Backend shows `requesting to join session`

### Test 3: Host Approves Guest
- [ ] Host sees join request in sidebar/modal
- [ ] Host clicks "Accept" button
- [ ] **Expected (Guest):** Automatically joins studio
- [ ] **Expected (Host):** Guest appears in grid
- [ ] **Expected (Both):** Can see each other's video
- [ ] **Check logs:** MediaMTX shows TWO `[WebRTC] is publishing` messages

### Test 4: Video/Audio Working
- [ ] Host can see guest's video
- [ ] Guest can see host's video
- [ ] Both videos are smooth (30fps)
- [ ] No black screens
- [ ] No "Camera is off" when cameras are on
- [ ] Audio is working (test by speaking)
- [ ] Lip sync is good (<500ms delay)

### Test 5: Media Controls
- [ ] Host toggles camera off → Avatar shows
- [ ] Host toggles camera on → Video returns
- [ ] Guest toggles mic off → Muted indicator shows
- [ ] Guest toggles mic on → Indicator disappears
- [ ] Host can see guest's media state changes
- [ ] Guest can see host's media state changes

### Test 6: Background Effects
- [ ] Host selected "Blur" in setup → Background is blurred
- [ ] Guest selected "Custom Image" → Custom background shows
- [ ] Effects are smooth (no lag)
- [ ] Face detection working (background isolated)

### Test 7: Page Reload (Auto-Rejoin)
- [ ] Guest refreshes page (F5)
- [ ] **Expected:** Automatically rejoins session
- [ ] **Expected:** No waiting room shown
- [ ] **Expected:** Camera/mic state restored
- [ ] Host still sees guest in grid

### Test 8: Network Disconnect (Auto-Reconnect)
- [ ] Guest turns off WiFi for 5 seconds
- [ ] **Expected:** ReconnectionBanner shows "Reconnecting..."
- [ ] Guest turns WiFi back on
- [ ] **Expected:** Auto-reconnects within 10 seconds
- [ ] **Expected:** Video resumes
- [ ] Host sees guest reconnect

### Test 9: Leave Session
- [ ] Guest clicks "Leave" button
- [ ] **Expected:** Redirected to dashboard/home
- [ ] **Expected:** Host sees "Participant left" notification
- [ ] **Check logs:** Backend shows `status: 'left'`
- [ ] Try to go back to session URL
- [ ] **Expected:** Redirected to setup (must re-request)

## Common Issues & Solutions

### Issue: MediaMTX not starting
**Solution:**
```bash
pkill mediamtx
mediamtx mediamtx.yml
```

### Issue: Backend connection error
**Solution:**
```bash
brew services start mongodb-community
cd backend && npm run dev
```

### Issue: Frontend build error
**Solution:**
```bash
cd frontend
rm -rf .next
npm run dev
```

### Issue: "Camera is off" showing incorrectly
**Causes:**
1. MediaMTX not running → Check `curl http://localhost:8889`
2. Browser permissions denied → Check browser settings
3. Environment variables wrong → Check `.env.local`

**Solution:**
```bash
# Restart MediaMTX
pkill mediamtx && mediamtx mediamtx.yml

# Check environment
cat frontend/.env.local

# Restart frontend
cd frontend && npm run dev
```

### Issue: No audio even when unmuted
**Solution:**
1. Check browser permissions (Settings → Privacy → Microphone)
2. Check system permissions (System Settings → Privacy → Microphone)
3. Select correct microphone in setup page
4. Check MediaMTX logs for audio track

### Issue: Guest stuck in waiting room
**Possible causes:**
1. Host not seeing join request → Check backend logs
2. Socket connection issue → Check browser console
3. Session not active → Check session status in DB

**Solution:**
```bash
# Check backend logs
cd backend && npm run dev

# Check session in MongoDB
mongosh opus-dev
db.sessions.find({ _id: ObjectId("...") })
```

## Success Metrics

When everything is working:

✅ **Latency:** < 500ms end-to-end
✅ **Video Quality:** 720p-1080p, 30fps
✅ **Audio Quality:** 48kHz, echo cancellation on
✅ **Connection:** Stable, auto-reconnects
✅ **CPU Usage:** < 50% per participant
✅ **Memory:** < 500MB per participant

## Monitoring Commands

### Real-time Logs
```bash
# MediaMTX
tail -f mediamtx.log | grep WebRTC

# Backend
cd backend && npm run dev

# Frontend
cd frontend && npm run dev
```

### Active Streams
```bash
# List all active WebRTC streams
curl http://localhost:9997/v3/paths/list | jq
```

### System Resources
```bash
# Check CPU/Memory
top -pid $(pgrep mediamtx)
```

## Next Steps After Testing

1. **If working:** Document any issues/quirks
2. **If not working:** Provide logs:
   - Browser console (F12)
   - Backend terminal output
   - MediaMTX logs (`cat mediamtx.log`)
3. **Performance:** Monitor latency, quality
4. **Stress test:** Try 3-4 participants
5. **Edge cases:** Test mobile browsers, poor network

## Support

If issues persist:
1. Check `MEDIAMTX_SETUP_COMPLETE.md`
2. Check `GUEST_JOIN_FIX.md`
3. Check `READY_TO_TEST.md`
4. Review browser console errors
5. Review MediaMTX logs

---

## Quick Reference

**Start everything:**
```bash
./start-all.sh
```

**Stop everything:**
```bash
pkill mediamtx && pkill -f 'npm run dev'
```

**View all logs:**
```bash
tail -f mediamtx.log backend.log frontend.log
```

**Check status:**
```bash
curl http://localhost:9997/v3/config/global/get
curl http://localhost:8000/health
curl http://localhost:3000
```

---

✅ **MediaMTX is currently running**
⏳ **Ready to start backend and frontend**
🚀 **Let's test!**
