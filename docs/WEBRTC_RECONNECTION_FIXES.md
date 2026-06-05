# WebRTC Reconnection Fixes
## Solves: "Self-view disappears after multiple refreshes" Bug

## 🐛 **BUG SUMMARY**

**Symptoms:**
- Two users in session (Guest A and Guest B)
- Guest B refreshes page multiple times (< 10 seconds apart)
- After refresh: Guest B appears in participants list but NOT in self-view
- Console shows "Connection aborted" errors
- Issue is intermittent

**Root Cause:** Race condition between 3 concurrent join attempts:
1. **Auto-rejoin** (from localStorage)
2. **HostView auto-join** (useEffect)
3. **WebRTC cleanup** (from previous connection)

---

## 🔍 **ROOT CAUSE ANALYSIS**

### **Issue #1: Duplicate Join Attempts**

**Files:** `ResilientStudioContext.tsx` + `HostView.tsx`

**The Problem:**
```typescript
// ResilientStudioContext - Auto-rejoin on mount
useEffect(() => {
  const storedSession = localStorage.getItem('opus_studio_last_session');
  if (storedSession) {
    await joinSession(...); // JOIN #1
  }
}, []);

// HostView - Auto-join on mount
useEffect(() => {
  if (!user) return;
  await joinSession(...); // JOIN #2 (duplicate!)
}, [user]);
```

**Result:**
- Both call `joinSession()` **concurrently**
- Both try to publish to same WHIP path: `studio_{sessionId}_{userId}_camera`
- MediaMTX detects duplicate → Closes first publisher
- First join gets "Connection aborted" error

### **Issue #2: Abort Error Not Handled**

**File:** `WebRTCStreamManager.ts:919`

**The Problem:**
```typescript
async startPublishing() {
  await this.waitForICEGathering();

  // Check if aborted during ICE gathering
  if (this.isAborting) {
    throw new Error('Connection aborted'); // ❌ Caught but not recovered
  }
}
```

**Result:**
- Join #1 fails with "Connection aborted"
- Join #2 succeeds but doesn't update `localStream` state
- Self-view shows stale/dead stream → Appears frozen/black

### **Issue #3: PublishingGuard Timing Window**

**File:** `PublishingGuard.ts:33-66`

**The Problem:**
```typescript
canPublish(streamPath: string) {
  const existing = this.activePublishers.get(streamPath);
  const age = Date.now() - existing.timestamp;

  // ⚠️ 5-second window allows duplicates
  if (age < 5000) {
    return true; // Allows override
  }
}
```

**Result:**
- Multiple rapid refreshes < 5s apart bypass protection
- Duplicate publishers created → MediaMTX conflict

### **Issue #4: React State vs localStream Ref Desync**

**File:** `ResilientStudioContext.tsx:560-667`

**The Problem:**
```typescript
manager.startCameraStream({...})
  .then(() => {
    const stream = manager.getCameraStream();
    setLocalStream(new MediaStream(stream.getTracks())); // ✅ Success path
  })
  .catch((error) => {
    console.error('WebRTC failed:', error);
    // ❌ BUG: Does NOT clear localStream on error
    // Self-view keeps showing OLD dead stream
  });
```

**Result:**
- Error path doesn't update state
- `localStream` contains stale reference to stopped stream
- Self-view shows black/frozen video

---

## ✅ **SOLUTION: Idempotent Join Pattern**

### **Fix #1: ConnectionStateManager (NEW)**

**File:** `/lib/connection/ConnectionStateManager.ts`

**What it does:**
- Deduplicate join attempts (multiple calls return same promise)
- Prevent concurrent joins to same session
- Rate limiting (minimum 1s between attempts)
- Timeout detection (30s)
- Exponential backoff on failures

**Usage:**
```typescript
import { connectionStateManager } from '@/lib/connection/ConnectionStateManager';

// Before (race condition):
await joinSession(sessionId, userId, userName, role);
await joinSession(sessionId, userId, userName, role); // ❌ Duplicate

// After (idempotent):
await connectionStateManager.join(sessionId, userId, async (signal) => {
  await internalJoinSession(sessionId, userId, userName, role, signal);
});
await connectionStateManager.join(sessionId, userId, async (signal) => {
  // ✅ Returns existing promise instead of creating duplicate
});
```

