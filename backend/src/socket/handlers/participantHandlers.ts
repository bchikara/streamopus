import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import Participant from '../../models/Participant';
import Session from '../../models/Session';
import { findSessionRole } from '../../services/sessionAccess';
import { broadcastStage, endTalksOf, mirrorStageToRoom, readStageState } from '../../services/stageState';
import mongoose from 'mongoose';
import { recordingSyncPayload } from './recordingHandlers';
import { hostAway, hostBack, producerJoined, producerLeft, tellJoiner } from '../../services/hostPresence';
import { hostsSession, socketUserId } from './access';
import {
  socketToParticipant,
  pendingJoinRequests,
  disconnectTimeouts,
  RECONNECTION_TIMEOUT,
  handleLeaveStudio,
} from './sharedState';

/**
 * Someone left on purpose (Leave, or closed the tab). The host leaving starts the same wait as a dropped
 * connection (services/hostPresence.ts); a producer leaving may start the countdown if the host is away.
 */
async function afterLeaving(io: Server, sessionId: string, leaving: { sessionId?: unknown; role?: string } | null): Promise<void> {
  if (!leaving || String(leaving.sessionId) !== String(sessionId)) return;
  const role = leaving.role;
  if (role === 'host') hostAway(io, sessionId);
  if (role === 'producer') await producerLeft(io, sessionId);
}

interface JoinStudioData {
  studioId: string;
  /** Ignored: identity and role are taken from the authenticated socket. */
  userId?: string;
  userName: string;
  role?: 'host' | 'producer' | 'guest';
  email?: string;
  deviceInfo?: { cameraId?: string; micId?: string; browser?: string; os?: string; userAgent?: string };
  isMicOn?: boolean;
  isCameraOn?: boolean;
  isScreenSharing?: boolean;
}

interface SignalData {
  to: string;
  from: string;
  signal: unknown;
  type: 'offer' | 'answer' | 'ice-candidate';
}

