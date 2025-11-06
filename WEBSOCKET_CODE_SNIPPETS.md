# WebSocket Connection Handling - Code Snippets

Quick copy-paste code snippets for implementing connection handling features.

---

## Table of Contents

1. [Frontend - Enhanced SocketContext](#frontend---enhanced-socketcontext)
2. [Frontend - Participant Connection Tracking](#frontend---participant-connection-tracking)
3. [Frontend - Browser Close Detection](#frontend---browser-close-detection)
4. [Frontend - Rejoin Check](#frontend---rejoin-check)
5. [Backend - Timeout Management](#backend---timeout-management)
6. [Backend - Browser Close Handler](#backend---browser-close-handler)
7. [Backend - REST Endpoint for Beacon](#backend---rest-endpoint-for-beacon)
8. [UI Components](#ui-components)

---

## Frontend - Enhanced SocketContext

Add to `/Users/vipul/Desktop/Project/Opus/frontend/contexts/SocketContext.tsx`:

### 1. Add Types and State

```typescript
type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'timeout';

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
  connectionState: ConnectionState;  // ADD THIS
  reconnectAttempt: number;          // ADD THIS
  // ... other existing fields
}
```

### 2. Initialize State

```typescript
export const SocketProvider: React.FC<SocketProviderProps> = ({ children }) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');  // ADD
  const [reconnectAttempt, setReconnectAttempt] = useState(0);  // ADD

  // ... rest of code
```

### 3. Configure Socket.IO Client

```typescript
useEffect(() => {
  setConnectionState('connecting');  // ADD

  const socketInstance = io(API_BASE_URL, {
    withCredentials: true,
    transports: ['websocket', 'polling'],

    // ADD THESE RECONNECTION SETTINGS
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    randomizationFactor: 0.5,
    timeout: 20000,
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  // ... event handlers below
```

### 4. Add Connection Event Handlers

```typescript
// REPLACE existing connect handler with this:
socketInstance.on('connect', () => {
  console.log('✅ Socket connected:', socketInstance.id);
  setIsConnected(true);
  setConnectionState('connected');
  setReconnectAttempt(0);
});

// REPLACE existing disconnect handler with this:
socketInstance.on('disconnect', (reason, details) => {
  console.log('❌ Socket disconnected:', reason, details);
  setIsConnected(false);

  // Distinguish between intentional and network disconnects
  if (reason === 'io server disconnect' || reason === 'io client disconnect') {
    // Intentional disconnect - won't auto-reconnect
    setConnectionState('disconnected');
  } else {
    // Network issue - will auto-reconnect
    setConnectionState('reconnecting');
  }
});

// ADD these new handlers:
socketInstance.on('connect_error', (error) => {
  console.error('❌ Socket connection error:', error);
  setIsConnected(false);
  setConnectionState('reconnecting');
});

socketInstance.on('reconnect_attempt', (attempt) => {
  console.log(`🔄 Reconnection attempt ${attempt}`);
  setReconnectAttempt(attempt);
});

socketInstance.on('reconnect', (attempt) => {
  console.log(`✅ Reconnected after ${attempt} attempts`);
  setIsConnected(true);
  setConnectionState('connected');
  setReconnectAttempt(0);
});

socketInstance.on('reconnect_error', (error) => {
  console.error('❌ Reconnection error:', error);
});

socketInstance.on('reconnect_failed', () => {
  console.error('❌ Reconnection failed - all attempts exhausted');
  setConnectionState('timeout');
});
```

### 5. Export New Values

```typescript
const value: SocketContextValue = {
  socket,
  isConnected,
  connectionState,      // ADD
  reconnectAttempt,     // ADD
  // ... other existing fields
};
```

---

## Frontend - Participant Connection Tracking

Add to `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx`:

### 1. Update Participant Interface

```typescript
export interface ResilientParticipant {
  // ... existing fields
  connectionState: 'connected' | 'reconnecting' | 'removed';  // ADD THIS
  disconnectedAt?: number;  // ADD THIS
}
```

### 2. Add Socket Event Handlers

Add inside the main `useEffect(() => { if (!socket) return; ... }, [socket, sessionId])`:

```typescript
// ADD: Handle participant reconnecting
const handleParticipantReconnecting = (data: {
  socketId: string;
  userId: string;
  name: string;
  disconnectedAt: number;
}) => {
  console.log(`🔄 [ResilientStudio] ${data.name} is reconnecting...`);

  setParticipants((prev) => {
    const updated = new Map(prev);
    const participant = updated.get(data.socketId);

    if (participant) {
      updated.set(data.socketId, {
        ...participant,
        connectionState: 'reconnecting',
        disconnectedAt: data.disconnectedAt,
      });
    }

    return updated;
  });
};

// ADD: Handle participant timeout
const handleParticipantTimeout = (data: {
  socketId: string;
  userId: string;
  name: string;
}) => {
  console.log(`⏱️ [ResilientStudio] ${data.name} timed out - removing`);

  // Remove from participants
  setParticipants((prev) => {
    const updated = new Map(prev);
    updated.delete(data.socketId);
    return updated;
  });

  // Stop their players
  const cameraKey = `${data.socketId}_camera`;
  const mediaKey = `${data.socketId}_media`;

  const cameraPlayer = playerManagersRef.current.get(cameraKey);
  if (cameraPlayer) {
    cameraPlayer.stopPlaying();
    playerManagersRef.current.delete(cameraKey);
  }

  const mediaPlayer = playerManagersRef.current.get(mediaKey);
  if (mediaPlayer) {
    mediaPlayer.stopPlaying();
    playerManagersRef.current.delete(mediaKey);
  }
};

// REGISTER THESE HANDLERS (add to existing socket.on registrations):
socket.on('participant-reconnecting', handleParticipantReconnecting);
socket.on('participant-timeout', handleParticipantTimeout);

// CLEANUP (add to return function):
return () => {
  // ... existing cleanup
  socket.off('participant-reconnecting', handleParticipantReconnecting);
  socket.off('participant-timeout', handleParticipantTimeout);
};
```

### 3. Update Existing Participant Creation

Find where you create `ResilientParticipant` objects and add default connection state:

```typescript
const participant: ResilientParticipant = {
  // ... existing fields
  connectionState: 'connected',  // ADD THIS
  disconnectedAt: undefined,     // ADD THIS
};
```

---

## Frontend - Browser Close Detection

Add to `/Users/vipul/Desktop/Project/Opus/frontend/contexts/ResilientStudioContext.tsx`:

### Add useEffect for Page Lifecycle

Add this new useEffect (separate from existing ones):

```typescript
/**
 * Browser close/refresh detection
 */
useEffect(() => {
  if (!socket || !sessionId) return;

  const handlePageHide = (event: PageTransitionEvent) => {
    // Only handle if page is being discarded (not entering bfcache)
    if (!event.persisted && socket.connected) {
      console.log('🚪 [ResilientStudio] Page closing - sending explicit leave');

      // Send explicit leave signal via Socket.IO
      socket.emit('browser-close', { sessionId });

      // Also use sendBeacon as backup (more reliable)
      if (navigator.sendBeacon && currentUserIdRef.current) {
        const data = JSON.stringify({
          socketId: socket.id,
          sessionId,
          userId: currentUserIdRef.current,
        });

        const beaconSent = navigator.sendBeacon(
          `${process.env.NEXT_PUBLIC_API_URL}/api/studio/leave`,
          new Blob([data], { type: 'application/json' })
        );

        console.log('📡 [ResilientStudio] sendBeacon sent:', beaconSent);
      }

      // Disconnect socket
      socket.disconnect();
    }
  };

  // Use pagehide (more reliable than beforeunload/unload)
  // Fallback to unload for older browsers
  const eventType = 'onpagehide' in window ? 'pagehide' : 'unload';

  window.addEventListener(eventType, handlePageHide as any);

  return () => {
    window.removeEventListener(eventType, handlePageHide as any);
  };
}, [socket, sessionId]);
```

---

## Frontend - Rejoin Check

Add to `/Users/vipul/Desktop/Project/Opus/frontend/app/studio/[sessionId]/page.tsx`:

### Add Session State Check Before Join

```typescript
// ADD this useEffect (or modify existing join logic)
useEffect(() => {
  const checkAndJoin = async () => {
    if (!socket || !sessionId || !userId) {
      console.log('⚠️ [Studio] Missing socket, sessionId, or userId');
      return;
    }

    console.log('🔍 [Studio] Checking if can rejoin session...');

    // Request session state from server
    socket.emit('check-session-state', { sessionId, userId });

    // Wait for response
    const handleSessionState = (response: {
      sessionId: string;
      state: { status: string; startedAt?: Date; endedAt?: Date };
      canRejoin: boolean;
      reason?: string;
      participant?: any;
    }) => {
      console.log('📊 [Studio] Session state response:', response);

      if (!response.canRejoin) {
        console.log(`❌ [Studio] Cannot rejoin: ${response.reason}`);

        if (response.reason === 'Session has ended') {
          toast.error('This session has ended');
          router.push('/dashboard');
        } else if (response.reason === 'You left the session') {
          toast.error('You left this session. Please request approval to rejoin.');
          router.push(`/studio/setup/${sessionId}`);
        } else {
          toast.error(response.reason || 'Cannot join session');
          router.push('/dashboard');
        }
      } else {
        console.log('✅ [Studio] Can join/rejoin session');

        // Check if rejoining after disconnect
        if (response.participant?.status === 'disconnected') {
          console.log('🔄 [Studio] Rejoining after disconnect...');
          toast.info('Reconnecting to session...');
        }

        // Proceed with join
        joinSession(sessionId, userId, userName, role);
      }
    };

    socket.once('session-state', handleSessionState);

    // Cleanup on unmount
    return () => {
      socket.off('session-state', handleSessionState);
    };
  };

  checkAndJoin();
}, [socket, sessionId, userId, userName, role, router, joinSession]);
```

---

## Backend - Timeout Management

Add to `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts`:

### 1. Add Timeout Tracking (Top of File)

```typescript
import { Server, Socket } from 'socket.io';
import SessionStateService from '../services/SessionStateService';
import Participant from '../models/Participant';

// ADD THIS: Track disconnection timeouts
const participantTimeouts = new Map<string, NodeJS.Timeout>();
const RECONNECTION_TIMEOUT = 60000; // 60 seconds

export function initializeStudioSignaling(io: Server) {
  // ... rest of code
```

### 2. Enhanced Disconnect Handler

REPLACE existing `socket.on('disconnect', ...)` with:

```typescript
socket.on('disconnect', async (reason) => {
  console.log(`🔌 [Studio] Client disconnected: ${socket.id}, reason: ${reason}`);

  try {
    // Remove from pending join requests (if any)
    pendingJoinRequests.forEach(async (requests, sessionId) => {
      const index = requests.findIndex(r => r.socketId === socket.id);
      if (index !== -1) {
        const request = requests[index];
        console.log(`🧹 [Studio] Removing pending request from ${request.userName}`);
        requests.splice(index, 1);

        // Notify host
        const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
        const host = activeParticipants.find(p => p.role === 'host' && p.socketId);
        if (host?.socketId) {
          io.to(host.socketId).emit('join-request-removed', { socketId: socket.id });
        }
      }
    });

    // Get participant before they're removed
    const participant = await SessionStateService.getParticipantBySocket(socket.id);

    if (!participant) {
      console.log('⚠️ [Studio] No participant found for disconnected socket');
      return;
    }

    const sessionId = participant.sessionId.toString();
    const participantId = participant._id.toString();
    const userId = participant.userId?.toString();

    console.log(`🔌 [Studio] Participant disconnected:`, {
      name: participant.name,
      userId,
      sessionId,
      role: participant.role,
    });

    // Start reconnection timeout
    const timeoutId = setTimeout(async () => {
      console.log(`⏱️ [Studio] Reconnection timeout expired for ${participant.name}`);

      try {
        // Check if they reconnected with a new socketId
        const current = await SessionStateService.getParticipant(sessionId, userId!);

        if (current && current.status === 'connected') {
          console.log(`✅ [Studio] ${participant.name} already reconnected`);
          return;
        }

        // Mark as permanently left
        await SessionStateService.updateParticipantStatus(participantId, 'left');

        // Notify session
        io.to(`studio:${sessionId}`).emit('participant-timeout', {
          socketId: socket.id,
          userId,
          name: participant.name,
        });

        console.log(`✅ [Studio] Removed ${participant.name} after timeout`);
      } catch (error) {
        console.error('❌ [Studio] Error handling timeout:', error);
      } finally {
        participantTimeouts.delete(socket.id);
      }
    }, RECONNECTION_TIMEOUT);

    // Store timeout ID
    participantTimeouts.set(socket.id, timeoutId);
    console.log(`⏰ [Studio] Started ${RECONNECTION_TIMEOUT / 1000}s timeout for ${participant.name}`);

    // Mark as disconnected (can rejoin within timeout)
    await SessionStateService.handleDisconnect(socket.id);

    // Clean up socket mapping
    socketToParticipant.delete(socket.id);

    // Notify others: reconnecting state
    io.to(`studio:${sessionId}`).emit('participant-reconnecting', {
      socketId: socket.id,
      userId,
      name: participant.name,
      disconnectedAt: Date.now(),
    });

    console.log(`📢 [Studio] Notified session about ${participant.name} reconnecting`);
  } catch (error) {
    console.error('❌ [Studio] Error handling disconnect:', error);
  }
});
```

### 3. Update Join Handler to Cancel Timeout

FIND the existing `socket.on('join-studio', ...)` and ADD this near the beginning:

```typescript
socket.on('join-studio', async (data: JoinStudioData) => {
  const { studioId: sessionId, userId, userName, role, email, deviceInfo } = data;

  console.log(`🎙️ [Studio] ${userName} (${role}) joining session: ${sessionId}`);

  try {
    // ADD THIS: Check for existing participant (rejoin case)
    const existingParticipant = await Participant.findOne({
      sessionId,
      userId,
      status: { $in: ['disconnected', 'connected'] },
    });

    if (existingParticipant && existingParticipant.socketId) {
      // Cancel any pending timeout
      const oldSocketId = existingParticipant.socketId;
      const oldTimeoutId = participantTimeouts.get(oldSocketId);

      if (oldTimeoutId) {
        clearTimeout(oldTimeoutId);
        participantTimeouts.delete(oldSocketId);
        console.log(`✅ [Studio] Cancelled timeout - ${userName} is rejoining`);
      }
    }

    // ... rest of existing join logic
```

### 4. Add Cleanup on Server Shutdown

Add at the END of the file (outside the io.on('connection') block):

```typescript
// Clean up timeouts on server shutdown
process.on('SIGTERM', () => {
  console.log('🧹 [Studio] Cleaning up timeouts on shutdown');
  participantTimeouts.forEach((timeout) => clearTimeout(timeout));
  participantTimeouts.clear();
});

process.on('SIGINT', () => {
  console.log('🧹 [Studio] Cleaning up timeouts on shutdown');
  participantTimeouts.forEach((timeout) => clearTimeout(timeout));
  participantTimeouts.clear();
  process.exit(0);
});
```

---

## Backend - Browser Close Handler

Add to `/Users/vipul/Desktop/Project/Opus/backend/src/socket/studioSignaling.ts`:

### Add Event Handler (inside io.on('connection') block)

```typescript
// ADD THIS: Browser close detection (explicit leave)
socket.on('browser-close', async (data: { sessionId: string }) => {
  console.log(`🚪 [Studio] Browser close detected for ${socket.id}`);

  try {
    // Cancel timeout (this is explicit leave, not disconnect)
    const timeoutId = participantTimeouts.get(socket.id);
    if (timeoutId) {
      clearTimeout(timeoutId);
      participantTimeouts.delete(socket.id);
      console.log(`✅ [Studio] Cancelled timeout for explicit browser close`);
    }

    // Handle as permanent leave
    await handleLeaveStudio(socket, data.sessionId, io, true);
  } catch (error) {
    console.error('❌ [Studio] Error handling browser close:', error);
  }
});
```

---

## Backend - REST Endpoint for Beacon

Create new file or add to `/Users/vipul/Desktop/Project/Opus/backend/src/routes/studioRoutes.ts`:

```typescript
import { Router, Request, Response } from 'express';
import Participant from '../models/Participant';
import { getIO } from '../services/socketService';

const router = Router();

// Endpoint for sendBeacon (browser close)
router.post('/leave', async (req: Request, res: Response) => {
  try {
    const { socketId, sessionId, userId } = req.body;

    console.log(`📡 [Studio API] Leave request via beacon:`, {
      socketId,
      sessionId,
      userId,
    });

    // Find participant
    const participant = await Participant.findOne({
      sessionId,
      userId,
      socketId,
    });

    if (!participant) {
      console.log('⚠️ [Studio API] Participant not found');
      return res.status(404).json({ error: 'Participant not found' });
    }

    // Mark as left
    participant.status = 'left';
    participant.leftAt = new Date();
    participant.socketId = undefined;
    await participant.save();

    // Notify via Socket.IO
    const io = getIO();
    io.to(`studio:${sessionId}`).emit('participant-left', {
      socketId,
      userId,
      name: participant.name,
      isPermanent: true,
      reason: 'browser_close',
    });

    console.log(`✅ [Studio API] Processed leave for ${participant.name}`);

    res.status(200).json({ success: true });
  } catch (error) {
    console.error('❌ [Studio API] Error processing leave:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
```

Then register in your main server file:

```typescript
// In backend/src/server.ts
import studioRoutes from './routes/studioRoutes';

app.use('/api/studio', studioRoutes);
```

---

## UI Components

### 1. Reconnection Banner Component

Create `/Users/vipul/Desktop/Project/Opus/frontend/components/studio/ReconnectionBanner.tsx`:

```typescript
'use client';

import React from 'react';
import { Loader2, WifiOff } from 'lucide-react';

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'timeout';

interface ReconnectionBannerProps {
  connectionState: ConnectionState;
  reconnectAttempt: number;
}

export const ReconnectionBanner: React.FC<ReconnectionBannerProps> = ({
  connectionState,
  reconnectAttempt,
}) => {
  if (connectionState === 'connected') return null;

  return (
    <div
      className={`
        fixed top-0 left-0 right-0 z-50 px-4 py-2 text-white text-center
        ${connectionState === 'reconnecting' ? 'bg-yellow-500' : 'bg-red-500'}
      `}
    >
      {connectionState === 'connecting' && (
        <div className="flex items-center justify-center gap-2">
          <Loader2 className="animate-spin" size={16} />
          <span>Connecting...</span>
        </div>
      )}

      {connectionState === 'reconnecting' && (
        <div className="flex items-center justify-center gap-2">
          <Loader2 className="animate-spin" size={16} />
          <span>
            Reconnecting... (Attempt {reconnectAttempt})
          </span>
        </div>
      )}

      {connectionState === 'timeout' && (
        <div className="flex items-center justify-center gap-2">
          <WifiOff size={16} />
          <span>Connection lost. Please refresh the page.</span>
        </div>
      )}

      {connectionState === 'disconnected' && (
        <div className="flex items-center justify-center gap-2">
          <WifiOff size={16} />
          <span>Disconnected from session</span>
        </div>
      )}
    </div>
  );
};
```

### 2. Use Banner in Studio Page

In `/Users/vipul/Desktop/Project/Opus/frontend/app/studio/[sessionId]/page.tsx`:

```typescript
import { ReconnectionBanner } from '@/components/studio/ReconnectionBanner';
import { useSocket } from '@/contexts/SocketContext';

export default function StudioPage() {
  const { connectionState, reconnectAttempt } = useSocket();

  return (
    <div className="relative min-h-screen">
      {/* Connection Status Banner */}
      <ReconnectionBanner
        connectionState={connectionState}
        reconnectAttempt={reconnectAttempt}
      />

      {/* Rest of your studio UI */}
      {/* ... */}
    </div>
  );
}
```

### 3. Video Player Reconnecting Overlay

Update `/Users/vipul/Desktop/Project/Opus/frontend/components/studio/VideoPlayer.tsx`:

```typescript
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

interface VideoPlayerProps {
  participant: ResilientParticipant;
  // ... other props
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({ participant }) => {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Update elapsed time every second
  useEffect(() => {
    if (participant.connectionState !== 'reconnecting' || !participant.disconnectedAt) {
      setElapsedSeconds(0);
      return;
    }

    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - participant.disconnectedAt!) / 1000);
      setElapsedSeconds(elapsed);
    }, 1000);

    return () => clearInterval(interval);
  }, [participant.connectionState, participant.disconnectedAt]);

  return (
    <div className="relative w-full h-full bg-black">
      {/* Video element */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.participantId === localParticipantId}
        className="w-full h-full object-cover"
      />

      {/* Reconnecting Overlay */}
      {participant.connectionState === 'reconnecting' && (
        <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center">
          <Loader2 className="animate-spin text-white mb-2" size={32} />
          <p className="text-white text-lg font-medium">
            {participant.userName} is reconnecting...
          </p>
          <p className="text-gray-300 text-sm mt-1">
            {elapsedSeconds}s / 60s
          </p>
          {elapsedSeconds > 45 && (
            <p className="text-yellow-400 text-xs mt-2">
              Removing in {60 - elapsedSeconds} seconds...
            </p>
          )}
        </div>
      )}

      {/* Camera Off Overlay */}
      {!participant.isCameraOn && participant.connectionState !== 'reconnecting' && (
        <div className="absolute inset-0 bg-gray-800 flex items-center justify-center">
          <VideoOff className="text-gray-400" size={48} />
        </div>
      )}
    </div>
  );
};
```

---

## Environment Variables

Add to `.env.local` (frontend):

```bash
NEXT_PUBLIC_API_URL=http://localhost:8000
```

Add to `.env` (backend):

```bash
FRONTEND_URL=http://localhost:3000
```

---

## Testing Snippets

### Manual Testing Script

```javascript
// Run in browser console during session

// Test disconnect
console.log('Testing disconnect...');
socket.disconnect();

// Wait 5 seconds and reconnect
setTimeout(() => {
  console.log('Reconnecting...');
  socket.connect();
}, 5000);

// Test timeout (don't reconnect for 65 seconds)
console.log('Testing timeout - disconnect and wait 65s');
socket.disconnect();
// Do NOT reconnect - wait for timeout

// Test browser close
console.log('Testing browser close event');
window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
```

---

**These snippets are ready to copy-paste. Follow the implementation checklist and use these snippets for each phase.**