### **Fix #2: Wrap joinSession() in ResilientStudioContext**

**File:** `ResilientStudioContext.tsx` (modify existing `joinSession` function)

**Current Code (lines 1406-1450):**
```typescript
const joinSession = useCallback(async (
  sessionId: string,
  userId: string,
  userName: string,
  role: StudioRole
) => {
  // Existing join logic...
}, [socket, /* ... */]);
```

**New Code:**
```typescript
const joinSession = useCallback(async (
  sessionId: string,
  userId: string,
  userName: string,
  role: StudioRole
) => {
  // ✅ NEW: Wrap with connection state manager
  return connectionStateManager.join(sessionId, userId, async (signal) => {
    // Check if aborted
    if (signal.aborted) {
      throw new Error('Join cancelled');
    }

    // ✅ Existing join logic goes here...

    // Phase 1: Socket.io join
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new Error('Join cancelled'));

      socket.emit('join-studio', {/* ... */}, (response) => {
        if (response.success) {
          resolve();
        } else {
          reject(new Error(response.message));
        }
      });
    });

    // Phase 2: WebRTC setup
    if (signal.aborted) throw new Error('Join cancelled');

    await manager.startCameraStream({/* ... */});

    // ✅ NEW: Always update localStream (even on partial success)
    const stream = manager.getCameraStream();
    if (stream) {
      setLocalStream(new MediaStream(stream.getTracks()));
    }
  });
}, [socket, /* ... */]);
```

### **Fix #3: Error Recovery in WebRTC Setup**

**File:** `ResilientStudioContext.tsx` (modify WebRTC setup in `joinSession`)

**Current Code (lines 1550-1600):**
```typescript
manager.startCameraStream({...})
  .then(() => {
    const stream = manager.getCameraStream();
    setLocalStream(new MediaStream(stream.getTracks()));
  })
  .catch((error) => {
    console.error('WebRTC failed:', error);
    // ❌ Missing: State cleanup
  });
```

**New Code:**
```typescript
try {
  await manager.startCameraStream({...});

  // ✅ Always update stream state (atomic replacement)
  const stream = manager.getCameraStream();
  if (stream) {
    // Stop old stream first
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
    }

    // Update ref (synchronous)
    const newStream = new MediaStream(stream.getTracks());
    localStreamRef.current = newStream;

    // Update state (async, may batch)
    setLocalStream(newStream);

    console.log('[ResilientStudio] ✅ Self-view stream updated');
  }
} catch (error) {
  console.error('[ResilientStudio] WebRTC setup failed:', error);

  // ✅ NEW: Graceful error handling
  if (error.message === 'Connection aborted') {
    // Expected during cleanup - don't show error
    console.log('[ResilientStudio] Join cancelled (expected during reconnect)');
  } else {
    // Real error - clear broken state
    setLocalStream(null);
    localStreamRef.current = null;

    // Show user-friendly error
    showToast('error', 'Failed to connect camera. Retrying...');

    // Schedule retry with exponential backoff
    const retryDelay = connectionStateManager.getRetryDelay();
    if (connectionStateManager.shouldRetry()) {
      setTimeout(() => {
        connectionStateManager.resetFailures();
        joinSession(sessionId, userId, userName, role);
      }, retryDelay);
    }
  }
}
```

### **Fix #4: Enhanced PublishingGuard**

**File:** `PublishingGuard.ts`

**Current Code (lines 33-66):**
```typescript
canPublish(streamPath: string, publisherId: string): boolean {
  const existing = this.activePublishers.get(streamPath);

  if (!existing) {
    return true; // No conflict
  }

  const age = Date.now() - existing.timestamp;

  // ⚠️ 5-second window allows duplicates
  if (age < 5000) {
    console.warn(`Recent publisher (${age}ms old), allowing override`);
    this.activePublishers.delete(streamPath);
    return true;
  }

  return false;
}
```

