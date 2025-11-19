import { Server, Socket } from 'socket.io';
import SessionStateService from '../services/SessionStateService';
import Participant from '../models/Participant';
import ChatMessage from '../models/ChatMessage';
import Session from '../models/Session';
import mongoose from 'mongoose';
import { fetchLinkPreview, extractUrls } from '../services/linkPreviewService';

// Types for WebRTC signaling
interface JoinStudioData {
  studioId: string;
  userId: string;
  userName: string;
  role: 'host' | 'producer' | 'guest';
  email?: string;
  deviceInfo?: {
    cameraId?: string;
    micId?: string;
    browser?: string;
    os?: string;
    userAgent?: string;
  };
  // Media state for rejoin sync
  isMicOn?: boolean;
  isCameraOn?: boolean;
  isScreenSharing?: boolean;
}

interface SignalData {
  to: string;
  from: string;
  signal: any; // WebRTC signal (offer/answer/ice-candidate)
  type: 'offer' | 'answer' | 'ice-candidate';
}

interface ParticipantInfo {
  socketId: string;
  userId: string;
  userName: string;
  role: 'host' | 'producer' | 'guest';
  isCameraOn: boolean;
  isMicOn: boolean;
  joinedAt: number;
}

// Temporary in-memory cache for socket routing (cleared on server restart)
// This is needed for quick socket ID lookups, but all persistent state is in DB
const socketToParticipant = new Map<string, string>(); // socketId -> participantId

// Store pending join requests (waiting for host approval)
// These are ephemeral - on page reload, users re-request approval
const pendingJoinRequests = new Map<string, Array<{
  socketId: string;
  userId: string;
  userName: string;
  role: 'guest' | 'producer';
  timestamp: number;
}>>();

// Track disconnection timeouts (20 seconds to reconnect)
const disconnectTimeouts = new Map<string, {
  participantId: string;
  socketId: string;
  timeoutId: NodeJS.Timeout;
}>(); // socketId -> { participantId, socketId, timeoutId }
const RECONNECTION_TIMEOUT = 20000; // 20 seconds

