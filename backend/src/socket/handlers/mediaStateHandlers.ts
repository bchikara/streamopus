import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import { hostsSession, roleIn, socketUserId } from './access';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { setHand } from '../../services/attendeeState';
import { broadcastStage } from '../../services/stageState';
import { MAX_EXTRA_SOURCES, extraSource, isReaction } from '../../utils/mediaStatePayload';

export function registerMediaStateHandlers(io: Server, socket: Socket): void {
  socket.on('update-layout', async ({ sessionId, layout }: { sessionId: string; layout: string }) => {
    try {
      if (!(await hostsSession(socket, sessionId))) return;
      socket.to(`studio:${sessionId}`).emit('layout-changed', { layout });
    } catch (error) {
      logger.error('Error updating layout', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('camera-state-changed', async ({ sessionId, isCameraOn }: { sessionId: string; isCameraOn: boolean }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      await SessionStateService.updateMediaState(String(participant._id), { isCameraOn });
      io.to(`studio:${sessionId}`).emit('participant-camera-changed', {
        socketId: socket.id,
        participantId: String(participant._id),
        userId: participant.userId?.toString(),
        isCameraOn,
      });
    } catch (error) {
      logger.error('Error updating camera state', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('mic-state-changed', async ({ sessionId, isMicOn }: { sessionId: string; isMicOn: boolean }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      await SessionStateService.updateMediaState(String(participant._id), { isMicOn });
      io.to(`studio:${sessionId}`).emit('participant-mic-changed', {
        socketId: socket.id,
        participantId: String(participant._id),
        userId: participant.userId?.toString(),
        isMicOn,
      });
    } catch (error) {
      logger.error('Error updating mic state', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('raise-hand-changed', async ({ sessionId, hasRaisedHand }: { sessionId: string; hasRaisedHand: boolean }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      io.to(`studio:${sessionId}`).emit('participant-raise-hand-changed', {
        socketId: socket.id,
        participantId: String(participant._id),
        userId: participant.userId?.toString(),
        hasRaisedHand,
      });
      // The ordered queue the host sees (services/attendeeState.ts); raising again keeps your place.
      if (participant.userId) await setHand(sessionId, String(participant.userId), hasRaisedHand === true);
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('Error updating raise-hand state', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('send-reaction', async ({ sessionId, emoji }: { sessionId: string; emoji: string }) => {
    try {
      if (!isReaction(emoji)) return;
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      if (!(await allowOrSlowDown(socket, 'reaction', sessionId, socketUserId(socket)))) return;
      io.to(`studio:${sessionId}`).emit('participant-reaction', {
        socketId: socket.id,
        participantId: String(participant._id),
        userId: participant.userId?.toString(),
        userName: participant.name,
        emoji,
      });
    } catch (error) {
      logger.error('Error broadcasting reaction', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('screen-share-started', async ({ sessionId }: { sessionId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      await SessionStateService.updateMediaState(String(participant._id), { isScreenSharing: true });
      io.to(`studio:${sessionId}`).emit('participant-screen-share-started', {
        socketId: socket.id, participantId: String(participant._id),
        userId: participant.userId?.toString(), userName: participant.name,
      });
    } catch (error) {
      logger.error('Error handling screen-share-started', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('screen-share-stopped', async ({ sessionId }: { sessionId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      await SessionStateService.updateMediaState(String(participant._id), { isScreenSharing: false });
      io.to(`studio:${sessionId}`).emit('participant-screen-share-stopped', {
        socketId: socket.id, participantId: String(participant._id),
        userId: participant.userId,
      });
    } catch (error) {
      logger.error('Error handling screen-share-stopped', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('additional-source-added', async ({ sessionId, sourceId, sourceName, sourceType }: {
    sessionId: string; sourceId: string; sourceName: string; sourceType: 'video' | 'audio';
  }) => {
    try {
      const source = extraSource({ sourceId, sourceName, sourceType });
      if (!source) return;
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      if (!participant.additionalSources) participant.additionalSources = [];
      if (participant.additionalSources.length >= MAX_EXTRA_SOURCES) return;
      participant.additionalSources.push(source);
      await participant.save();
      io.to(`studio:${sessionId}`).emit('additional-source-added', {
        socketId: socket.id, participantId: String(participant._id),
        userId: participant.userId, ...source,
      });
    } catch (error) {
      logger.error('Error handling additional-source-added', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('additional-source-removed', async ({ sessionId, sourceId }: { sessionId: string; sourceId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || !(await roleIn(socket, sessionId))) return;
      if (participant.additionalSources) {
        participant.additionalSources = participant.additionalSources.filter(s => s.sourceId !== sourceId);
        await participant.save();
      }
      io.to(`studio:${sessionId}`).emit('additional-source-removed', {
        socketId: socket.id, participantId: String(participant._id),
        userId: participant.userId, sourceId,
      });
    } catch (error) {
      logger.error('Error handling additional-source-removed', { sessionId, error: (error as Error).message });
    }
  });
}