**New Code:**
```typescript
canPublish(streamPath: string, publisherId: string): boolean {
  const existing = this.activePublishers.get(streamPath);

  if (!existing) {
    return true; // No conflict
  }

  // ✅ NEW: Check if same publisher (idempotent)
  if (existing.publisherId === publisherId) {
    console.log('[PublishingGuard] Same publisher, updating timestamp');
    existing.timestamp = Date.now();
    return true;
  }

  const age = Date.now() - existing.timestamp;

  // ✅ REDUCED: 2-second window (was 5s)
  // Rapid refreshes < 2s are likely same user reconnecting
  if (age < 2000) {
    console.warn(`[PublishingGuard] Recent publisher (${age}ms old), BLOCKING to prevent race`);
    return false; // ← Block instead of allow
  }

  // ✅ NEW: 2-5 second window → Allow override (old connection likely dead)
  if (age < 5000) {
    console.warn(`[PublishingGuard] Stale publisher (${age}ms old), allowing override`);
    this.activePublishers.delete(streamPath);
    return true;
  }

  // Old publisher (>5s) → Block (still active)
  console.error(`[PublishingGuard] Active publisher exists (${age}ms old), blocking`);
  return false;
}
```

### **Fix #5: Auto-Rejoin Logic Enhancement**

**File:** `ResilientStudioContext.tsx` (auto-rejoin useEffect)

**Current Code (lines 1406-1450):**
```typescript
useEffect(() => {
  const attemptAutoRejoin = async () => {
    const storedData = localStorage.getItem(AUTO_REJOIN_STORAGE_KEY);
    if (storedData) {
      const parsed = JSON.parse(storedData);
      await joinSession(parsed.sessionId, parsed.userId, parsed.userName, parsed.role);
    }
  };

  attemptAutoRejoin();
}, []);
```

**New Code:**
```typescript
useEffect(() => {
  const attemptAutoRejoin = async () => {
    const storedData = localStorage.getItem(AUTO_REJOIN_STORAGE_KEY);
    if (!storedData) return;

    const parsed: StoredSessionData = JSON.parse(storedData);

    // ✅ NEW: Check if already in this session
    if (connectionStateManager.isInSession(parsed.sessionId)) {
      console.log('[ResilientStudio] Already in session, skipping auto-rejoin');
      return;
    }

    // ✅ NEW: Check if already joining
    if (connectionStateManager.isJoining()) {
      console.log('[ResilientStudio] Join already in progress, skipping auto-rejoin');
      return;
    }

    // ✅ NEW: Validate timestamp (not too old)
    const age = Date.now() - parsed.timestamp;
    if (age > AUTO_REJOIN_WINDOW_MS) {
      console.log('[ResilientStudio] Stored session too old, clearing');
      localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
      return;
    }

    // ✅ Execute join (idempotent via connectionStateManager)
    try {
      setIsAutoRejoining(true);
      await joinSession(parsed.sessionId, parsed.userId, parsed.userName, parsed.role);
      console.log('[ResilientStudio] ✅ Auto-rejoin successful');
    } catch (error) {
      console.error('[ResilientStudio] Auto-rejoin failed:', error);
      localStorage.removeItem(AUTO_REJOIN_STORAGE_KEY);
    } finally {
      setIsAutoRejoining(false);
    }
  };

  // ✅ NEW: Only run once on mount
  attemptAutoRejoin();
}, []); // ← Empty deps (run once)
```

### **Fix #6: HostView Auto-Join Guard**

**File:** `HostView.tsx` (lines 553-624)

**Current Code:**
```typescript
useEffect(() => {
  if (hasJoinedRef.current || isJoiningRef.current || userLoading || !user || !isConnected || isAutoRejoining) {
    return;
  }

  await joinSession(sessionId, userId, userName, role);
}, [user, userLoading, isConnected, isAutoRejoining]);
```

