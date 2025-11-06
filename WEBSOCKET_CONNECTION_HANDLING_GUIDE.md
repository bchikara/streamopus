# WebSocket Connection Handling Implementation Guide

## Overview

This guide provides comprehensive implementation guidance for robust WebSocket connection handling in your video conferencing app (similar to Google Meet/Zoom). Based on analysis of your current codebase and industry best practices.

---

## Table of Contents

1. [Current Architecture Analysis](#current-architecture-analysis)
2. [Connection State Management](#connection-state-management)
3. [Reconnection Timeout Strategy](#reconnection-timeout-strategy)
4. [Browser Close/Refresh Detection](#browser-closerefresh-detection)
5. [Rejoin After Disconnect](#rejoin-after-disconnect)
6. [Implementation Steps](#implementation-steps)
7. [Code Examples](#code-examples)

---

## Current Architecture Analysis

### Your Existing Setup

**Frontend:**
- `/Users/vipul/Desktop/Project/Opus/frontend/contexts/SocketContext.tsx` - Basic Socket.IO connection
- `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx` - Studio-specific logic with participant management
- Currently using Socket.IO with basic connect/disconnect handling

**Backend:**
- `/Users/vipul/Desktop/Project/Opus/backend/src/services/socketService.ts` - Socket initialization
- `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts` - Studio signaling handlers
- `/Users/vipul/Desktop/Project/Opus/backend/src/services/SessionStateService.ts` - Persistent session state in MongoDB
- `/Users/vipul/Desktop/Project/Opus/backend/src/models/Participant.ts` - Participant model with connection states

### What You Already Have

**Good News:** Your architecture already has many pieces in place:

1. **Persistent State**: `SessionStateService` stores participant state in MongoDB
2. **Status Tracking**: Participant model has statuses: `waiting_room`, `connected`, `disconnected`, `left`
3. **Rejoin Logic**: `canUserRejoin()` method exists
4. **Disconnect Handling**: Basic `handleDisconnect()` marks participants as disconnected

### What Needs Enhancement

1. **Connection State Tracking**: Need explicit UI states (connecting, reconnecting, disconnected)
2. **Reconnection Timeouts**: Missing 30-60 second timeout before permanent removal
3. **Browser Close Detection**: No beforeunload/pagehide handler
4. **Automatic Cleanup**: No timer-based removal after timeout period
5. **Reconnection UI**: No visual feedback for reconnection attempts

---

## Connection State Management

### Connection States to Track

```typescript
type ConnectionState =
  | 'connecting'      // Initial connection attempt
  | 'connected'       // Successfully connected
  | 'reconnecting'    // Attempting to reconnect after disconnect
  | 'disconnected'    // Permanently disconnected
  | 'timeout'         // Reconnection timeout exceeded

type ParticipantConnectionState =
  | 'connected'       // Actively connected with valid socket
  | 'reconnecting'    // Disconnected but within timeout window (30-60s)
  | 'removed'         // Timeout exceeded or permanent leave
```

### Socket.IO Connection Events

```javascript
// Client-side events to handle:
socket.on('connect', () => {})           // Successfully connected
socket.on('disconnect', (reason) => {})  // Disconnected (various reasons)
socket.on('connect_error', (error) => {}) // Connection failed
socket.on('reconnect', (attempt) => {})  // Successfully reconnected
socket.on('reconnect_attempt', () => {}) // Attempting reconnection
socket.on('reconnect_error', (error) => {}) // Reconnection failed
socket.on('reconnect_failed', () => {})  // All reconnection attempts exhausted
```

### Disconnect Reasons (Important!)

Socket.IO provides a `reason` parameter to distinguish between disconnection types:

```javascript
socket.on('disconnect', (reason, details) => {
  switch (reason) {
    case 'io server disconnect':
      // Server forcefully disconnected (kicked out)
      // Client will NOT auto-reconnect
      // Action: Redirect to setup/login page
      break;

    case 'io client disconnect':
      // Client called socket.disconnect()
      // This is intentional leave
      // Client will NOT auto-reconnect
      break;

    case 'ping timeout':
      // Server didn't respond to ping in time
      // Network issue or server down
      // Client WILL auto-reconnect
      break;

    case 'transport close':
      // Underlying transport closed (network issue)
      // Tab closed, WiFi disconnected, etc.
      // Client WILL auto-reconnect (if tab still open)
      break;

    case 'transport error':
      // Transport error occurred
      // Client WILL auto-reconnect
      break;
  }
});
```

**Key Insight:** Distinguish between intentional disconnects (no reconnect) vs network issues (allow reconnect).

---

## Reconnection Timeout Strategy

### Industry Standard (Zoom/Meet-like)

**Timeouts:**
- Show "Reconnecting..." for **30-60 seconds**
- If not reconnected within timeout → Remove from session
- Display participant as "reconnecting" during this period

**Implementation Strategy:**

1. **On Disconnect**: Start a timeout timer (30-60 seconds)
2. **During Timeout**: Show reconnecting UI to other participants
3. **On Reconnect**: Cancel timer, restore participant
4. **On Timeout**: Mark as permanently left, remove from UI

### Socket.IO Reconnection Configuration

```javascript
// Recommended configuration for 30-60 second reconnection window
const socket = io(API_BASE_URL, {
  withCredentials: true,
  transports: ['websocket', 'polling'],

  // Reconnection settings
  reconnection: true,              // Enable auto-reconnection
  reconnectionAttempts: Infinity,  // Keep trying (we'll handle timeout separately)
  reconnectionDelay: 1000,         // Start with 1 second delay
  reconnectionDelayMax: 5000,      // Max 5 seconds between attempts
  randomizationFactor: 0.5,        // Add randomness to prevent thundering herd

  // Timeout settings
  timeout: 20000,                  // Connection timeout (20 seconds)

  // Ping settings (health check)
  pingInterval: 25000,             // Send ping every 25 seconds
  pingTimeout: 20000,              // Wait 20 seconds for pong response
});
```

**Note:** Socket.IO will automatically retry with exponential backoff (1s, 2s, 4s, 5s, 5s...). Your application should manage the overall timeout window.

### Backend Timeout Management

**Option 1: Application-Level Timeout (Recommended)**

Track disconnection time and enforce timeout in your business logic:

```typescript
interface ParticipantWithTimeout {
  participant: IParticipant;
  disconnectedAt: Date | null;
  timeoutId: NodeJS.Timeout | null;
}

// In your signaling handler:
const participantTimeouts = new Map<string, NodeJS.Timeout>();

socket.on('disconnect', async () => {
  const participant = await SessionStateService.getParticipantBySocket(socket.id);

  if (participant) {
    const sessionId = participant.sessionId.toString();

    // Start 60-second timeout
    const timeoutId = setTimeout(async () => {
      console.log(`⏱️ Timeout: Removing ${participant.name} from session`);

      // Mark as permanently left
      await SessionStateService.updateParticipantStatus(
        participant._id.toString(),
        'left'
      );

      // Notify other participants
      io.to(`studio:${sessionId}`).emit('participant-left', {
        socketId: socket.id,
        userId: participant.userId?.toString(),
        isPermanent: true,
        reason: 'timeout'
      });

      participantTimeouts.delete(socket.id);
    }, 60000); // 60 seconds

    participantTimeouts.set(socket.id, timeoutId);

    // Mark as disconnected (can still rejoin within timeout)
    await SessionStateService.handleDisconnect(socket.id);

    // Notify others: reconnecting state
    io.to(`studio:${sessionId}`).emit('participant-reconnecting', {
      socketId: socket.id,
      userId: participant.userId?.toString(),
      disconnectedAt: Date.now()
    });
  }
});

socket.on('join-studio', async (data) => {
  // Cancel timeout if rejoining
  const existingTimeout = participantTimeouts.get(socket.id);
  if (existingTimeout) {
    clearTimeout(existingTimeout);
    participantTimeouts.delete(socket.id);
  }

  // ... rest of join logic
});
```

**Option 2: Database-Level Timeout (Alternative)**

Add a `disconnectedAt` timestamp to Participant model and use a scheduled job:

```typescript
// In Participant model
disconnectedAt?: Date;

// Scheduled job (run every 10 seconds)
setInterval(async () => {
  const cutoffTime = new Date(Date.now() - 60000); // 60 seconds ago

  const timedOutParticipants = await Participant.find({
    status: 'disconnected',
    disconnectedAt: { $lt: cutoffTime }
  });

  for (const participant of timedOutParticipants) {
    await SessionStateService.updateParticipantStatus(
      participant._id.toString(),
      'left'
    );

    // Notify session
    io.to(`studio:${participant.sessionId}`).emit('participant-timeout', {
      userId: participant.userId?.toString(),
      name: participant.name
    });
  }
}, 10000);
```

---

## Browser Close/Refresh Detection

### The Problem

When a user closes their browser tab or refreshes the page:
- WebSocket disconnect happens immediately
- But we can't distinguish this from a network issue
- Need to send explicit "leave" signal before disconnect

### Best Practice (2024): Use `pagehide` Event

**DO NOT use `beforeunload`** - it's unreliable and being deprecated.

**Recommended Approach:**

```javascript
// Frontend: SocketContext or Studio component

useEffect(() => {
  const handlePageHide = (event: PageTransitionEvent) => {
    // Only send leave if page is actually being discarded
    // (persisted = false means page won't be in bfcache)
    if (!event.persisted && socket?.connected) {
      console.log('🚪 Page closing - sending explicit leave');

      // Use sendBeacon for reliable delivery (doesn't wait for response)
      if (navigator.sendBeacon && sessionId) {
        const data = JSON.stringify({
          socketId: socket.id,
          sessionId,
          userId: currentUserId
        });

        navigator.sendBeacon(
          `${API_BASE_URL}/api/studio/leave`,
          new Blob([data], { type: 'application/json' })
        );
      }

      // Also emit socket event (may not complete before close)
      socket.emit('browser-close', { sessionId });

      // Disconnect socket
      socket.disconnect();
    }
  };

  // Use pagehide (more reliable than beforeunload/unload)
  // Fallback to unload for older browsers
  const eventType = 'onpagehide' in window ? 'pagehide' : 'unload';
  window.addEventListener(eventType, handlePageHide);

  return () => {
    window.removeEventListener(eventType, handlePageHide);
  };
}, [socket, sessionId, currentUserId]);
```

### Backend Handler for Explicit Leave

```typescript
// Backend: studioSignaling.ts

socket.on('browser-close', async (data: { sessionId: string }) => {
  console.log(`🚪 Browser close detected for ${socket.id}`);

  const participant = await SessionStateService.getParticipantBySocket(socket.id);
  if (!participant) return;

  // Mark as permanently left (immediate, no timeout)
  await SessionStateService.updateParticipantStatus(
    participant._id.toString(),
    'left'
  );

  // Cancel any pending timeout
  const timeoutId = participantTimeouts.get(socket.id);
  if (timeoutId) {
    clearTimeout(timeoutId);
    participantTimeouts.delete(socket.id);
  }

  // Notify others immediately
  io.to(`studio:${data.sessionId}`).emit('participant-left', {
    socketId: socket.id,
    userId: participant.userId?.toString(),
    isPermanent: true,
    reason: 'browser_close'
  });
});

// REST endpoint as fallback (for sendBeacon)
app.post('/api/studio/leave', async (req, res) => {
  const { socketId, sessionId, userId } = req.body;

  // Find and remove participant
  const participant = await Participant.findOne({
    sessionId,
    userId,
    socketId
  });

  if (participant) {
    await SessionStateService.updateParticipantStatus(
      participant._id.toString(),
      'left'
    );

    // Notify via Socket.IO
    io.to(`studio:${sessionId}`).emit('participant-left', {
      socketId,
      userId,
      isPermanent: true,
      reason: 'browser_close'
    });
  }

  res.status(200).send('OK');
});
```

### Important Caveats

1. **`pagehide`/`unload` are not 100% reliable** - especially on mobile
2. **Always have server-side timeout** as backup (30-60 seconds)
3. **Use `sendBeacon`** for better reliability (doesn't block page unload)
4. **Don't rely solely on client signals** - ping/pong health checks are essential

---

## Rejoin After Disconnect

### Strategy

1. **Disconnected State**: Participant can rejoin automatically within timeout
2. **Left State**: Participant cannot rejoin (must request approval again)
3. **Session Check**: On page load, check if user can rejoin

### Frontend: Rejoin Logic

```typescript
// Frontend: Studio page component

useEffect(() => {
  const checkSessionState = async () => {
    if (!socket || !userId || !sessionId) return;

    console.log('🔍 Checking if can rejoin session...');

    // Request session state from server
    socket.emit('check-session-state', { sessionId, userId });

    // Wait for response
    socket.once('session-state', (response: {
      sessionId: string;
      state: { status: string; startedAt?: Date; endedAt?: Date };
      canRejoin: boolean;
      reason?: string;
      participant?: any;
    }) => {
      if (!response.canRejoin) {
        console.log(`❌ Cannot rejoin: ${response.reason}`);

        if (response.reason === 'Session has ended') {
          // Redirect to dashboard
          router.push('/dashboard');
        } else {
          // Redirect to setup page (need approval)
          router.push(`/studio/setup/${sessionId}`);
        }
      } else if (response.participant && response.participant.status === 'disconnected') {
        console.log('🔄 Rejoining after disconnect...');
        // Automatically rejoin
        joinSession(sessionId, userId, userName, role);
      } else {
        console.log('✅ Can join session');
        // Normal join flow
        joinSession(sessionId, userId, userName, role);
      }
    });
  };

  checkSessionState();
}, [socket, userId, sessionId]);
```

### Backend: Session State Check

```typescript
// Backend: studioSignaling.ts (already exists in your code!)

socket.on('check-session-state', async (data: { sessionId: string; userId: string }) => {
  const { sessionId, userId } = data;

  try {
    const { session } = await SessionStateService.getSessionWithParticipants(sessionId);
    const rejoinStatus = await SessionStateService.canUserRejoin(sessionId, userId);

    socket.emit('session-state', {
      sessionId,
      state: {
        status: session.status,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
      },
      canRejoin: rejoinStatus.canRejoin,
      reason: rejoinStatus.reason,
      participant: rejoinStatus.participant,
    });
  } catch (error) {
    console.error('❌ Error checking session state:', error);
    socket.emit('session-state', {
      sessionId,
      state: { status: 'scheduled' },
      canRejoin: true,
    });
  }
});
```

### Rejoin vs New Join Decision Tree

```
User Loads Session Page
        |
        v
Check Session State
        |
        ├─> Session Ended? → Redirect to Dashboard
        |
        ├─> Participant Status = 'left'? → Redirect to Setup (need approval)
        |
        ├─> Participant Status = 'disconnected'? → Auto-Rejoin (within timeout)
        |
        └─> Participant Status = 'connected'? → Auto-Rejoin (duplicate tab)
                                              or New Join (first time)
```

---

## Implementation Steps

### Phase 1: Enhanced Connection State Tracking (Frontend)

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/contexts/SocketContext.tsx`

1. Add connection state management:
```typescript
const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
const [reconnectAttempt, setReconnectAttempt] = useState(0);
```

2. Track all Socket.IO connection events:
```typescript
socket.on('connect', () => {
  console.log('✅ Connected:', socket.id);
  setConnectionState('connected');
  setReconnectAttempt(0);
});

socket.on('disconnect', (reason, details) => {
  console.log('❌ Disconnected:', reason);

  if (reason === 'io server disconnect' || reason === 'io client disconnect') {
    // Intentional disconnect - don't reconnect
    setConnectionState('disconnected');
  } else {
    // Network issue - will auto-reconnect
    setConnectionState('reconnecting');
  }
});

socket.on('reconnect_attempt', () => {
  setReconnectAttempt((prev) => prev + 1);
});

socket.on('reconnect', (attempt) => {
  console.log('✅ Reconnected after', attempt, 'attempts');
  setConnectionState('connected');
  setReconnectAttempt(0);
});

socket.on('reconnect_failed', () => {
  console.log('❌ Reconnection failed');
  setConnectionState('timeout');
});
```

### Phase 2: Participant Reconnection Tracking (Frontend)

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx`

1. Add reconnecting state to participant interface:
```typescript
export interface ResilientParticipant {
  // ... existing fields
  connectionState: 'connected' | 'reconnecting' | 'removed';
  disconnectedAt?: number; // Timestamp when disconnected
}
```

2. Handle reconnecting event:
```typescript
socket.on('participant-reconnecting', (data: {
  socketId: string;
  userId: string;
  disconnectedAt: number;
}) => {
  setParticipants((prev) => {
    const updated = new Map(prev);
    const participant = updated.get(data.socketId);

    if (participant) {
      updated.set(data.socketId, {
        ...participant,
        connectionState: 'reconnecting',
        disconnectedAt: data.disconnectedAt
      });
    }

    return updated;
  });
});
```

3. Handle timeout event:
```typescript
socket.on('participant-timeout', (data: {
  socketId: string;
  userId: string;
}) => {
  // Remove from participants (same as participant-left with isPermanent: true)
  setParticipants((prev) => {
    const updated = new Map(prev);
    updated.delete(data.socketId);
    return updated;
  });
});
```

### Phase 3: Backend Timeout Management

**File:** `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts`

1. Add timeout tracking map (at top of file):
```typescript
// Track disconnection timeouts (socketId -> timeout)
const participantTimeouts = new Map<string, NodeJS.Timeout>();
const RECONNECTION_TIMEOUT = 60000; // 60 seconds
```

2. Enhance disconnect handler:
```typescript
socket.on('disconnect', async () => {
  console.log(`🔌 Client disconnected: ${socket.id}`);

  try {
    const participant = await SessionStateService.getParticipantBySocket(socket.id);

    if (participant) {
      const sessionId = participant.sessionId.toString();

      // Start reconnection timeout
      const timeoutId = setTimeout(async () => {
        console.log(`⏱️ Reconnection timeout for ${participant.name}`);

        try {
          // Mark as permanently left
          await SessionStateService.updateParticipantStatus(
            participant._id.toString(),
            'left'
          );

          // Notify session
          io.to(`studio:${sessionId}`).emit('participant-timeout', {
            socketId: socket.id,
            userId: participant.userId?.toString(),
            name: participant.name
          });

          console.log(`✅ Removed ${participant.name} after timeout`);
        } catch (error) {
          console.error('❌ Error handling timeout:', error);
        } finally {
          participantTimeouts.delete(socket.id);
        }
      }, RECONNECTION_TIMEOUT);

      participantTimeouts.set(socket.id, timeoutId);

      // Mark as disconnected (can rejoin within timeout)
      await SessionStateService.handleDisconnect(socket.id);

      // Notify others: reconnecting state
      io.to(`studio:${sessionId}`).emit('participant-reconnecting', {
        socketId: socket.id,
        userId: participant.userId?.toString(),
        name: participant.name,
        disconnectedAt: Date.now()
      });
    }
  } catch (error) {
    console.error('❌ Error handling disconnect:', error);
  }
});
```

3. Cancel timeout on rejoin:
```typescript
socket.on('join-studio', async (data: JoinStudioData) => {
  // ... existing code

  // Cancel any pending timeout for this user
  // (They might be rejoining with a new socketId)
  const existingParticipant = await Participant.findOne({
    sessionId: data.studioId,
    userId: data.userId,
    status: 'disconnected'
  });

  if (existingParticipant && existingParticipant.socketId) {
    const oldTimeoutId = participantTimeouts.get(existingParticipant.socketId);
    if (oldTimeoutId) {
      clearTimeout(oldTimeoutId);
      participantTimeouts.delete(existingParticipant.socketId);
      console.log(`✅ Cancelled timeout for rejoining user: ${data.userName}`);
    }
  }

  // ... rest of join logic
});
```

### Phase 4: Browser Close Detection

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx`

Add to the provider component:

```typescript
useEffect(() => {
  if (!socket || !sessionId) return;

  const handlePageHide = (event: PageTransitionEvent) => {
    // Only handle if page is being discarded (not entering bfcache)
    if (!event.persisted) {
      console.log('🚪 Page closing - explicit leave');

      // Send explicit leave signal
      socket.emit('browser-close', { sessionId });

      // Also use sendBeacon as backup
      if (navigator.sendBeacon && currentUserIdRef.current) {
        const data = JSON.stringify({
          socketId: socket.id,
          sessionId,
          userId: currentUserIdRef.current
        });

        navigator.sendBeacon(
          `${process.env.NEXT_PUBLIC_API_URL}/api/studio/leave`,
          new Blob([data], { type: 'application/json' })
        );
      }

      // Disconnect socket
      socket.disconnect();
    }
  };

  const eventType = 'onpagehide' in window ? 'pagehide' : 'unload';
  window.addEventListener(eventType, handlePageHide as any);

  return () => {
    window.removeEventListener(eventType, handlePageHide as any);
  };
}, [socket, sessionId]);
```

**Backend handler** (in `studioSignaling.ts`):

```typescript
socket.on('browser-close', async (data: { sessionId: string }) => {
  console.log(`🚪 Browser close for ${socket.id}`);

  // Cancel timeout (we're explicitly leaving)
  const timeoutId = participantTimeouts.get(socket.id);
  if (timeoutId) {
    clearTimeout(timeoutId);
    participantTimeouts.delete(socket.id);
  }

  // Handle as permanent leave
  await handleLeaveStudio(socket, data.sessionId, io, true);
});
```

### Phase 5: Rejoin Flow Enhancement

**File:** `/Users/vipul/Desktop/Project/Opus/frontend/app/studio/[sessionId]/page.tsx`

Add session state check before joining:

```typescript
useEffect(() => {
  const checkAndJoin = async () => {
    if (!socket || !sessionId || !userId) return;

    // Check if we can rejoin
    socket.emit('check-session-state', { sessionId, userId });

    const stateHandler = (response: any) => {
      if (!response.canRejoin) {
        console.log(`❌ Cannot rejoin: ${response.reason}`);

        if (response.reason === 'Session has ended') {
          toast.error('This session has ended');
          router.push('/dashboard');
        } else if (response.reason === 'You left the session') {
          toast.error('You left this session. Please request to rejoin.');
          router.push(`/studio/setup/${sessionId}`);
        }
      } else {
        // Can join/rejoin
        console.log('✅ Joining session...');
        joinSession(sessionId, userId, userName, role);
      }
    };

    socket.once('session-state', stateHandler);

    // Cleanup
    return () => {
      socket.off('session-state', stateHandler);
    };
  };

  checkAndJoin();
}, [socket, sessionId, userId]);
```

### Phase 6: UI Components

**Reconnection Banner Component:**

```typescript
// frontend/components/studio/ReconnectionBanner.tsx

interface ReconnectionBannerProps {
  connectionState: ConnectionState;
  reconnectAttempt: number;
}

export const ReconnectionBanner: React.FC<ReconnectionBannerProps> = ({
  connectionState,
  reconnectAttempt
}) => {
  if (connectionState === 'connected') return null;

  return (
    <div className="fixed top-0 left-0 right-0 z-50 bg-yellow-500 text-white px-4 py-2 text-center">
      {connectionState === 'reconnecting' && (
        <div className="flex items-center justify-center gap-2">
          <Loader2 className="animate-spin" size={16} />
          <span>Reconnecting... (Attempt {reconnectAttempt})</span>
        </div>
      )}
      {connectionState === 'timeout' && (
        <div>
          Connection lost. Please refresh the page.
        </div>
      )}
    </div>
  );
};
```

**Participant Video with Reconnecting Overlay:**

```typescript
// In VideoPlayer component

{participant.connectionState === 'reconnecting' && (
  <div className="absolute inset-0 bg-black/70 flex items-center justify-center">
    <div className="text-white text-center">
      <Loader2 className="animate-spin mx-auto mb-2" size={32} />
      <p>{participant.userName} is reconnecting...</p>
      <p className="text-sm text-gray-300">
        {Math.floor((Date.now() - participant.disconnectedAt!) / 1000)}s
      </p>
    </div>
  </div>
)}
```

---

## Code Examples

### Complete Socket Context with Connection Tracking

```typescript
// frontend/contexts/SocketContext.tsx

'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { io, Socket } from 'socket.io-client';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'timeout';

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
  connectionState: ConnectionState;
  reconnectAttempt: number;
  // ... other methods
}

const SocketContext = createContext<SocketContextValue | null>(null);

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
};

interface SocketProviderProps {
  children: ReactNode;
}

export const SocketProvider: React.FC<SocketProviderProps> = ({ children }) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  useEffect(() => {
    console.log('🔌 Initializing socket connection...');
    setConnectionState('connecting');

    const socketInstance = io(API_BASE_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],

      // Reconnection configuration
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      randomizationFactor: 0.5,

      // Timeout configuration
      timeout: 20000,

      // Health check
      pingInterval: 25000,
      pingTimeout: 20000,
    });

    // Connection established
    socketInstance.on('connect', () => {
      console.log('✅ Socket connected:', socketInstance.id);
      setIsConnected(true);
      setConnectionState('connected');
      setReconnectAttempt(0);
    });

    // Disconnected
    socketInstance.on('disconnect', (reason, details) => {
      console.log('❌ Socket disconnected:', reason, details);
      setIsConnected(false);

      // Determine if we should show reconnecting state
      if (reason === 'io server disconnect' || reason === 'io client disconnect') {
        // Intentional disconnect - won't auto-reconnect
        setConnectionState('disconnected');
      } else {
        // Network issue - will auto-reconnect
        setConnectionState('reconnecting');
      }
    });

    // Connection error
    socketInstance.on('connect_error', (error) => {
      console.error('❌ Socket connection error:', error);
      setIsConnected(false);
      setConnectionState('reconnecting');
    });

    // Reconnection attempt
    socketInstance.on('reconnect_attempt', (attempt) => {
      console.log(`🔄 Reconnection attempt ${attempt}`);
      setReconnectAttempt(attempt);
    });

    // Successfully reconnected
    socketInstance.on('reconnect', (attempt) => {
      console.log(`✅ Reconnected after ${attempt} attempts`);
      setIsConnected(true);
      setConnectionState('connected');
      setReconnectAttempt(0);
    });

    // Reconnection error
    socketInstance.on('reconnect_error', (error) => {
      console.error('❌ Reconnection error:', error);
    });

    // All reconnection attempts exhausted
    socketInstance.on('reconnect_failed', () => {
      console.error('❌ Reconnection failed - all attempts exhausted');
      setConnectionState('timeout');
    });

    setSocket(socketInstance);

    // Cleanup on unmount
    return () => {
      console.log('🧹 Cleaning up socket connection');
      socketInstance.disconnect();
    };
  }, []);

  const value: SocketContextValue = {
    socket,
    isConnected,
    connectionState,
    reconnectAttempt,
    // ... other methods
  };

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
};
```

### Complete Backend Disconnect Handler

```typescript
// backend/src/socket/studioSignaling.ts

import { Server, Socket } from 'socket.io';
import SessionStateService from '../services/SessionStateService';

// Track reconnection timeouts
const participantTimeouts = new Map<string, NodeJS.Timeout>();
const RECONNECTION_TIMEOUT = 60000; // 60 seconds

export function initializeStudioSignaling(io: Server) {
  io.on('connection', (socket: Socket) => {
    console.log(`🎙️ Studio client connected: ${socket.id}`);

    // ... join-studio handler (existing)

    // Enhanced disconnect handler
    socket.on('disconnect', async (reason) => {
      console.log(`🔌 Client disconnected: ${socket.id}, reason: ${reason}`);

      try {
        // Get participant before they're removed
        const participant = await SessionStateService.getParticipantBySocket(socket.id);

        if (!participant) {
          console.log('⚠️ No participant found for disconnected socket');
          return;
        }

        const sessionId = participant.sessionId.toString();
        const participantId = participant._id.toString();
        const userId = participant.userId?.toString();

        console.log(`🔌 Participant disconnected:`, {
          name: participant.name,
          userId,
          sessionId,
          role: participant.role
        });

        // Start reconnection timeout
        const timeoutId = setTimeout(async () => {
          console.log(`⏱️ Reconnection timeout for ${participant.name}`);

          try {
            // Check if they reconnected (might have new socketId)
            const current = await SessionStateService.getParticipant(sessionId, userId!);

            if (current && current.status === 'connected') {
              console.log(`✅ ${participant.name} already reconnected with new socket`);
              return;
            }

            // Mark as permanently left
            await SessionStateService.updateParticipantStatus(participantId, 'left');

            // Notify session
            io.to(`studio:${sessionId}`).emit('participant-timeout', {
              socketId: socket.id,
              userId,
              name: participant.name
            });

            console.log(`✅ Removed ${participant.name} after timeout`);
          } catch (error) {
            console.error('❌ Error handling timeout:', error);
          } finally {
            participantTimeouts.delete(socket.id);
          }
        }, RECONNECTION_TIMEOUT);

        // Store timeout ID
        participantTimeouts.set(socket.id, timeoutId);

        // Mark as disconnected (can rejoin within timeout)
        await SessionStateService.handleDisconnect(socket.id);

        // Notify others: reconnecting state
        io.to(`studio:${sessionId}`).emit('participant-reconnecting', {
          socketId: socket.id,
          userId,
          name: participant.name,
          disconnectedAt: Date.now()
        });

        console.log(`📢 Notified session about ${participant.name} reconnecting`);
      } catch (error) {
        console.error('❌ Error handling disconnect:', error);
      }
    });

    // Browser close detection (explicit leave)
    socket.on('browser-close', async (data: { sessionId: string }) => {
      console.log(`🚪 Browser close detected for ${socket.id}`);

      // Cancel timeout (explicit leave, not disconnect)
      const timeoutId = participantTimeouts.get(socket.id);
      if (timeoutId) {
        clearTimeout(timeoutId);
        participantTimeouts.delete(socket.id);
        console.log(`✅ Cancelled timeout for explicit leave`);
      }

      // Handle as permanent leave
      await handleLeaveStudio(socket, data.sessionId, io, true);
    });

    // Enhanced join handler with timeout cancellation
    socket.on('join-studio', async (data: JoinStudioData) => {
      const { studioId: sessionId, userId, userName, role } = data;

      console.log(`🎙️ ${userName} joining session: ${sessionId}`);

      try {
        // Check for existing participant (rejoin case)
        const existingParticipant = await Participant.findOne({
          sessionId,
          userId,
          status: { $in: ['disconnected', 'connected'] }
        });

        if (existingParticipant && existingParticipant.socketId) {
          // Cancel any pending timeout
          const oldTimeoutId = participantTimeouts.get(existingParticipant.socketId);
          if (oldTimeoutId) {
            clearTimeout(oldTimeoutId);
            participantTimeouts.delete(existingParticipant.socketId);
            console.log(`✅ Cancelled timeout - ${userName} is rejoining`);
          }
        }

        // ... rest of join logic (your existing code)
        socket.join(`studio:${sessionId}`);

        const participant = await SessionStateService.addParticipant(
          sessionId,
          userId,
          {
            name: userName,
            role,
            socketId: socket.id,
            deviceInfo: data.deviceInfo
          }
        );

        // Get and send existing participants
        const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
        // ... (your existing code)

      } catch (error) {
        console.error('❌ Error joining session:', error);
        socket.emit('join-error', { sessionId, error: 'Failed to join session' });
      }
    });

    // ... other handlers (leave-studio, mute, etc.)
  });
}

async function handleLeaveStudio(
  socket: Socket,
  sessionId: string,
  io: Server,
  isPermanent: boolean = false
): Promise<void> {
  try {
    const participant = await SessionStateService.getParticipantBySocket(socket.id);
    if (!participant) return;

    console.log(`👋 ${participant.name} leaving (permanent: ${isPermanent})`);

    // Update status
    await SessionStateService.updateParticipantStatus(
      participant._id.toString(),
      isPermanent ? 'left' : 'disconnected'
    );

    // Leave room
    socket.leave(`studio:${sessionId}`);

    // Notify others
    io.to(`studio:${sessionId}`).emit('participant-left', {
      socketId: socket.id,
      userId: participant.userId?.toString(),
      name: participant.name,
      isPermanent
    });

  } catch (error) {
    console.error('❌ Error handling leave:', error);
  }
}
```

---

## Testing Checklist

### Manual Testing Scenarios

1. **Normal Disconnect/Reconnect:**
   - [ ] Turn off WiFi for 5 seconds → Should show "Reconnecting"
   - [ ] Turn WiFi back on → Should auto-reconnect
   - [ ] Video/audio should resume automatically

2. **Timeout Scenario:**
   - [ ] Turn off WiFi for 65 seconds
   - [ ] Other participants should see "Reconnecting" for 60s
   - [ ] After 60s, participant should be removed
   - [ ] Participant should not be able to rejoin without approval

3. **Browser Close:**
   - [ ] Close browser tab
   - [ ] Other participants should see immediate removal (no reconnecting state)
   - [ ] Participant cannot rejoin without approval

4. **Page Refresh:**
   - [ ] Refresh page during session
   - [ ] Should immediately send leave signal
   - [ ] On reload, should check session state
   - [ ] Should be able to rejoin (status should be 'disconnected')

5. **Multiple Tab Scenario:**
   - [ ] Open same session in two tabs
   - [ ] Close one tab
   - [ ] Other tab should continue working

6. **Network Fluctuation:**
   - [ ] Toggle WiFi on/off repeatedly
   - [ ] Should handle multiple reconnection attempts
   - [ ] Should not create duplicate participants

---

## Performance Considerations

### Backend Optimizations

1. **Timeout Cleanup:**
```typescript
// Clean up orphaned timeouts on server restart
process.on('SIGTERM', () => {
  participantTimeouts.forEach((timeout) => clearTimeout(timeout));
  participantTimeouts.clear();
});
```

2. **Database Indexes:**
```typescript
// Ensure indexes exist for fast lookups
ParticipantSchema.index({ sessionId: 1, userId: 1, status: 1 });
ParticipantSchema.index({ socketId: 1 });
ParticipantSchema.index({ status: 1, disconnectedAt: 1 }); // For timeout cleanup
```

3. **Rate Limiting:**
```typescript
// Prevent reconnection spam
const reconnectRateLimit = new Map<string, number>();

socket.on('join-studio', async (data) => {
  const key = `${data.userId}:${data.studioId}`;
  const lastAttempt = reconnectRateLimit.get(key) || 0;

  if (Date.now() - lastAttempt < 5000) { // 5 second cooldown
    socket.emit('join-error', { error: 'Too many reconnection attempts' });
    return;
  }

  reconnectRateLimit.set(key, Date.now());
  // ... rest of join logic
});
```

### Frontend Optimizations

1. **Debounce State Updates:**
```typescript
// Avoid rapid UI updates during reconnection
const debouncedConnectionState = useMemo(
  () => debounce((state: ConnectionState) => setConnectionState(state), 500),
  []
);
```

2. **Memoize Participant Lists:**
```typescript
const sortedParticipants = useMemo(() => {
  return Array.from(participants.values())
    .sort((a, b) => {
      // Connected first, then reconnecting, then removed
      const stateOrder = { connected: 0, reconnecting: 1, removed: 2 };
      return stateOrder[a.connectionState] - stateOrder[b.connectionState];
    });
}, [participants]);
```

---

## Summary

### What You're Implementing

1. **Connection State Tracking**: Track local and remote participant connection states
2. **Reconnection Timeout**: 60-second window for reconnection, then permanent removal
3. **Browser Close Detection**: Use `pagehide` event + `sendBeacon` for cleanup
4. **Rejoin Logic**: Automatically allow rejoin for 'disconnected', require approval for 'left'

### Key Files to Modify

**Frontend:**
- `/Users/vipul/Desktop/Project/Opus/frontend/contexts/SocketContext.tsx` - Connection state
- `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx` - Participant states + pagehide
- `/Users/vipul/Desktop/Project/Opus/frontend/app/studio/[sessionId]/page.tsx` - Rejoin check
- Create new: `/Users/vipul/Desktop/Project/Opus/frontend/components/studio/ReconnectionBanner.tsx`

**Backend:**
- `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts` - Timeout logic + browser-close handler
- `/Users/vipul/Desktop/Project/Opus/backend/src/services/SessionStateService.ts` - Add `disconnectedAt` tracking (optional)

### Implementation Order

1. Phase 1: Frontend connection state tracking (SocketContext)
2. Phase 2: Frontend participant reconnection UI (ResilientStudioContext)
3. Phase 3: Backend timeout management (studioSignaling)
4. Phase 4: Browser close detection (pagehide + sendBeacon)
5. Phase 5: Rejoin flow enhancement (session state check)
6. Phase 6: UI components (banners, overlays)

### Testing Strategy

1. Unit test: Timeout logic
2. Integration test: Reconnection flow
3. E2E test: Full user journey (connect → disconnect → timeout → rejoin)
4. Load test: Multiple simultaneous reconnections

---

## Additional Resources

### Socket.IO Documentation
- [Connection State Recovery](https://socket.io/docs/v4/connection-state-recovery)
- [Handling Disconnections](https://socket.io/docs/v4/tutorial/handling-disconnections)
- [Client Options](https://socket.io/docs/v4/client-options/)

### Best Practices
- Use named functions for event handlers (easier to debug + cleanup)
- Always clean up event listeners in useEffect return
- Use refs for values needed in cleanup (avoid stale closures)
- Implement server-side health checks (ping/pong) as backup
- Log extensively during development (remove in production)

### Common Pitfalls
- ❌ Not cleaning up timeouts on rejoin → memory leaks
- ❌ Relying only on `beforeunload` → unreliable on mobile
- ❌ Not distinguishing disconnect reasons → wrong reconnection behavior
- ❌ Forgetting React Strict Mode → double cleanup issues
- ❌ Not handling multiple tabs → duplicate participants

---

**Good luck with implementation! Feel free to reference this guide at each phase.**
