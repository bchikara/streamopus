import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';

export function registerPlaybackHandlers(io: Server, socket: Socket): void {
  async function resolveHostSession(providedSessionId?: string): Promise<string | null> {
    const participant = await SessionStateService.getParticipantBySocket(socket.id);
    if (!participant || (participant.role !== 'host' && participant.role !== 'producer')) return null;
    return providedSessionId || String(participant.sessionId);
  }

  socket.on('media:play', async (data: { sessionId?: string; trackId: string; trackName: string; currentTime: number; isLooping: boolean; filename?: string }) => {
    try {
      const sessionId = await resolveHostSession(data.sessionId);
      if (!sessionId) return;
      socket.to(`studio:${sessionId}`).emit('media:play', {
        trackId: data.trackId, trackName: data.trackName, currentTime: data.currentTime,
        isLooping: data.isLooping, filename: data.filename,
      });
    } catch { /* relay-only, failure is non-fatal */ }
  });

  socket.on('media:pause', async (data: { sessionId?: string; trackId: string; currentTime: number; filename?: string }) => {
    try {
      const sessionId = await resolveHostSession(data.sessionId);
      if (!sessionId) return;
      socket.to(`studio:${sessionId}`).emit('media:pause', { trackId: data.trackId, currentTime: data.currentTime, filename: data.filename });
    } catch { /* relay-only */ }
  });

  socket.on('media:seek', async (data: { sessionId?: string; trackId: string; currentTime: number; filename?: string }) => {
    try {
      const sessionId = await resolveHostSession(data.sessionId);
      if (!sessionId) return;
      socket.to(`studio:${sessionId}`).emit('media:seek', { trackId: data.trackId, currentTime: data.currentTime, filename: data.filename });
    } catch { /* relay-only */ }
  });

  socket.on('media:loop', async (data: { sessionId?: string; trackId: string; filename?: string }) => {
    try {
      const sessionId = await resolveHostSession(data.sessionId);
      if (!sessionId) return;
      socket.to(`studio:${sessionId}`).emit('media:loop', { trackId: data.trackId, filename: data.filename });
    } catch { /* relay-only */ }
  });

  socket.on('media:ended', async (data: { sessionId?: string; trackId: string; filename?: string }) => {
    try {
      const sessionId = await resolveHostSession(data.sessionId);
      if (!sessionId) return;
      socket.to(`studio:${sessionId}`).emit('media:ended', { trackId: data.trackId, filename: data.filename });
    } catch { /* relay-only */ }
  });

  socket.on('media:stop', async (data?: { sessionId?: string }) => {
    try {
      const sessionId = await resolveHostSession(data?.sessionId);
      if (!sessionId) return;
      socket.to(`studio:${sessionId}`).emit('media:stop');
    } catch { /* relay-only */ }
  });

  socket.on('media-stream-started', async (data: { sessionId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || (participant.role !== 'host' && participant.role !== 'producer') || !participant.userId) return;
      socket.to(`studio:${data.sessionId}`).emit('media-stream-started', {
        hostSocketId: socket.id,
        hostUserId: participant.userId.toString(),
      });
    } catch (error) {
      logger.error('Error handling media-stream-started', { sessionId: data.sessionId, error: (error as Error).message });
    }
  });

  socket.on('media-stream-stopped', async (data: { sessionId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || (participant.role !== 'host' && participant.role !== 'producer')) return;
      socket.to(`studio:${data.sessionId}`).emit('media-stream-stopped', { hostSocketId: socket.id });
    } catch (error) {
      logger.error('Error handling media-stream-stopped', { sessionId: data.sessionId, error: (error as Error).message });
    }
  });
}