**New Code:**
```typescript
useEffect(() => {
  // ✅ ENHANCED: Check connection state manager
  if (
    hasJoinedRef.current ||
    isJoiningRef.current ||
    userLoading ||
    !user ||
    !isConnected ||
    isAutoRejoining ||
    connectionStateManager.isJoining() || // ← NEW: Global join check
    connectionStateManager.isInSession(sessionId) // ← NEW: Already in session
  ) {
    return;
  }

  // ✅ Execute join (idempotent via connectionStateManager)
  const doJoin = async () => {
    isJoiningRef.current = true;
    try {
      await joinSession(sessionId, userId, userName, role);
      hasJoinedRef.current = true;
    } catch (error) {
      console.error('[HostView] Auto-join failed:', error);
    } finally {
      isJoiningRef.current = false;
    }
  };

  doJoin();
}, [user, userLoading, isConnected, isAutoRejoining, sessionId]);
```

---

## 📝 **IMPLEMENTATION CHECKLIST**

### **Phase 1: Core Fixes (Priority 1)**

- [x] Create `ConnectionStateManager.ts`
- [ ] Add import to `ResilientStudioContext.tsx`
- [ ] Wrap `joinSession()` with `connectionStateManager.join()`
- [ ] Add abort signal handling in join logic
- [ ] Add atomic stream replacement pattern
- [ ] Add error recovery with retry logic

### **Phase 2: Guard Enhancements (Priority 2)**

- [ ] Update `PublishingGuard.ts` timing windows
- [ ] Add publisher ID deduplication
- [ ] Update auto-rejoin logic with state checks
- [ ] Update HostView auto-join guards

### **Phase 3: Testing (Priority 3)**

- [ ] Test: Single user refresh (should work)
- [ ] Test: Rapid refresh 5x < 10s (should deduplicate)
- [ ] Test: Two users, one refreshes (both should stay connected)
- [ ] Test: Self-view persists after refresh
- [ ] Test: Abort error no longer shows

---

## 🧪 **TESTING SCENARIOS**

### **Test 1: Rapid Refresh (Critical)**

1. Join session as Guest B
2. Refresh page 5 times rapidly (< 2s between each)
3. **Expected**:
   - Only ONE join attempt executes
   - Self-view appears and stays visible
   - No "Connection aborted" errors
   - Appears in participant list

### **Test 2: Two Users Refresh**

1. Guest A and Guest B both join
2. Guest B refreshes page 3 times
3. **Expected**:
   - Guest A stays connected
   - Guest B rejoins successfully
   - Both see each other's streams
   - Both have self-view

### **Test 3: Concurrent Join Attempts**

1. Open two tabs as same user
2. Click "Join" in both tabs simultaneously
3. **Expected**:
   - Second join returns existing promise
   - Only one actual join executes
   - Console shows "Join already in progress"

---

## 🚀 **DEPLOYMENT PLAN**

### **Step 1: Deploy Core Fix**
- Deploy `ConnectionStateManager.ts`
- Deploy wrapped `joinSession()` in `ResilientStudioContext.tsx`
- **Test in staging** with 2-3 users

### **Step 2: Deploy Guard Enhancements**
- Deploy `PublishingGuard.ts` changes
- Deploy auto-rejoin logic updates
- **Test in staging** with rapid refreshes

### **Step 3: Monitor Production**
- Watch for "Connection aborted" errors (should decrease to 0)
- Watch for duplicate publisher warnings (should decrease)
- Monitor self-view appearance rate (should be 100%)

---

## 📊 **SUCCESS METRICS**

**Before:**
- Self-view disappears: ~20% of rapid refreshes
- "Connection aborted" errors: Multiple per session
- Duplicate publisher warnings: Frequent

**After (Target):**
- Self-view disappears: <1% (edge cases only)
- "Connection aborted" errors: 0 (handled gracefully)
- Duplicate publisher warnings: 0 (prevented by state manager)

---

## 🔗 **REFERENCES**

- **Discord Reconnection Logic**: Atomic state transitions + idempotent joins
- **Zoom/Meet Pattern**: Connection state manager with retry logic
- **Riverside.fm**: Graceful error recovery + stream lifecycle management

---

**TOTAL FILES TO MODIFY:** 3 main files
- `ConnectionStateManager.ts` (NEW - 260 lines)
- `ResilientStudioContext.tsx` (modify ~100 lines)
- `PublishingGuard.ts` (modify ~30 lines)

**ESTIMATED TIME:** 2-3 hours implementation + 2 hours testing
