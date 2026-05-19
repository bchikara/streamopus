import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';

export function registerMediaStateHandlers(io: Server, socket: Socket): void {
  socket.on('mute-participant', async ({ sessionId, targetSocketId, type }: {
    sessionId: string; targetSocketId: string; type: 'audio' | 'video';
  }) => {
    try {
      const requester = await SessionStateService.getParticipantBySocket(socket.id);
      if (!requester || requester.role !== 'host') return;
      socket.to(targetSocketId).emit('host-mute-request', { type });
    } catch (error) {
      logger.error('Error muting participant', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('update-layout', async ({ sessionId, layout }: { sessionId: string; layout: string }) => {
    try {
      const requester = await SessionStateService.getParticipantBySocket(socket.id);
      if (!requester || requester.role !== 'host') return;
      socket.to(`studio:${sessionId}`).emit('layout-changed', { layout });
    } catch (error) {
      logger.error('Error updating layout', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('camera-state-changed', async ({ sessionId, isCameraOn }: { sessionId: string; isCameraOn: boolean }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      await SessionStateService.updateMediaState((participant._id as any).toString(), { isCameraOn });
      io.to(`studio:${sessionId}`).emit('participant-camera-changed', {
        socketId: socket.id,
        participantId: (participant._id as any).toString(),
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
      if (!participant) return;
      await SessionStateService.updateMediaState((participant._id as any).toString(), { isMicOn });
      io.to(`studio:${sessionId}`).emit('participant-mic-changed', {
        socketId: socket.id,
        participantId: (participant._id as any).toString(),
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
      if (!participant) return;
      io.to(`studio:${sessionId}`).emit('participant-raise-hand-changed', {
        socketId: socket.id,
        participantId: (participant._id as any).toString(),
        userId: participant.userId?.toString(),
        hasRaisedHand,
      });
    } catch (error) {
      logger.error('Error updating raise-hand state', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('send-reaction', async ({ sessionId, emoji }: { sessionId: string; emoji: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      io.to(`studio:${sessionId}`).emit('participant-reaction', {
        socketId: socket.id,
        participantId: (participant._id as any).toString(),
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
      if (!participant) return;
      await SessionStateService.updateMediaState((participant._id as any).toString(), { isScreenSharing: true });
      io.to(`studio:${sessionId}`).emit('participant-screen-share-started', {
        socketId: socket.id, participantId: (participant._id as any).toString(),
        userId: participant.userId?.toString(), userName: participant.name,
      });
    } catch (error) {
      logger.error('Error handling screen-share-started', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('screen-share-stopped', async ({ sessionId }: { sessionId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      await SessionStateService.updateMediaState((participant._id as any).toString(), { isScreenSharing: false });
      io.to(`studio:${sessionId}`).emit('participant-screen-share-stopped', {
        socketId: socket.id, participantId: (participant._id as any).toString(),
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
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      if (!participant.additionalSources) participant.additionalSources = [];
      participant.additionalSources.push({ sourceId, sourceName, sourceType });
      await participant.save();
      io.to(`studio:${sessionId}`).emit('additional-source-added', {
        socketId: socket.id, participantId: (participant._id as any).toString(),
        userId: participant.userId, sourceId, sourceName, sourceType,
      });
    } catch (error) {
      logger.error('Error handling additional-source-added', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('additional-source-removed', async ({ sessionId, sourceId }: { sessionId: string; sourceId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      if (participant.additionalSources) {
        participant.additionalSources = participant.additionalSources.filter(s => s.sourceId !== sourceId);
        await participant.save();
      }
      io.to(`studio:${sessionId}`).emit('additional-source-removed', {
        socketId: socket.id, participantId: (participant._id as any).toString(),
        userId: participant.userId, sourceId,
      });
    } catch (error) {
      logger.error('Error handling additional-source-removed', { sessionId, error: (error as Error).message });
    }
  });
}