export function registerParticipantHandlers(io: Server, socket: Socket): void {
  socket.on('request-join-studio', async (data: {
    sessionId: string; userId: string; userName: string; role: 'guest' | 'producer';
  }) => {
    // Who is asking comes from the signed-in socket; the name is only what they typed.
    const { sessionId } = data;
    const userId = socketUserId(socket) as string;
    const userName = typeof data.userName === 'string' ? data.userName.slice(0, 80) : 'Guest';
    const role: 'guest' | 'producer' = data.role === 'producer' ? 'producer' : 'guest';
    try {
      if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
      const existing = await Participant.findOne({ sessionId, userId, approvedAt: { $exists: true } });
      if (existing) { socket.emit('join-approved', { sessionId }); return; }

      const { session } = await SessionStateService.getSessionWithParticipants(sessionId);
      const isActive = session.status === 'active' || session.status === 'waiting';

      if (!pendingJoinRequests.has(sessionId)) pendingJoinRequests.set(sessionId, []);
      const requests = pendingJoinRequests.get(sessionId)!;

      const existingIdx = requests.findIndex(r => r.userId === userId);
      if (existingIdx !== -1) {
        const [old] = requests.splice(existingIdx, 1);
        const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
        const host = activeParticipants.find(p => p.role === 'host' && p.socketId);
        if (host?.socketId) io.to(host.socketId).emit('join-request-removed', { socketId: old.socketId });
      }

      requests.push({ socketId: socket.id, userId, userName, role, timestamp: Date.now() });

      socket.emit('session-state', {
        sessionId,
        state: { status: session.status, startedAt: session.startedAt, endedAt: session.endedAt },
        isSessionActive: isActive,
      });

      if (isActive) {
        const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
        const host = activeParticipants.find(p => p.role === 'host' && p.socketId);
        if (host?.socketId) {
          io.to(host.socketId).emit('join-request', { socketId: socket.id, userId, userName, role });
        }
      }
    } catch (error) {
      logger.error('Error handling join request', { sessionId, error: (error as Error).message });
      socket.emit('join-rejected', { sessionId, reason: 'Session error' });
    }
  });

  socket.on('approve-join-request', async ({ sessionId, socketId }: { sessionId: string; socketId: string }) => {
    try {
      if (!(await hostsSession(socket, sessionId))) return;

      const requests = pendingJoinRequests.get(sessionId);
      const idx = requests?.findIndex(r => r.socketId === socketId);
      if (idx === undefined || idx === -1) return;

      const [request] = requests!.splice(idx, 1);

      const participant = await Participant.findOne({ sessionId, userId: request.userId, status: { $ne: 'left' } });
      if (participant) {
        participant.status = 'connected';
        participant.approvedAt = new Date();
        await participant.save();
      } else {
        await Participant.create({
          sessionId, userId: request.userId, name: request.userName, role: request.role,
          status: 'connected', approvedAt: new Date(), joinedAt: new Date(),
          isCameraOn: true, isMicOn: true, isScreenSharing: false, isHandRaised: false,
          connectionQuality: 'good',
        });
      }

      io.to(socketId).emit('join-approved', { sessionId });
    } catch (error) {
      logger.error('Error approving join request', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('reject-join-request', async ({ sessionId, socketId }: { sessionId: string; socketId: string }) => {
    try {
      if (!(await hostsSession(socket, sessionId))) return;

      const requests = pendingJoinRequests.get(sessionId);
      const idx = requests?.findIndex(r => r.socketId === socketId);
      if (idx === undefined || idx === -1) return;
      requests!.splice(idx, 1);

      io.to(socketId).emit('join-rejected', { sessionId });
    } catch (error) {
      logger.error('Error rejecting join request', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('join-studio', async (data: JoinStudioData) => {
    const { studioId: sessionId, userName, email, deviceInfo } = data;
    try {
      // Who and in what role come from the signed-in socket and the session's
      // access list, never from the payload, so nobody can join as host.
      const access = await findSessionRole(sessionId, (socket as Socket & { userId?: string }).userId);
      if (!access) {
        socket.emit('join-error', { sessionId, error: 'You are not on this session' });
        return;
      }
      const userId = String((socket as Socket & { userId?: string }).userId);
      const role = access.role;
      // Cancel any pending reconnection timeout for this user
      for (const [oldSocketId, timeout] of disconnectTimeouts.entries()) {
        if (timeout.participantId) {
          const oldParticipant = await Participant.findById(timeout.participantId);
          if (oldParticipant?.userId?.toString() === userId) {
            clearTimeout(timeout.timeoutId);
            disconnectTimeouts.delete(oldSocketId);
            break;
          }
        }
      }

      socket.join(`studio:${sessionId}`);

      const participant = await SessionStateService.addParticipant(sessionId, userId, {
        name: userName, email, role, socketId: socket.id, deviceInfo,
        isMicOn: data.isMicOn, isCameraOn: data.isCameraOn, isScreenSharing: data.isScreenSharing,
      });

      socketToParticipant.set(socket.id, String(participant._id));

      // The people running the show also get each guest's device reports.
      if (role === 'host' || role === 'producer') socket.join(`studio:${sessionId}:control`);
      const stage = await readStageState(sessionId);
      // A producer's first join just added them to the crew (the producer link's REST
      // claim), so everyone already in the room needs the new producers list: their
      // push-to-talk routing and the "talking to you" chip read it.
      if (stage) {
        if (role === 'producer') io.to(`studio:${sessionId}`).emit('stage-state', stage);
        else socket.emit('stage-state', stage);
        await mirrorStageToRoom(stage);
      }

      if (role === 'host') hostBack(io, sessionId);
      else tellJoiner(socket, sessionId);
      if (role === 'producer') producerJoined(io, sessionId);

      if (role === 'host') {
        const allParticipants = await SessionStateService.getActiveParticipants(sessionId);
        const connectedSocketIds = new Set((await io.in(`studio:${sessionId}`).fetchSockets()).map(s => s.id));
        for (const p of allParticipants) {
          if (p.socketId && !connectedSocketIds.has(p.socketId)) {
            await SessionStateService.updateParticipantStatus(String(p._id), 'left');
          }
        }

        await SessionStateService.updateSessionStatus(sessionId, 'active');
        io.to(`studio:${sessionId}`).emit('session-started', { sessionId });

        const pending = pendingJoinRequests.get(sessionId);
        if (pending?.length) {
          pending.forEach(req => {
            socket.emit('join-request', { socketId: req.socketId, userId: req.userId, userName: req.userName, role: req.role });
          });
        }
      }

      const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
      const connectedSocketIds = new Set((await io.in(`studio:${sessionId}`).fetchSockets()).map(s => s.id));

      const existingParticipants = activeParticipants
        .filter(p => p.socketId && p.socketId !== socket.id && p.userId?.toString() !== userId && connectedSocketIds.has(p.socketId!))
        .map(p => ({
          socketId: p.socketId!,
          participantId: String(p._id),
          userId: p.userId?.toString() || '',
          userName: p.name,
          role: p.role,
          isCameraOn: p.isCameraOn,
          isMicOn: p.isMicOn,
          isScreenSharing: p.isScreenSharing,
          additionalSources: p.additionalSources || [],
          joinedAt: p.joinedAt.getTime(),
        }));

      socket.emit('existing-participants', existingParticipants);

      socket.to(`studio:${sessionId}`).emit('participant-joined', {
        socketId: socket.id,
        participantId: String(participant._id),
        userId,
        userName,
        role,
        isCameraOn: participant.isCameraOn,
        isMicOn: participant.isMicOn,
        joinedAt: participant.joinedAt.getTime(),
      });

      const session = await Session.findById(sessionId);
      // Joining mid-take (late join or page refresh): the take's state, not a "start now",
      // so the joiner records from its real place on the take's timeline.
      if (session?.recordingActive && session.activeRecordingId) socket.emit('recording-state-sync', recordingSyncPayload(session, sessionId));

      logger.debug('Participant joined studio', { sessionId, userId, role });
    } catch (error) {
      logger.error('Error joining studio', { sessionId, error: (error as Error).message });
      socket.emit('join-error', { sessionId, error: 'Failed to join session' });
    }
  });

  // Only to one other person in a studio this socket has joined, never to a room name.
  socket.on('signal', async (data: SignalData) => {
    if (typeof data?.to !== 'string' || data.to.includes(':')) return;
    const rooms = [...socket.rooms].filter((r) => r.startsWith('studio:') && !r.endsWith(':control'));
    if (!rooms.length) return;
    const peers = await io.in(rooms).fetchSockets();
    if (!peers.some((p) => p.id === data.to)) return;
    io.to(data.to).emit('signal', { from: socket.id, signal: data.signal, type: data.type });
  });

  socket.on('browser-close', async (data: { sessionId: string; userId?: string }) => {
    try {
      const timeout = disconnectTimeouts.get(socket.id);
      if (timeout) { clearTimeout(timeout.timeoutId); disconnectTimeouts.delete(socket.id); }
      const leaving = await SessionStateService.getParticipantBySocket(socket.id);
      await handleLeaveStudio(socket, data.sessionId, io, true);
      await afterLeaving(io, data.sessionId, leaving);
    } catch (error) {
      logger.error('Error handling browser-close', { error: (error as Error).message });
    }
  });

  socket.on('leave-studio', async (sessionId: string) => {
    // Leaving on purpose gives up your place on stage; a dropped connection does not.
    const id = (socket.data as { userId?: string }).userId;
    if (id && mongoose.Types.ObjectId.isValid(sessionId)) {
      await Session.updateOne({ _id: sessionId }, { $pull: { stage: id } });
      await endTalksOf(sessionId, id);
    }
    const leaving = await SessionStateService.getParticipantBySocket(socket.id);
    await handleLeaveStudio(socket, sessionId, io, true);
    await afterLeaving(io, sessionId, leaving);
    await broadcastStage(io, sessionId);
  });

  socket.on('disconnect', async (reason) => {
    logger.debug('Studio participant disconnected', { socketId: socket.id, reason });
    try {
      pendingJoinRequests.forEach(async (requests, sessionId) => {
        const idx = requests.findIndex(r => r.socketId === socket.id);
        if (idx !== -1) {
          const [request] = requests.splice(idx, 1);
          const active = await SessionStateService.getActiveParticipants(sessionId);
          const host = active.find(p => p.role === 'host' && p.socketId);
          if (host?.socketId) io.to(host.socketId).emit('join-request-removed', { socketId: request.socketId });
        }
      });

      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || disconnectTimeouts.has(socket.id)) return;

      const sessionId = String(participant.sessionId);
      const userId = participant.userId?.toString();
      const participantId = String(participant._id);

      // The host dropped out: wait for them (services/hostPresence.ts). Nobody is promoted, and the take
      // keeps recording; each participant's own take upload replaces the old single-blob finalize here.
      if (participant.role === 'host') hostAway(io, sessionId);

      const hadScreenShare = participant.isScreenSharing;
      const additionalSourcesCopy = participant.additionalSources ? [...participant.additionalSources] : [];

      await SessionStateService.handleDisconnect(socket.id);
      socketToParticipant.delete(socket.id);
      if (participant.role === 'producer') await producerLeft(io, sessionId);

      if (hadScreenShare) {
        io.to(`studio:${sessionId}`).emit('participant-screen-share-stopped', {
          socketId: socket.id, participantId, userId, userName: participant.name,
        });
      }

      additionalSourcesCopy.forEach((source) => {
        io.to(`studio:${sessionId}`).emit('additional-source-removed', {
          socketId: socket.id, participantId, userId, sourceId: source.sourceId,
        });
      });

      io.to(`studio:${sessionId}`).emit('participant-reconnecting', {
        socketId: socket.id, userId, userName: participant.name,
      });

      const timeoutId = setTimeout(async () => {
        try {
          const current = await Participant.findById(participantId);
          if (!current || current.status === 'connected') { disconnectTimeouts.delete(socket.id); return; }

          await SessionStateService.removeParticipantAfterTimeout(participantId);
          io.to(`studio:${sessionId}`).emit('participant-timeout-removed', {
            socketId: socket.id,
            userId: userId || current.userId?.toString() || 'unknown',
            participantId,
          });
        } catch (error) {
          logger.error('Error removing participant after timeout', { participantId, error: (error as Error).message });
        } finally {
          disconnectTimeouts.delete(socket.id);
        }
      }, RECONNECTION_TIMEOUT);

      disconnectTimeouts.set(socket.id, { participantId, socketId: socket.id, timeoutId });
    } catch (error) {
      logger.error('Error handling disconnect', { socketId: socket.id, error: (error as Error).message });
    }
  });
}
