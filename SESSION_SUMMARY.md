# Session Summary - MediaMTX Integration & Debug Guide

## ✅ Completed Tasks

### 1. MediaMTX Integration with npm dev
**File**: `package.json`
- Added `dev:mediamtx` script
- Updated main `dev` command to include MediaMTX
- Now `npm run dev` starts everything together:
  - MediaMTX (port 8889)
  - Backend (port 8000)
  - Frontend (port 3000)
  - TTS, Transcription, Translation services

### 2. Guest Join Fixes
**File**: `frontend/components/studio/views/GuestView.tsx`
- Fixed invalid userId issue (`guest-1762...` → real MongoDB ObjectId)
- Fixed duplicate join requests (added `isApproved` and `isJoined` checks)
- Switched from old `useStudio` to `useResilientStudio`

### 3. MediaMTX Configuration
**Files**:
- `mediamtx.yml` - Main configuration
- `frontend/.env.local` - Environment variables
- All properly configured and MediaMTX is running

### 4. Documentation Created
- `DEBUG_GUIDE.md` - Comprehensive debugging steps for current issues
- `MEDIAMTX_SETUP_COMPLETE.md` - MediaMTX setup documentation
- `GUEST_JOIN_FIX.md` - Details of parameter fixes
- `READY_TO_TEST.md` - Testing procedures
- `SETUP_CHECKLIST.md` - Step-by-step checklist

## 🐛 Current Issues (From Screenshots)

### Issue 1: Duplicate Participants
**Problem**: 3 participants showing (2 hosts + 1 guest) when should be 2
**Likely Cause**: `joinSession()` being called multiple times or old participants not cleaned up
**Debug Steps**: See `DEBUG_GUIDE.md` Step 4

### Issue 2: No Video Streams ("Camera is off")
**Problem**: All participants show "Camera is off" even though cameras should be on
**Likely Causes**:
1. WebRTC streams not reaching MediaMTX (WHIP connection failing)
2. Browser permissions denied
3. `isCameraOn` state not syncing properly between frontend/backend

**Debug Steps**: See `DEBUG_GUIDE.md` Steps 2-3

## 🚀 How to Start Everything

### Single Command (Recommended)
```bash
cd /Users/vipul/Desktop/Project/Opus
npm run dev
```

This starts all services with concurrently:
- 🔴 **mediamtx** - WebRTC streaming server
- 🔵 **backend** - GraphQL + Socket.IO
- 🟣 **frontend** - Next.js app
- 🟢 **tts** - Text-to-speech service
- 🟡 **transcribe** - Transcription service
- 🔵 **translate** - Translation service

### Manual Start (If needed)
```bash
# Terminal 1
mediamtx mediamtx.yml

# Terminal 2
cd backend && npm run dev

# Terminal 3
cd frontend && npm run dev
```

## 🔍 Next Steps for Debugging

### Step 1: Check Browser Console
Open DevTools (F12) → Console tab

**Expected logs when joining:**
```
🎙️ [ResilientStudio] Joining session: ...
📹 [WebRTC] Requesting media stream
✅ [WebRTC] Got media stream
📤 [WebRTC] Publishing to: http://localhost:8889/studio_.../whip
✅ [WebRTC] Publisher connected to MediaMTX
```

**If you see errors:**
- `NotAllowedError` → Camera/mic permissions denied
- `Failed to fetch` → MediaMTX not running or wrong URL
- `CORS error` → Need to add `webrtcAllowOrigin: "*"` to mediamtx.yml

### Step 2: Check MediaMTX Logs
```bash
tail -f /Users/vipul/Desktop/Project/Opus/mediamtx.log
```

**Expected:**
```
[WebRTC] [conn 127.0.0.1:xxxxx] opened
[WebRTC] [session ...] is publishing to path 'studio_...'
```

**If nothing shows:** WebRTC connection not reaching MediaMTX

### Step 3: Check MongoDB
```bash
mongosh opus-dev
db.participants.find({ sessionId: ObjectId("YOUR_SESSION_ID") }).pretty()
```

**Expected for 1 host:**
```javascript
{
  name: "Bhupesh Chikara",
  role: "host",
  status: "connected",
  isCameraOn: true,  // ← Should be true!
  isMicOn: true,
  socketId: "..."
}
```