export function initializeStudioSignaling(io: Server) {
  io.on('connection', (socket: Socket) => {
    console.log(`🎙️ [Studio] Client connected: ${socket.id}`);

    // Check session state and rejoin eligibility
    socket.on('check-session-state', async (data: { sessionId: string; userId: string }) => {
      const { sessionId, userId } = data;

      try {
        // Check if session exists
        const { session } = await SessionStateService.getSessionWithParticipants(sessionId);

        // Check if user can rejoin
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
        console.error(`❌ [Studio] Error checking session state:`, error);
        socket.emit('session-state', {
          sessionId,
          state: { status: 'scheduled' },
          canRejoin: true,
        });
      }
    });

    // Host starts the session
    socket.on('start-session', async (sessionId: string) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);

        if (!participant || participant.role !== 'host') {
          console.log(`⚠️ [Studio] Unauthorized session start by ${socket.id}`);
          return;
        }

        await SessionStateService.updateSessionStatus(sessionId, 'active');

        console.log(`▶️ [Studio] Session started: ${sessionId}`);
        io.to(`studio:${sessionId}`).emit('session-started', { sessionId });
      } catch (error) {
        console.error(`❌ [Studio] Error starting session:`, error);
      }
    });

    // Host ends the session
    socket.on('end-session', async (sessionId: string) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);

        if (!participant || participant.role !== 'host') {
          console.log(`⚠️ [Studio] Unauthorized session end by ${socket.id}`);
          return;
        }

        await SessionStateService.updateSessionStatus(sessionId, 'ended');

        console.log(`⏹️ [Studio] Session ended: ${sessionId}`);
        io.to(`studio:${sessionId}`).emit('session-ended', { sessionId });

        // Mark all participants as left
        const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
        for (const p of activeParticipants) {
          await SessionStateService.updateParticipantStatus((p._id as any).toString(), 'left');
        }

        // Clean up pending requests
        pendingJoinRequests.delete(sessionId);
      } catch (error) {
        console.error(`❌ [Studio] Error ending session:`, error);
      }
    });

    // ✅ NEW: Host starts recording for all participants
    socket.on('start-recording', async (data: {
      sessionId: string;
      recordingId: string;
      recommendedQuality: {
        videoQuality: string;
        audioQuality: string;
      };
    }) => {
      const { sessionId, recordingId, recommendedQuality } = data;

      try {
        // Verify host permission
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') {
          console.warn(`⚠️ [Recording] Unauthorized recording start attempt by ${socket.id}`);
          return;
        }

        // Update session in MongoDB
        const session = await Session.findById(sessionId);
        if (!session) {
          console.error(`❌ [Recording] Session not found: ${sessionId}`);
          return;
        }

        // ✅ CRITICAL: Check if already recording (race condition protection)
        if (session.recordingActive) {
          console.warn(`⚠️ [Recording] Session ${sessionId} is already recording, ignoring duplicate start`);
          // Send acknowledgment to requester that recording is already active
          socket.emit('recording-already-active', {
            sessionId,
            recordingStartTime: session.recordingStartTime?.getTime()
          });
          return;
        }

        session.recordingActive = true;
        session.recordingStartTime = new Date();
        session.activeRecordingId = recordingId; // ✅ FIX #14: Save for late joiners
        session.recordingQuality = recommendedQuality; // ✅ FIX #14: Save for late joiners
        await session.save();

        // Broadcast to all participants in the session
        const broadcastData = {
          sessionId,
          recordingStartTime: session.recordingStartTime.getTime(),
          sessionStartTime: session.startedAt?.getTime() || session.recordingStartTime.getTime(),
          recommendedQuality,
          recordingId,
        };

        io.to(`studio:${sessionId}`).emit('recording-started', broadcastData);

        console.log(`🔴 [Recording] Started for session ${sessionId} by ${participant.name}:`, {
          recordingStartTime: broadcastData.recordingStartTime,
          sessionStartTime: broadcastData.sessionStartTime,
          participantsNotified: (await io.in(`studio:${sessionId}`).fetchSockets()).length,
        });
      } catch (error) {
        console.error(`❌ [Recording] Error starting recording:`, error);
      }
    });

    // ✅ NEW: Host stops recording for all participants
    socket.on('stop-recording', async (data: {
      sessionId: string;
      recordingId: string;
    }) => {
      const { sessionId, recordingId } = data;

      try {
        // Verify host permission
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') {
          console.warn(`⚠️ [Recording] Unauthorized recording stop attempt by ${socket.id}`);
          return;
        }

        // Update session in MongoDB
        const session = await Session.findById(sessionId);
        if (!session) {
          console.error(`❌ [Recording] Session not found: ${sessionId}`);
          return;
        }

        session.recordingActive = false;
        session.recordingEndTime = new Date();
        session.activeRecordingId = undefined; // ✅ FIX #14: Clear on stop
        session.recordingQuality = undefined; // ✅ FIX #14: Clear on stop
        await session.save();

        // Broadcast to all participants in the session
        const broadcastData = {
          sessionId,
          recordingEndTime: session.recordingEndTime.getTime(),
          recordingId,
        };

        io.to(`studio:${sessionId}`).emit('recording-stopped', broadcastData);

        console.log(`⏹️ [Recording] Stopped for session ${sessionId} by ${participant.name}:`, {
          recordingEndTime: broadcastData.recordingEndTime,
          participantsNotified: (await io.in(`studio:${sessionId}`).fetchSockets()).length,
        });
      } catch (error) {
        console.error(`❌ [Recording] Error stopping recording:`, error);
      }
    });

    // ✅ FIX #2: Query recording state (for socket reconnect)
    socket.on('query-recording-state', async (data: { sessionId: string }) => {
      const { sessionId } = data;

      console.log(`🎥 [Recording] Query recording state for session: ${sessionId}`);

      try {
        const session = await Session.findById(sessionId);

        if (!session) {
          console.warn(`⚠️  [Recording] Session not found: ${sessionId}`);
          return;
        }

        // Send recording-state-sync event with current state
        socket.emit('recording-state-sync', {
          sessionId,
          recordingInProgress: session.recordingActive || false,
          recordingStartTime: session.recordingStartTime?.getTime() || null,
          sessionStartTime: session.startedAt?.getTime() || Date.now(),
          recordingId: session.recordingActive ? session.activeRecordingId : null, // ✅ FIX #14 (Scenario 3): Use saved recordingId
          participantJoinTime: Date.now(),
          recommendedQuality: session.recordingQuality || {
            videoQuality: '1080p' as const,
            audioQuality: 'high' as const,
          },
        });

        console.log(`✅ [Recording] Sent recording state sync:`, {
          sessionId,
          recordingActive: session.recordingActive,
        });
      } catch (error) {
        console.error(`❌ [Recording] Error querying recording state:`, error);
      }
    });

    // Request to join studio (for non-hosts)
    socket.on('request-join-studio', async (data: {
      sessionId: string;
      userId: string;
      userName: string;
      role: 'guest' | 'producer';
    }) => {
      const { sessionId, userId, userName, role } = data;

      console.log(`🚪 [Studio] ${userName} requesting to join session: ${sessionId}`);

      try {
        // Check if user was EVER approved before (including those who left)
        // Query without status filter to find any participant that was previously approved
        const existingParticipant = await Participant.findOne({
          sessionId,
          userId,
          approvedAt: { $exists: true }, // Only auto-approve if they were approved before
        });

        if (existingParticipant) {
          console.log(`✅ [Studio] ${userName} was previously approved (status: ${existingParticipant.status}) - auto-approving rejoin`);
          socket.emit('join-approved', { sessionId });
          return;
        }

        // Get session state from database
        const { session } = await SessionStateService.getSessionWithParticipants(sessionId);
        const isSessionActive = session.status === 'active' || session.status === 'waiting';

        // Get or create pending requests array
        if (!pendingJoinRequests.has(sessionId)) {
          pendingJoinRequests.set(sessionId, []);
        }
        const requests = pendingJoinRequests.get(sessionId)!;

        // Remove any existing request from this user (prevent duplicates on refresh)
        const existingIndex = requests.findIndex(r => r.userId === userId);
        if (existingIndex !== -1) {
          const oldRequest = requests[existingIndex];
          console.log(`🧹 [Studio] Removing duplicate request from ${userName} (old socketId: ${oldRequest.socketId})`);
          requests.splice(existingIndex, 1);

          // Notify host to remove old request
          const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
          const host = activeParticipants.find(p => p.role === 'host' && p.socketId);
          if (host && host.socketId) {
            io.to(host.socketId).emit('join-request-removed', { socketId: oldRequest.socketId });
          }
        }

        // Add new request to pending
        requests.push({
          socketId: socket.id,
          userId,
          userName,
          role,
          timestamp: Date.now(),
        });

        // Send current session state to the requester
        socket.emit('session-state', {
          sessionId,
          state: {
            status: session.status,
            startedAt: session.startedAt,
            endedAt: session.endedAt,
          },
          isSessionActive
        });

        // Notify the host about the join request (if session is active)
        if (isSessionActive) {
          const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
          const host = activeParticipants.find(p => p.role === 'host' && p.socketId);
          if (host && host.socketId) {
            io.to(host.socketId).emit('join-request', {
              socketId: socket.id,
              userId,
              userName,
              role,
            });
            console.log(`📤 [Studio] Sent join request to host: ${host.socketId}`);
          }
        }
      } catch (error) {
        console.error(`❌ [Studio] Error handling join request:`, error);
        socket.emit('join-rejected', { sessionId, reason: 'Session error' });
      }
    });

    // Host approves join request
    socket.on('approve-join-request', async ({ sessionId, socketId }: {
      sessionId: string;
      socketId: string;
    }) => {
      console.log(`✅ [Studio] Host approved join request from ${socketId}`);

      try {
        // Verify the requester is the host
        const host = await SessionStateService.getParticipantBySocket(socket.id);
        if (!host || host.role !== 'host') {
          console.log(`⚠️ [Studio] Unauthorized approval attempt by ${socket.id}`);
          return;
        }

        // Find the pending request
        const requests = pendingJoinRequests.get(sessionId);
        const requestIndex = requests?.findIndex(r => r.socketId === socketId);

        if (requestIndex === undefined || requestIndex === -1) {
          console.log(`⚠️ [Studio] No pending request found for ${socketId}`);
          return;
        }

        const request = requests![requestIndex];
        requests!.splice(requestIndex, 1);

        console.log(`✅ [Studio] Approved ${request.userName} (${request.userId}) for session ${sessionId}`);

        // Pre-create or update participant in database with 'connected' status
        // This sets approvedAt for future auto-approval
        let participant = await Participant.findOne({
          sessionId,
          userId: request.userId,
          status: { $ne: 'left' },
        });

        if (participant) {
          // Update existing participant
          participant.status = 'connected';
          participant.approvedAt = new Date();
          await participant.save();
          console.log(`✅ [Studio] Updated ${request.userName} status to 'connected' with approvedAt`);
        } else {
          // Create new participant record (they'll update socketId when they join)
          participant = await Participant.create({
            sessionId,
            userId: request.userId,
            name: request.userName,
            role: request.role,
            status: 'connected',
            approvedAt: new Date(),
            joinedAt: new Date(),
            isCameraOn: true,
            isMicOn: true,
            isScreenSharing: false,
            isHandRaised: false,
            connectionQuality: 'good',
            permissions: {
              canShareScreen: true,
              canChat: true,
              canUnmuteSelf: true,
              canEnableVideo: true,
            },
          });
          console.log(`✅ [Studio] Created ${request.userName} participant record with 'connected' status and approvedAt`);
        }

        // Notify the guest that they're approved
        io.to(socketId).emit('join-approved', { sessionId });
        console.log(`✅ [Studio] Sent approval to ${socketId}`);
      } catch (error) {
        console.error(`❌ [Studio] Error approving join request:`, error);
      }
    });

    // Host rejects join request
    socket.on('reject-join-request', async ({ sessionId, socketId }: {
      sessionId: string;
      socketId: string;
    }) => {
      console.log(`❌ [Studio] Host rejected join request from ${socketId}`);

      try {
        // Verify the requester is the host
        const host = await SessionStateService.getParticipantBySocket(socket.id);
        if (!host || host.role !== 'host') {
          console.log(`⚠️ [Studio] Unauthorized rejection attempt by ${socket.id}`);
          return;
        }

        // Remove from pending requests
        const requests = pendingJoinRequests.get(sessionId);
        const requestIndex = requests?.findIndex(r => r.socketId === socketId);
        if (requestIndex !== undefined && requestIndex !== -1) {
          requests!.splice(requestIndex, 1);
        }

        // Notify the guest that they're rejected
        io.to(socketId).emit('join-rejected', { sessionId });
        console.log(`❌ [Studio] Sent rejection to ${socketId}`);
      } catch (error) {
        console.error(`❌ [Studio] Error rejecting join request:`, error);
      }
    });

    // Join studio room (after approval or for hosts)
    // This is the KEY handler for rejoin functionality!
    socket.on('join-studio', async (data: JoinStudioData) => {
      const { studioId: sessionId, userId, userName, role, email, deviceInfo } = data;

      console.log(`🎙️ [Studio] ${userName} (${role}) joining session: ${sessionId}`);

      try {
        // Check if this user had a pending reconnection timeout and cancel it
        // Use participantId from the map to find the right timeout
        let timeoutCancelled = false;
        for (const [oldSocketId, timeout] of disconnectTimeouts.entries()) {
          if (timeout.participantId) {
            const oldParticipant = await Participant.findById(timeout.participantId);
            if (oldParticipant && oldParticipant.userId?.toString() === userId) {
              clearTimeout(timeout.timeoutId);
              disconnectTimeouts.delete(oldSocketId);
              console.log(`✅ [Studio] Cancelled reconnection timeout for ${userName} (participantId: ${timeout.participantId}, old socket: ${oldSocketId}, new socket: ${socket.id})`);
              timeoutCancelled = true;
              break;
            }
          }
        }

        // FIX #16: Log if no timeout was found to cancel (debugging aid)
        if (!timeoutCancelled) {
          console.log(`ℹ️ [Studio] No pending timeout found for ${userName} (userId: ${userId}) - this is normal for new joins`);
        }

        // Join the socket.io room
        socket.join(`studio:${sessionId}`);

        // Add or update participant in database (handles both new join and rejoin)
        const participant = await SessionStateService.addParticipant(
          sessionId,
          userId,
          {
            name: userName,
            email,
            role,
            socketId: socket.id,
            deviceInfo,
            // Pass media state for rejoin synchronization
            isMicOn: data.isMicOn,
            isCameraOn: data.isCameraOn,
            isScreenSharing: data.isScreenSharing,
          }
        );

        console.log(`✅ [Studio] Participant ${(participant._id as any).toString()} added/updated in database`);

        // Store socket -> participant mapping for quick lookups
        socketToParticipant.set(socket.id, (participant._id as any).toString());

        // If host is joining, automatically start the session
        if (role === 'host') {
          // Clean up any stale participant records (participants with 'connected' status but no active socket)
          const allParticipants = await SessionStateService.getActiveParticipants(sessionId);
          const connectedSockets = await io.in(`studio:${sessionId}`).fetchSockets();
          const connectedSocketIds = new Set(connectedSockets.map(s => s.id));

          for (const p of allParticipants) {
            if (p.socketId && !connectedSocketIds.has(p.socketId)) {
              console.log(`🧹 [Studio] Cleaning up stale participant:`, {
                userId: p.userId?.toString(),
                name: p.name,
                oldSocketId: p.socketId,
              });
              await SessionStateService.updateParticipantStatus((p._id as any).toString(), 'left');
            }
          }

          await SessionStateService.updateSessionStatus(sessionId, 'active');
          console.log(`▶️ [Studio] Session auto-started by host joining: ${sessionId}`);

          // Notify any waiting guests that session has started
          io.to(`studio:${sessionId}`).emit('session-started', { sessionId });

          // Send all pending join requests to the newly connected host
          const pendingRequests = pendingJoinRequests.get(sessionId);
          if (pendingRequests && pendingRequests.length > 0) {
            console.log(`📤 [Studio] Sending ${pendingRequests.length} pending join request(s) to host`);
            pendingRequests.forEach(request => {
              socket.emit('join-request', {
                socketId: request.socketId,
                userId: request.userId,
                userName: request.userName,
                role: request.role,
              });
              console.log(`📤 [Studio] Sent pending join request from ${request.userName} to host`);
            });
          }
        }

        // Get all active participants from database
        const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);

        console.log(`🔍 [Studio] Raw active participants from DB:`, activeParticipants.map(p => ({
          name: p.name,
          socketId: p.socketId,
          isCameraOn: p.isCameraOn,
          isMicOn: p.isMicOn,
          isScreenSharing: p.isScreenSharing,
          additionalSources: p.additionalSources?.length || 0
        })));

        // Get list of currently connected socket IDs in this room
        const connectedSockets = await io.in(`studio:${sessionId}`).fetchSockets();
        const connectedSocketIds = new Set(connectedSockets.map(s => s.id));

        console.log(`👥 [Studio] Active participants in DB: ${activeParticipants.length}, Connected sockets: ${connectedSocketIds.size}`);

        // Convert to socket-friendly format
        const existingParticipants = activeParticipants
          .filter(p => {
            // Exclude self by both socketId AND userId to prevent stale records
            const isSelf = p.socketId === socket.id || p.userId?.toString() === userId;

            // Check if socket is actually connected (not a stale record)
            const isConnected = p.socketId && connectedSocketIds.has(p.socketId);

            if (isSelf) {
              console.log(`🚫 [Studio] Filtering out self from existing-participants:`, {
                participantUserId: p.userId?.toString(),
                currentUserId: userId,
                participantSocketId: p.socketId,
                currentSocketId: socket.id,
              });
            }

            if (p.socketId && !isConnected) {
              console.log(`🧹 [Studio] Filtering out disconnected participant:`, {
                participantUserId: p.userId?.toString(),
                participantSocketId: p.socketId,
                name: p.name,
              });
            }

            return p.socketId && !isSelf && isConnected;
          })
          .map(p => ({
            socketId: p.socketId!,
            participantId: (p._id as any).toString(),
            userId: p.userId?.toString() || '',
            userName: p.name,
            role: p.role,
            isCameraOn: p.isCameraOn,
            isMicOn: p.isMicOn,
            isScreenSharing: p.isScreenSharing, // Include screen sharing state for late joiners
            additionalSources: p.additionalSources || [], // Include additional sources for late joiners
            joinedAt: p.joinedAt.getTime(),
          }));

        console.log(`📤 [Studio] Sending ${existingParticipants.length} existing participants to ${userName}:`,
          existingParticipants.map(p => ({
            userId: p.userId,
            socketId: p.socketId,
            name: p.userName,
            isCameraOn: p.isCameraOn,
            isMicOn: p.isMicOn,
            isScreenSharing: p.isScreenSharing,
            additionalSources: p.additionalSources?.length || 0
          }))
        );

        // Send existing participants to the new joiner
        socket.emit('existing-participants', existingParticipants);

        // Notify other participants about the new joiner
        const joinedEvent = {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          userId,
          userName,
          role,
          isCameraOn: participant.isCameraOn,
          isMicOn: participant.isMicOn,
          joinedAt: participant.joinedAt.getTime(),
        };

        console.log(`📢 [Studio] Broadcasting participant-joined to room studio:${sessionId}:`,
          { userId, socketId: socket.id, userName, role, isCameraOn: participant.isCameraOn, isMicOn: participant.isMicOn, isRejoin: timeoutCancelled }
        );

        // Always emit participant-joined (handles both new joins and rejoins)
        // Frontend will create new WHEP players for this participant
        socket.to(`studio:${sessionId}`).emit('participant-joined', joinedEvent);

        // ✅ FIX #14 (Scenario 5): Check if recording is active and send state to rejoining participant
        const session = await Session.findById(sessionId);
        if (session && session.recordingActive && session.activeRecordingId) {
          console.log(`🔴 [Recording] Sending active recording state to rejoining participant ${userName}`);

          // Send recording-started event (same as initial broadcast)
          // This allows participant to join ongoing recording with correct recordingId
          socket.emit('recording-started', {
            sessionId,
            recordingStartTime: session.recordingStartTime?.getTime(),
            sessionStartTime: session.startedAt?.getTime() || session.recordingStartTime?.getTime(),
            recordingId: session.activeRecordingId, // ✅ Use saved recordingId, not new one
            recommendedQuality: session.recordingQuality || { videoQuality: '1080p', audioQuality: 'high' },
          });

          console.log(`✅ [Recording] Rejoining participant ${userName} will use recordingId: ${session.activeRecordingId}`);
        }

        console.log(`✅ [Studio] ${userName} joined. Total active: ${activeParticipants.length}`);
      } catch (error) {
        console.error(`❌ [Studio] Error joining session:`, error);
        socket.emit('join-error', { sessionId, error: 'Failed to join session' });
      }
    });

    // WebRTC signaling (offer, answer, ice-candidate)
    socket.on('signal', (data: SignalData) => {
      const { to, from, signal, type } = data;

      console.log(`📡 [Studio] Signaling ${type} from ${from} to ${to}`);

      // Forward the signal to the target peer
      socket.to(to).emit('signal', {
        from: socket.id,
        signal,
        type,
      });
    });

    // Handle browser close/refresh - immediate removal (no timeout)
    socket.on('browser-close', async (data: { sessionId: string; userId?: string }) => {
      const { sessionId, userId } = data;
      console.log(`🚪 [Studio] Browser close detected for ${socket.id}, userId: ${userId}`);

      try {
        // Cancel any pending reconnection timeout
        const timeout = disconnectTimeouts.get(socket.id);
        if (timeout) {
          clearTimeout(timeout.timeoutId);
          disconnectTimeouts.delete(socket.id);
          console.log(`⏲️ [Studio] Cancelled reconnection timeout for ${socket.id}`);
        }

        // Immediately remove from session (mark as 'left')
        await handleLeaveStudio(socket, sessionId, io, true);
      } catch (error) {
        console.error(`❌ [Studio] Error handling browser close:`, error);
      }
    });

    // Leave studio (explicit leave - user clicked "Leave")
    socket.on('leave-studio', async (sessionId: string) => {
      await handleLeaveStudio(socket, sessionId, io, true);
    });

    // Handle disconnect (network issue, page close, etc.)
    // This is different from leave - we mark as disconnected, not left
    socket.on('disconnect', async (reason) => {
      console.log(`🔌 [Studio] Client disconnected: ${socket.id}, reason: ${reason}`);

      try {
        // Remove from pending join requests
        pendingJoinRequests.forEach(async (requests, sessionId) => {
          const index = requests.findIndex(r => r.socketId === socket.id);
          if (index !== -1) {
            const request = requests[index];
            console.log(`🧹 [Studio] Removing pending request from ${request.userName} due to disconnect`);
            requests.splice(index, 1);

            // Notify host that request is removed
            const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
            const host = activeParticipants.find(p => p.role === 'host' && p.socketId);
            if (host && host.socketId) {
              io.to(host.socketId).emit('join-request-removed', { socketId: socket.id });
            }
          }
        });

        // Get participant BEFORE handleDisconnect clears the data
        const participant = await SessionStateService.getParticipantBySocket(socket.id);

        if (participant) {
          const sessionId = (participant.sessionId as any).toString();
          const userId = participant.userId?.toString();
          const participantId = (participant._id as any).toString(); // Store participantId

          // FIX #19: Idempotency check - prevent multiple disconnect handlers for same socket
          if (disconnectTimeouts.has(socket.id)) {
            console.log(`⚠️ [Studio] Disconnect already being processed for ${socket.id}, skipping duplicate`);
            return;
          }

          console.log(`🔌 [Studio] Participant disconnected from session ${sessionId}:`, {
            socketId: socket.id,
            userId,
            participantId,
            name: participant.name,
            role: participant.role,
            reason,
          });

          // ✅ FIX #14 (Scenario 6): Check if host disconnected during recording
          if (participant.role === 'host') {
            const session = await Session.findById(sessionId);
            if (session && session.recordingActive && session.activeRecordingId) {
              console.warn(`⚠️ [Recording] Host disconnected during recording, attempting host migration...`);

              // Find remaining participants to promote
              const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
              const participantsExceptHost = activeParticipants.filter(p => p.socketId !== socket.id);

              if (participantsExceptHost.length > 0) {
                // Promote first remaining participant to host
                const newHost = participantsExceptHost[0];

                // Only proceed if socketId exists
                if (!newHost.socketId) {
                  console.error(`❌ [Recording] Cannot promote participant - socketId is undefined`);
                } else {
                  console.log(`👑 [Recording] Promoting participant ${newHost.name} to host for finalization`);

                  // Update participant role to host
                  await SessionStateService.updateParticipantBySocket(newHost.socketId, { role: 'host' });

                  // Notify new host they should finalize the recording
                  io.to(newHost.socketId).emit('promoted-to-host', {
                    sessionId,
                    reason: 'host-disconnected',
                    shouldFinalizeRecording: true,
                    recordingId: session.activeRecordingId,
                    message: 'Original host disconnected. You are now the host and should finalize the recording.',
                  });

                  console.log(`✅ [Recording] Host migrated to ${newHost.name}, they will finalize recording`);
                }
              } else {
                // No participants left - auto-finalize recording
                console.warn(`⚠️ [Recording] No participants left, auto-finalizing recording`);

                // ✅ FIX #14 (Scenario 6): Save recordingId BEFORE clearing
                const recordingIdToFinalize = session.activeRecordingId;

                session.recordingActive = false;
                session.recordingEndTime = new Date();
                session.activeRecordingId = undefined;
                session.recordingQuality = undefined;
                await session.save();

                // Queue finalization job (no expected chunk count for distributed recording)
                const { addFinalizeRecordingJob } = await import('../queues/finalizeRecordingQueue');
                await addFinalizeRecordingJob({
                  tempRecordingId: recordingIdToFinalize, // ✅ Use saved value, not undefined
                  sessionId: sessionId,
                  projectId: session.projectId?.toString() || '',
                  participantId: participant.userId?.toString() || 'unknown',
                  duration: Date.now() - (session.recordingStartTime?.getTime() || Date.now()),
                  name: session.name || 'Recording',
                  expectedChunkCount: undefined, // Distributed recording - use chunk stabilization
                });

                console.log(`✅ [Recording] Auto-finalization queued for abandoned recording (recordingId: ${recordingIdToFinalize})`);
              }
            }
          }

          // Store screen share and additional source state BEFORE clearing
          const hadScreenShare = participant.isScreenSharing;
          const hadAdditionalSources = participant.additionalSources && participant.additionalSources.length > 0;
          const additionalSourcesCopy = hadAdditionalSources ? [...participant.additionalSources!] : [];

          // Mark as disconnected in DB (can rejoin!)
          // This also clears isScreenSharing and additionalSources
          await SessionStateService.handleDisconnect(socket.id);

          // Clean up socket mapping
          socketToParticipant.delete(socket.id);

          // ✅ FIX: Notify other participants to stop playing screen share and additional sources
          // Discord Architecture: Streams don't persist across disconnects
          // When someone disconnects, their MediaStreams are destroyed and WHIP connections terminate
          // Other participants must stop their WHEP players immediately
          if (hadScreenShare) {
            console.log(`🖥️ [Studio] Notifying session about screen share stop due to disconnect`);
            io.to(`studio:${sessionId}`).emit('participant-screen-share-stopped', {
              socketId: socket.id,
              participantId,
              userId,
              userName: participant.name,
            });
          }

          if (hadAdditionalSources) {
            console.log(`📹 [Studio] Notifying session about ${additionalSourcesCopy.length} additional sources removed due to disconnect`);
            additionalSourcesCopy.forEach((source: any) => {
              io.to(`studio:${sessionId}`).emit('additional-source-removed', {
                socketId: socket.id,
                participantId,
                userId,
                sourceId: source.sourceId,
              });
            });
          }

          // Notify other participants that this participant is reconnecting
          io.to(`studio:${sessionId}`).emit('participant-reconnecting', {
            socketId: socket.id,
            userId,
            userName: participant.name,
          });

          console.log(`📢 [Studio] Notified session ${sessionId} about reconnecting state`);

          // Start 20-second timeout to remove participant
          const timeoutId = setTimeout(async () => {
            try {
              console.log(`⏱️ [Studio] Reconnection timeout expired for participantId ${participantId}`);

              // Check if they already reconnected using participantId (atomic DB check)
              const currentParticipant = await Participant.findById(participantId);

              if (!currentParticipant) {
                console.warn(`⚠️ [Studio] Participant ${participantId} not found in database`);
                disconnectTimeouts.delete(socket.id);
                return;
              }

              if (currentParticipant.status === 'connected') {
                console.log(`✅ [Studio] Participant ${userId || 'unknown'} already reconnected, skipping timeout removal`);
                disconnectTimeouts.delete(socket.id);
                return;
              }

              // Mark as removed in DB using participantId
              await SessionStateService.removeParticipantAfterTimeout(participantId);

              // Notify other participants about permanent removal (null-safe userId)
              const safeUserId = userId || currentParticipant.userId?.toString() || 'guest';
              io.to(`studio:${sessionId}`).emit('participant-timeout-removed', {
                socketId: socket.id,
                userId: safeUserId,
                participantId, // Add participantId for more reliable tracking
              });

              console.log(`🗑️ [Studio] Removed participant ${participantId} (userId: ${safeUserId}) from session after timeout`);
            } catch (error) {
              console.error(`❌ [Studio] Error removing participant after timeout:`, error);
            } finally {
              // ALWAYS clean up timeout from Map (FIX #12: memory leak)
              disconnectTimeouts.delete(socket.id);
            }
          }, RECONNECTION_TIMEOUT);

          // Store timeout with participantId in the new map structure
          disconnectTimeouts.set(socket.id, {
            participantId,
            socketId: socket.id,
            timeoutId,
          });
          console.log(`⏲️ [Studio] Started 20s reconnection timeout for ${socket.id}`);
        }
      } catch (error) {
        console.error(`❌ [Studio] Error handling disconnect:`, error);
      }
    });

    // Mute/unmute participant (host only)
    socket.on('mute-participant', async ({ sessionId, targetSocketId, type }: {
      sessionId: string;
      targetSocketId: string;
      type: 'audio' | 'video';
    }) => {
      try {
        const requester = await SessionStateService.getParticipantBySocket(socket.id);
        if (!requester || requester.role !== 'host') {
          console.log(`⚠️ [Studio] Unauthorized mute attempt by ${socket.id}`);
          return;
        }

        console.log(`🔇 [Studio] Host muting ${type} for ${targetSocketId}`);
        socket.to(targetSocketId).emit('host-mute-request', { type });
      } catch (error) {
        console.error(`❌ [Studio] Error muting participant:`, error);
      }
    });

    // Broadcast layout change (host only)
    socket.on('update-layout', async ({ sessionId, layout }: {
      sessionId: string;
      layout: string;
    }) => {
      try {
        const requester = await SessionStateService.getParticipantBySocket(socket.id);
        if (!requester || requester.role !== 'host') {
          console.log(`⚠️ [Studio] Unauthorized layout change by ${socket.id}`);
          return;
        }

        console.log(`🎨 [Studio] Updating layout to: ${layout}`);
        socket.to(`studio:${sessionId}`).emit('layout-changed', { layout });
      } catch (error) {
        console.error(`❌ [Studio] Error updating layout:`, error);
      }
    });

    // ✅ REMOVED DUPLICATE HANDLERS - Using handlers at lines 152-255 instead
    // These duplicate handlers were overriding the correct ones and causing
    // participants to not receive proper recording metadata

    // Camera state changed
    socket.on('camera-state-changed', async ({ sessionId, isCameraOn }: {
      sessionId: string;
      isCameraOn: boolean;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        await SessionStateService.updateMediaState((participant._id as any).toString(), { isCameraOn });

        console.log(`📹 [Studio] ${participant.name} camera: ${isCameraOn ? 'ON' : 'OFF'}`);

        // Broadcast to all participants in the session
        io.to(`studio:${sessionId}`).emit('participant-camera-changed', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          isCameraOn,
        });
      } catch (error) {
        console.error(`❌ [Studio] Error updating camera state:`, error);
      }
    });

    // Mic state changed
    socket.on('mic-state-changed', async ({ sessionId, isMicOn }: {
      sessionId: string;
      isMicOn: boolean;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        await SessionStateService.updateMediaState((participant._id as any).toString(), { isMicOn });

        console.log(`🎤 [Studio] ${participant.name} mic: ${isMicOn ? 'ON' : 'OFF'}`);

        // Broadcast to all participants in the session
        io.to(`studio:${sessionId}`).emit('participant-mic-changed', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          isMicOn,
        });
      } catch (error) {
        console.error(`❌ [Studio] Error updating mic state:`, error);
      }
    });

    // Raise hand state changed
    socket.on('raise-hand-changed', async ({ sessionId, hasRaisedHand }: {
      sessionId: string;
      hasRaisedHand: boolean;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        console.log(`✋ [Studio] ${participant.name} ${hasRaisedHand ? 'raised' : 'lowered'} hand`);

        // Broadcast to all participants in the session
        io.to(`studio:${sessionId}`).emit('participant-raise-hand-changed', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          hasRaisedHand,
        });
      } catch (error) {
        console.error(`❌ [Studio] Error updating raise hand state:`, error);
      }
    });

    // Send emoji reaction
    socket.on('send-reaction', async ({ sessionId, emoji }: {
      sessionId: string;
      emoji: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        console.log(`😊 [Studio] ${participant.name} sent reaction: ${emoji}`);

        // Broadcast to all participants in the session (including sender)
        io.to(`studio:${sessionId}`).emit('participant-reaction', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          userName: participant.name,
          emoji,
        });
      } catch (error) {
        console.error(`❌ [Studio] Error broadcasting reaction:`, error);
      }
    });

    // Screen share started
    socket.on('screen-share-started', async ({ sessionId }: {
      sessionId: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        console.log(`🖥️ [Studio] ${participant.name} started screen sharing in session: ${sessionId}`);

        // Update participant's screen sharing state in database
        await SessionStateService.updateMediaState((participant._id as any).toString(), {
          isScreenSharing: true,
        });

        console.log(`✅ [Studio] Updated DB: ${participant.name} isScreenSharing = true`);

        // Verify the update
        const updatedParticipant = await SessionStateService.getParticipantBySocket(socket.id);
        console.log(`🔍 [Studio] Verification - ${updatedParticipant?.name} isScreenSharing in DB: ${updatedParticipant?.isScreenSharing}`);

        // Broadcast to all participants in the session
        // Use participant data from database (more secure than trusting frontend)
        const broadcastData = {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          userId: participant.userId?.toString(), // Use userId from database
          userName: participant.name, // Use name from database
        };
        console.log(`📢 [Studio] Broadcasting participant-screen-share-started:`, broadcastData);
        io.to(`studio:${sessionId}`).emit('participant-screen-share-started', broadcastData);
      } catch (error) {
        console.error(`❌ [Studio] Error handling screen share start:`, error);
      }
    });

    // Screen share stopped
    socket.on('screen-share-stopped', async ({ sessionId }: {
      sessionId: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        console.log(`🛑 [Studio] ${participant.name} stopped screen sharing in session: ${sessionId}`);

        // Update participant's screen sharing state in database
        await SessionStateService.updateMediaState((participant._id as any).toString(), {
          isScreenSharing: false,
        });

        // Broadcast to all participants in the session
        // Use participant data from database (more secure than trusting frontend)
        io.to(`studio:${sessionId}`).emit('participant-screen-share-stopped', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          userId: participant.userId, // Use userId from database
        });
      } catch (error) {
        console.error(`❌ [Studio] Error handling screen share stop:`, error);
      }
    });

    // Additional source added
    socket.on('additional-source-added', async ({ sessionId, sourceId, sourceName, sourceType }: {
      sessionId: string;
      sourceId: string;
      sourceName: string;
      sourceType: 'video' | 'audio';
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        console.log(`📹 [Studio] ${participant.name} added source: ${sourceName} (${sourceType}) in session: ${sessionId}`);

        // Store source in participant document
        if (!participant.additionalSources) {
          participant.additionalSources = [];
        }
        participant.additionalSources.push({ sourceId, sourceName, sourceType });
        await participant.save();

        // Broadcast to all participants in the session
        io.to(`studio:${sessionId}`).emit('additional-source-added', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          userId: participant.userId,
          sourceId,
          sourceName,
          sourceType, // Include sourceType in broadcast
        });
      } catch (error) {
        console.error(`❌ [Studio] Error handling additional source added:`, error);
      }
    });

    // Additional source removed
    socket.on('additional-source-removed', async ({ sessionId, sourceId }: {
      sessionId: string;
      sourceId: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        console.log(`🛑 [Studio] ${participant.name} removed source: ${sourceId} in session: ${sessionId}`);

        // Remove source from participant document
        if (participant.additionalSources) {
          participant.additionalSources = participant.additionalSources.filter(
            s => s.sourceId !== sourceId
          );
          await participant.save();
        }

        // Broadcast to all participants in the session
        io.to(`studio:${sessionId}`).emit('additional-source-removed', {
          socketId: socket.id,
          participantId: (participant._id as any).toString(),
          userId: participant.userId,
          sourceId,
        });
      } catch (error) {
        console.error(`❌ [Studio] Error handling additional source removed:`, error);
      }
    });

    // Media playback control events (host only)
    socket.on('media:play', async (data: {
      sessionId?: string;
      trackId: string;
      trackName: string;
      currentTime: number;
      isLooping: boolean;
      filename?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') return;

        const sessionId = data.sessionId || (participant.sessionId as any).toString();
        socket.to(`studio:${sessionId}`).emit('media:play', {
          trackId: data.trackId,
          trackName: data.trackName,
          currentTime: data.currentTime,
          isLooping: data.isLooping,
          filename: data.filename,
        });
      } catch (error) {
        // Silent fail
      }
    });

    socket.on('media:pause', async (data: {
      sessionId?: string;
      trackId: string;
      currentTime: number;
      filename?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') return;

        const sessionId = data.sessionId || (participant.sessionId as any).toString();
        socket.to(`studio:${sessionId}`).emit('media:pause', {
          trackId: data.trackId,
          currentTime: data.currentTime,
          filename: data.filename,
        });
      } catch (error) {
        // Silent fail
      }
    });

    socket.on('media:seek', async (data: {
      sessionId?: string;
      trackId: string;
      currentTime: number;
      filename?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') return;

        const sessionId = data.sessionId || (participant.sessionId as any).toString();
        socket.to(`studio:${sessionId}`).emit('media:seek', {
          trackId: data.trackId,
          currentTime: data.currentTime,
          filename: data.filename,
        });
      } catch (error) {
        // Silent fail
      }
    });

    socket.on('media:loop', async (data: {
      sessionId?: string;
      trackId: string;
      filename?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') return;

        const sessionId = data.sessionId || (participant.sessionId as any).toString();
        socket.to(`studio:${sessionId}`).emit('media:loop', {
          trackId: data.trackId,
          filename: data.filename,
        });
      } catch (error) {
        // Silent fail
      }
    });

    socket.on('media:ended', async (data: {
      sessionId?: string;
      trackId: string;
      filename?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') return;

        const sessionId = data.sessionId || (participant.sessionId as any).toString();
        socket.to(`studio:${sessionId}`).emit('media:ended', {
          trackId: data.trackId,
          filename: data.filename,
        });
      } catch (error) {
        // Silent fail
      }
    });

    socket.on('media:stop', async (data?: {
      sessionId?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') return;

        const sessionId = data?.sessionId || (participant.sessionId as any).toString();
        socket.to(`studio:${sessionId}`).emit('media:stop');
      } catch (error) {
        // Silent fail
      }
    });

    // Handle media stream started (WebRTC stream, not playback)
    socket.on('media-stream-started', async (data: { sessionId: string }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host' || !participant.userId) {
          console.warn('⚠️ [Studio] Non-host tried to start media stream or missing userId');
          return;
        }

        console.log('🎵 [Studio] Host started media stream, broadcasting to participants');

        // Notify all other participants (not the host) that media stream is available
        socket.to(`studio:${data.sessionId}`).emit('media-stream-started', {
          hostSocketId: socket.id,
          hostUserId: participant.userId.toString(),
        });
      } catch (error) {
        console.error('❌ [Studio] Error handling media-stream-started:', error);
      }
    });

    // Handle media stream stopped (WebRTC stream, not playback)
    socket.on('media-stream-stopped', async (data: { sessionId: string }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant || participant.role !== 'host') {
          console.warn('⚠️ [Studio] Non-host tried to stop media stream');
          return;
        }

        console.log('🎵 [Studio] Host stopped media stream, broadcasting to participants');

        // Notify all other participants that media stream has stopped
        socket.to(`studio:${data.sessionId}`).emit('media-stream-stopped', {
          hostSocketId: socket.id,
        });
      } catch (error) {
        console.error('❌ [Studio] Error handling media-stream-stopped:', error);
      }
    });

    // ===========================================
    // Audio Mixing Events (Broadcast Control)
    // ===========================================

    // Update audio settings for a participant (host only)
    // Supports both legacy (targetUserId) and new (sourceId) formats
    socket.on('update-audio-settings', async (data: {
      sessionId: string;
      targetUserId?: string; // Legacy support
      sourceId?: string; // New format: 'userId-sourceType' or 'userId-sourceType-index'
      sourceType?: string; // e.g., 'camera', 'screen', 'hdmi-1'
      sourceName?: string; // Display name
      settings: {
        volume: number; // 0-100
        muted: boolean;
      };
    }) => {
      try {
        const requester = await SessionStateService.getParticipantBySocket(socket.id);
        if (!requester || requester.role !== 'host') {
          console.log(`⚠️ [Audio] Unauthorized audio settings update by ${socket.id}`);
          socket.emit('error', { message: 'Only host can adjust audio settings' });
          return;
        }

        // Determine if using new sourceId format or legacy targetUserId
        const isNewFormat = !!data.sourceId;
        const identifier = isNewFormat ? data.sourceId! : data.targetUserId!;

        console.log(`🎚️ [Audio] Host updating audio for ${isNewFormat ? 'source' : 'user'} ${identifier}: volume=${data.settings.volume}%, muted=${data.settings.muted}`);

        // Extract userId from sourceId (format: 'userId-sourceType' or 'userId-sourceType-index')
        let userId: string;
        if (isNewFormat) {
          const parts = identifier.split('-');
          userId = parts[0]; // First part is always userId
        } else {
          userId = identifier;
        }

        // Check if this is a valid MongoDB ObjectId
        const isValidObjectId = userId.match(/^[0-9a-fA-F]{24}$/);

        if (isValidObjectId) {
          if (isNewFormat) {
            // NEW: Update audioSources array
            const sourceType = data.sourceType || identifier.split('-')[1] || 'camera';
            const sourceName = data.sourceName || `${sourceType} audio`;

            await Participant.updateOne(
              { sessionId: data.sessionId, userId: userId },
              {
                $pull: { audioSources: { sourceId: identifier } } // Remove existing entry
              }
            );

            await Participant.updateOne(
              { sessionId: data.sessionId, userId: userId },
              {
                $push: {
                  audioSources: {
                    sourceId: identifier,
                    sourceType: sourceType,
                    sourceName: sourceName,
                    volume: data.settings.volume,
                    muted: data.settings.muted,
                    createdAt: new Date(),
                  }
                }
              }
            );
            console.log(`💾 [Audio] Saved audio source settings to MongoDB: ${identifier}`);
          } else {
            // LEGACY: Update audioMixingSettings (backward compatibility)
            await Participant.updateOne(
              { sessionId: data.sessionId, userId: userId },
              { $set: { audioMixingSettings: data.settings } }
            );
            console.log(`💾 [Audio] Saved legacy audio settings to MongoDB for user ${userId}`);
          }
        } else {
          console.log(`📌 [Audio] Skipping MongoDB save for synthetic/invalid ID: ${identifier}`);
        }

        // Broadcast to ALL participants (including host)
        io.to(`studio:${data.sessionId}`).emit('audio-settings-updated', {
          // Send both formats for compatibility
          targetUserId: isNewFormat ? undefined : identifier,
          sourceId: isNewFormat ? identifier : undefined,
          settings: data.settings,
          updatedBy: socket.id,
        });

        console.log(`✅ [Audio] Broadcasted audio settings for ${identifier} to all participants`);
      } catch (error) {
        console.error('❌ [Audio] Error updating audio settings:', error);
        socket.emit('error', { message: 'Failed to update audio settings' });
      }
    });

    // Request current audio settings (on join/rejoin)
    socket.on('request-audio-settings', async (data: {
      sessionId: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) {
          console.log(`⚠️ [Audio] Participant not found for socket: ${socket.id}`);
          return;
        }

        console.log(`🎚️ [Audio] ${participant.name} requesting audio settings for session ${data.sessionId}`);

        // Get all participants with audio settings
        const participants = await Participant.find({ sessionId: data.sessionId });

        // Legacy format: per-user settings
        const allSettings = participants
          .filter(p => p.audioMixingSettings)
          .map(p => ({
            userId: p.userId?.toString() || '',
            settings: p.audioMixingSettings,
          }));

        // New format: per-source settings
        const allAudioSources: Array<{
          sourceId: string;
          sourceType: string;
          sourceName: string;
          volume: number;
          muted: boolean;
        }> = [];

        participants.forEach(p => {
          if (p.audioSources && p.audioSources.length > 0) {
            p.audioSources.forEach(source => {
              allAudioSources.push({
                sourceId: source.sourceId,
                sourceType: source.sourceType,
                sourceName: source.sourceName,
                volume: source.volume,
                muted: source.muted,
              });
            });
          }
        });

        socket.emit('audio-settings-loaded', {
          settings: allSettings, // Legacy format
          audioSources: allAudioSources, // New format
        });

        console.log(`✅ [Audio] Sent ${allSettings.length} legacy settings and ${allAudioSources.length} audio sources to ${participant.name}`);
      } catch (error) {
        console.error('❌ [Audio] Error loading audio settings:', error);
      }
    });

    // ===========================================
    // Chat Events
    // ===========================================

    // Send chat message
    socket.on('chat-message', async (data: {
      sessionId: string;
      userId: string;
      userName: string;
      message: string;
      type: 'text' | 'emoji' | 'sticker' | 'link';
      timestamp: number;
      linkPreview?: {
        url: string;
        title?: string;
        description?: string;
        image?: string;
        siteName?: string;
      };
      emojiUrl?: string;
      stickerUrl?: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) {
          console.warn(`⚠️ [Chat] Participant not found for socket: ${socket.id}`);
          return;
        }

        console.log(`💬 [Chat] Message from ${data.userName} in session: ${data.sessionId}`);

        // Detect URLs in message
        const urls = extractUrls(data.message);

        // Save message to database WITHOUT waiting for link preview
        const chatMessage = new ChatMessage({
          sessionId: new mongoose.Types.ObjectId(data.sessionId),
          userId: data.userId,
          userName: data.userName,
          message: data.message,
          type: urls.length > 0 ? 'link' : data.type,
          timestamp: new Date(data.timestamp),
          linkPreview: data.linkPreview, // Will be null initially
          emojiUrl: data.emojiUrl,
          stickerUrl: data.stickerUrl,
          isEdited: false,
          isDeleted: false,
        });

        await chatMessage.save();
        const messageId = (chatMessage._id as any).toString();

        // Broadcast message IMMEDIATELY to all participants
        io.to(`studio:${data.sessionId}`).emit('chat-message-received', {
          id: messageId,
          sessionId: data.sessionId,
          userId: data.userId,
          userName: data.userName,
          message: data.message,
          type: chatMessage.type,
          timestamp: data.timestamp,
          linkPreview: data.linkPreview, // Will be null initially
          emojiUrl: data.emojiUrl,
          stickerUrl: data.stickerUrl,
        });

        console.log(`✅ [Chat] Message sent immediately: ${messageId}`);

        // Fetch link preview ASYNCHRONOUSLY (don't await, don't block)
        if (urls.length > 0 && !data.linkPreview) {
          // Don't await - let this run in background
          fetchLinkPreview(urls[0]).then(async (preview) => {
            if (preview) {
              const linkPreview = {
                url: preview.url,
                title: preview.title,
                description: preview.description,
                image: preview.image,
                siteName: preview.siteName,
              };

              // Update message in database
              await ChatMessage.findByIdAndUpdate(chatMessage._id, {
                linkPreview: linkPreview,
              });

              // Broadcast link preview update to all participants
              io.to(`studio:${data.sessionId}`).emit('chat-link-preview-ready', {
                messageId: messageId,
                linkPreview: linkPreview,
              });

              console.log(`🔗 [Chat] Link preview ready for message: ${messageId}`);
            }
          }).catch((error) => {
            console.error(`❌ [Chat] Failed to fetch link preview:`, error);
          });
        }
      } catch (error) {
        console.error('❌ [Chat] Error handling chat message:', error);
        socket.emit('chat-error', { error: 'Failed to send message' });
      }
    });

    // Typing indicator start
    socket.on('chat-typing-start', async (data: {
      sessionId: string;
      userId: string;
      userName: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        // Broadcast to others (not self)
        socket.to(`studio:${data.sessionId}`).emit('chat-user-typing', {
          userId: data.userId,
          userName: data.userName,
        });
      } catch (error) {
        console.error('❌ [Chat] Error handling typing start:', error);
      }
    });

    // Typing indicator stop
    socket.on('chat-typing-stop', async (data: {
      sessionId: string;
      userId: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        // Broadcast to others (not self)
        socket.to(`studio:${data.sessionId}`).emit('chat-user-stopped-typing', {
          userId: data.userId,
        });
      } catch (error) {
        console.error('❌ [Chat] Error handling typing stop:', error);
      }
    });

    // Load chat history (on demand)
    socket.on('chat-load-messages', async (data: {
      sessionId: string;
      before?: Date; // For pagination
      limit?: number;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) {
          socket.emit('chat-error', { error: 'Unauthorized' });
          return;
        }

        const limit = data.limit || 20;
        const query: any = {
          sessionId: new mongoose.Types.ObjectId(data.sessionId),
          isDeleted: false,
        };

        // Pagination: Load messages before a certain timestamp
        if (data.before) {
          query.timestamp = { $lt: new Date(data.before) };
        }

        const messages = await ChatMessage.find(query)
          .sort({ timestamp: -1 }) // Most recent first
          .limit(limit)
          .lean();

        // Reverse to show oldest first
        messages.reverse();

        socket.emit('chat-messages-loaded', {
          messages: messages.map(msg => ({
            id: (msg._id as any).toString(),
            sessionId: data.sessionId,
            userId: msg.userId,
            userName: msg.userName,
            message: msg.message,
            type: msg.type,
            timestamp: msg.timestamp.getTime(),
            linkPreview: msg.linkPreview,
            emojiUrl: msg.emojiUrl,
            stickerUrl: msg.stickerUrl,
          })),
          hasMore: messages.length === limit, // If we got full limit, there might be more
        });

        console.log(`📬 [Chat] Loaded ${messages.length} messages for session: ${data.sessionId}`);
      } catch (error) {
        console.error('❌ [Chat] Error loading messages:', error);
        socket.emit('chat-error', { error: 'Failed to load messages' });
      }
    });

    // Delete message (soft delete)
    socket.on('chat-delete-message', async (data: {
      sessionId: string;
      messageId: string;
      userId: string;
    }) => {
      try {
        const participant = await SessionStateService.getParticipantBySocket(socket.id);
        if (!participant) return;

        const message = await ChatMessage.findById(data.messageId);
        if (!message) {
          socket.emit('chat-error', { error: 'Message not found' });
          return;
        }

        // Only allow user to delete their own messages or host can delete any
        if (message.userId !== data.userId && participant.role !== 'host') {
          socket.emit('chat-error', { error: 'Unauthorized to delete this message' });
          return;
        }

        message.isDeleted = true;
        message.deletedAt = new Date();
        await message.save();

        // Broadcast deletion to all participants
        io.to(`studio:${data.sessionId}`).emit('chat-message-deleted', {
          messageId: data.messageId,
          sessionId: data.sessionId,
        });

        console.log(`🗑️ [Chat] Message deleted: ${data.messageId}`);
      } catch (error) {
        console.error('❌ [Chat] Error deleting message:', error);
        socket.emit('chat-error', { error: 'Failed to delete message' });
      }
    });
  });

  console.log('✅ Studio signaling handlers initialized');
}

