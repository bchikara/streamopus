# 🚀 START HERE - Opus Studio Development

## Quick Start (30 seconds)

```bash
cd /Users/vipul/Desktop/Project/Opus
npm run dev
```

That's it! This starts:
- MediaMTX (WebRTC server)
- Backend (GraphQL + Socket.IO)
- Frontend (Next.js app)
- All microservices

Then visit: **http://localhost:3000**

---

## 📋 Current Status

### ✅ What's Working
- MediaMTX installed and configured
- npm dev command includes MediaMTX
- Guest join parameter fixes applied
- Environment variables configured
- All services integrated

### 🐛 Known Issues (Need Debugging)
From your screenshots:
1. **Duplicate participants showing** (2 hosts + 1 guest instead of 2 total)
2. **Video not streaming** (all show "Camera is off")

### 📖 Documentation
- **`DEBUG_GUIDE.md`** ← **Start here to fix issues!**
- `SESSION_SUMMARY.md` - What was done this session
- `MEDIAMTX_SETUP_COMPLETE.md` - MediaMTX configuration
- `READY_TO_TEST.md` - Testing procedures

---

## 🔍 Quick Debug Steps

### Issue 1: Camera Shows as "Off"

1. Open browser console (F12)
2. Look for WebRTC logs
3. Check MediaMTX: `tail -f mediamtx.log`
4. Test permissions: Allow camera/mic in browser

### Issue 2: Duplicate Participants

```bash
# Clean and restart
mongosh opus-dev --eval "db.participants.deleteMany({})"
pkill -9 mediamtx node
npm run dev
```

---

**Ready to start?**
```bash
npm run dev
```

Then follow **DEBUG_GUIDE.md** step by step! 🎬