**If `isCameraOn: false`:** State sync issue
**If multiple participants:** Duplicate join issue

## 📋 Quick Fixes

### Fix Duplicate Participants
```bash
# Clear old participants
mongosh opus-dev --eval "db.participants.deleteMany({ status: 'disconnected' })"

# Restart fresh
pkill -9 mediamtx node
npm run dev
```

### Fix Camera Permissions
1. Click camera icon in browser address bar
2. Select "Always allow localhost to access camera/mic"
3. Refresh page

### Fix MediaMTX Connection
```bash
# Test if MediaMTX is accessible
curl http://localhost:8889  # Should return HTML

# Check environment variable
cat frontend/.env.local  # Should have NEXT_PUBLIC_MEDIAMTX_URL=http://localhost:8889

# Restart MediaMTX
pkill mediamtx
mediamtx mediamtx.yml
```

## 📂 Files Changed This Session

1. **`/package.json`**
   - Added `dev:mediamtx` script
   - Updated main `dev` command

2. **`/frontend/components/studio/views/GuestView.tsx`**
   - Fixed userId (real ObjectId instead of `guest-...`)
   - Added duplicate request prevention
   - Switched to ResilientStudioContext

3. **`/mediamtx.yml`**
   - Configured WebRTC endpoints
   - Set up stream paths

4. **`/frontend/.env.local`**
   - Added MediaMTX URL configuration

5. **Documentation files created:**
   - `DEBUG_GUIDE.md`
   - `SESSION_SUMMARY.md` (this file)
   - Plus others from previous session

## 🎯 Success Criteria

When everything is working properly:

### Host View
- [ ] Host sees own camera feed (not "Camera is off")
- [ ] Only 1 participant shows in sidebar (the host)
- [ ] Camera toggle works (shows avatar when off)
- [ ] Mic toggle works (shows muted indicator)

### Guest View
- [ ] Guest can request to join
- [ ] Shows waiting room while waiting for approval
- [ ] Auto-joins immediately after host approves
- [ ] Guest sees host's video stream
- [ ] Host sees guest's video stream
- [ ] Only 2 participants show (host + guest, no duplicates)

### Technical Checks
- [ ] Browser console shows WebRTC publishing logs
- [ ] MediaMTX logs show stream publishing
- [ ] MongoDB has correct participant count
- [ ] All participants have `isCameraOn: true` when cameras are on
- [ ] No CORS or permission errors

## 🆘 If Still Not Working

Collect these for debugging:

1. **Browser console logs** (F12 → Console → Save as)
2. **MediaMTX logs**: `tail -200 mediamtx.log > debug.log`
3. **Backend terminal output**
4. **MongoDB state**: `mongosh opus-dev --eval "db.participants.find().pretty()"`
5. **Screenshots** of studio view showing issues
6. **Network tab** (F12 → Network → look for failed requests)

## 📖 Reference Documentation

- **`DEBUG_GUIDE.md`** - Step-by-step debugging procedures
- **`MEDIAMTX_SETUP_COMPLETE.md`** - MediaMTX configuration details
- **`READY_TO_TEST.md`** - Complete testing guide
- **`GUEST_JOIN_FIX.md`** - Parameter fix documentation
- **`SETUP_CHECKLIST.md`** - Testing checklist

## 🎬 What We Accomplished

✅ MediaMTX fully integrated into dev workflow
✅ One command to start everything (`npm run dev`)
✅ Fixed guest join parameter issues
✅ Comprehensive debugging documentation
✅ Environment properly configured

## ⏳ What Needs Debugging

The main issues to resolve are:

1. **Why WebRTC streams aren't showing**
   - Is MediaMTX receiving WHIP connections?
   - Are browser permissions granted?
   - Is there a CORS issue?

2. **Why duplicate participants appear**
   - Is `joinSession()` called multiple times?
   - Are old participants being cleaned up?

Follow the `DEBUG_GUIDE.md` to systematically identify and fix these issues.

---

**Status**: Ready to debug and test!

Start with:
```bash
npm run dev
```

Then open browser and follow `DEBUG_GUIDE.md` steps to identify the issue.