// Helper function to handle leaving studio
// isPermanent = true means user clicked "Leave" (mark as 'left')
// isPermanent = false means disconnect (mark as 'disconnected' - can rejoin)
async function handleLeaveStudio(
  socket: Socket,
  sessionId: string,
  io: Server,
  isPermanent: boolean = false
): Promise<void> {
  try {
    const participant = await SessionStateService.getParticipantBySocket(socket.id);
    if (!participant) return;

    console.log(`👋 [Studio] ${participant.name} leaving session: ${sessionId} (permanent: ${isPermanent})`);

    const isHost = participant.role === 'host';

    // Update participant status in database
    if (isPermanent) {
      // User explicitly left - mark as 'left' (cannot rejoin without approval)
      await SessionStateService.updateParticipantStatus((participant._id as any).toString(), 'left');
    } else {
      // Disconnect - mark as 'disconnected' (can rejoin automatically)
      await SessionStateService.updateParticipantStatus((participant._id as any).toString(), 'disconnected');
    }

    // Clean up socket mapping
    socketToParticipant.delete(socket.id);

    // Leave the socket.io room
    socket.leave(`studio:${sessionId}`);

    // Notify others
    console.log(`📢 [Studio] Broadcasting participant-left to studio:${sessionId}`, {
      socketId: socket.id,
      participantId: (participant._id as any).toString(),
      userId: participant.userId?.toString(),
      name: participant.name,
      role: participant.role,
      isPermanent,
    });

    socket.to(`studio:${sessionId}`).emit('participant-left', {
      socketId: socket.id,
      participantId: (participant._id as any).toString(),
      userId: participant.userId?.toString(),
      isPermanent,
    });

    // If host is leaving but there are still active participants, keep session active
    const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
    if (isHost && activeParticipants.length > 0) {
      console.log(`⚠️ [Studio] Host left but ${activeParticipants.length} participant(s) remain - keeping session active`);
      return;
    }

    // ✅ FIX: Check if session is now empty and trigger upload for "after" mode
    if (activeParticipants.length === 0) {
      console.log(`🧹 [Studio] Session ${sessionId} is now empty, scheduling auto-end...`);

      // Wait 10 minutes before ending session (allows people to rejoin)
      setTimeout(async () => {
        const stillActive = await SessionStateService.getActiveParticipants(sessionId);

        if (stillActive.length === 0) {
          console.log(`🧹 [Studio] Auto-ending empty session ${sessionId}`);
          await SessionStateService.updateSessionStatus(sessionId, 'ended');

          // ✅ CRITICAL: Emit session-ended event to trigger upload for "after" mode
          io.to(`studio:${sessionId}`).emit('session-ended', { sessionId });
          console.log(`📡 [Studio] Emitted session-ended for auto-cleanup`);
        } else {
          console.log(`✅ [Studio] Session ${sessionId} has ${stillActive.length} participant(s) again, keeping active`);
        }
      }, 10 * 60 * 1000); // 10 minutes
    }
  } catch (error) {
    console.error(`❌ [Studio] Error handling leave:`, error);
  }
}

// Get studio participants (for debugging/admin) - now uses database
export async function getStudioParticipants(sessionId: string): Promise<ParticipantInfo[]> {
  try {
    const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
    return activeParticipants
      .filter(p => p.socketId) // Only connected participants
      .map(p => ({
        socketId: p.socketId!,
        userId: p.userId?.toString() || '',
        userName: p.name,
        role: p.role,
        isCameraOn: p.isCameraOn,
        isMicOn: p.isMicOn,
        joinedAt: p.joinedAt.getTime(),
      }));
  } catch (error) {
    console.error(`❌ [Studio] Error getting participants:`, error);
    return [];
  }
}

// Get all active studios (for debugging/admin) - now uses database
export async function getActiveStudios(): Promise<string[]> {
  try {
    // This would require a Session.find({ status: { $in: ['active', 'waiting'] } })
    // For now, return empty array (can implement if needed)
    return [];
  } catch (error) {
    console.error(`❌ [Studio] Error getting active studios:`, error);
    return [];
  }
}
