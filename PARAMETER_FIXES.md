# Socket Parameter Name Fixes

## Issue
Backend expected `sessionId` but frontend was sending `studioId`, causing "Session not found" errors.

## Files Fixed

### Frontend

1. **`GuestView.tsx`** ✅
   ```typescript
   // Before:
   socket.emit('request-join-studio', { studioId: sessionId, ... });

   // After:
   socket.emit('request-join-studio', { sessionId: sessionId, ... });
   ```

2. **`HostView.tsx`** ✅
   ```typescript
   // Before:
   socket.emit('approve-join-request', { studioId: sessionId, socketId });
   socket.emit('reject-join-request', { studioId: sessionId, socketId });

   // After:
   socket.emit('approve-join-request', { sessionId: sessionId, socketId });
   socket.emit('reject-join-request', { sessionId: sessionId, socketId });
   ```

3. **`StudioManager.ts`** ✅
   ```typescript
   // Before:
   socket.emit('start-recording', { studioId: this.studioId });
   socket.emit('stop-recording', { studioId: this.studioId });
   socket.emit('update-layout', { studioId: this.studioId, layout });

   // After:
   socket.emit('start-recording', { sessionId: this.studioId });
   socket.emit('stop-recording', { sessionId: this.studioId });
   socket.emit('update-layout', { sessionId: this.studioId, layout });
   ```

## Socket Events with Correct Parameters

| Event | Parameters | Description |
|-------|-----------|-------------|
| `request-join-studio` | `{ sessionId, userId, userName, role }` | Guest requests to join |
| `approve-join-request` | `{ sessionId, socketId }` | Host approves guest |
| `reject-join-request` | `{ sessionId, socketId }` | Host rejects guest |
| `join-studio` | `{ studioId: sessionId, userId, userName, role, ... }` | Join after approval |
| `leave-studio` | `sessionId` | Leave session |
| `start-recording` | `{ sessionId }` | Start recording |
| `stop-recording` | `{ sessionId }` | Stop recording |
| `update-layout` | `{ sessionId, layout }` | Change layout |
| `camera-state-changed` | `{ sessionId, isCameraOn }` | Toggle camera |
| `mic-state-changed` | `{ sessionId, isMicOn }` | Toggle mic |
| `mute-participant` | `{ sessionId, targetSocketId, type }` | Host mutes participant |

## Why This Matters

The backend uses `sessionId` consistently throughout:
- Database queries: `Session.findById(sessionId)`
- State management: `SessionStateService` methods
- Socket rooms: `studio:${sessionId}`

Using consistent naming prevents errors and makes the codebase easier to maintain.

## Testing

After these fixes, the error should be resolved:
```bash
# Before (Error):
❌ [Studio] Error handling join request: Error: Session not found

# After (Success):
✅ [Studio] Participant added/updated in database
```
