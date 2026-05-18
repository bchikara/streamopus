import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import Participant from '../../models/Participant';

export function registerAudioHandlers(io: Server, socket: Socket): void {
  socket.on('update-audio-settings', async (data: {
    sessionId: string;
    targetUserId?: string;
    sourceId?: string;
    sourceType?: string;
    sourceName?: string;
    settings: { volume: number; muted: boolean };
  }) => {
    try {
      const requester = await SessionStateService.getParticipantBySocket(socket.id);
      if (!requester || requester.role !== 'host') {
        socket.emit('error', { message: 'Only host can adjust audio settings' });
        return;
      }

      const isNewFormat = !!data.sourceId;
      const identifier = isNewFormat ? data.sourceId! : data.targetUserId!;
      const userId = isNewFormat ? identifier.split('-')[0] : identifier;

      const isMongoId = /^[0-9a-fA-F]{24}$/.test(userId);
      if (isMongoId) {
        if (isNewFormat) {
          const sourceType = data.sourceType || identifier.split('-')[1] || 'camera';
          const sourceName = data.sourceName || `${sourceType} audio`;
          await Participant.updateOne(
            { sessionId: data.sessionId, userId },
            { $pull: { audioSources: { sourceId: identifier } } }
          );
          await Participant.updateOne(
            { sessionId: data.sessionId, userId },
            { $push: { audioSources: { sourceId: identifier, sourceType, sourceName, volume: data.settings.volume, muted: data.settings.muted, createdAt: new Date() } } }
          );
        } else {
          await Participant.updateOne(
            { sessionId: data.sessionId, userId },
            { $set: { audioMixingSettings: data.settings } }
          );
        }
      }

      io.to(`studio:${data.sessionId}`).emit('audio-settings-updated', {
        targetUserId: isNewFormat ? undefined : identifier,
        sourceId: isNewFormat ? identifier : undefined,
        settings: data.settings,
        updatedBy: socket.id,
      });
    } catch (error) {
      logger.error('Error updating audio settings', { sessionId: data.sessionId, error: (error as Error).message });
      socket.emit('error', { message: 'Failed to update audio settings' });
    }
  });

  socket.on('request-audio-settings', async (data: { sessionId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;

      const participants = await Participant.find({ sessionId: data.sessionId });

      const allSettings = participants
        .filter(p => p.audioMixingSettings)
        .map(p => ({ userId: p.userId?.toString() || '', settings: p.audioMixingSettings }));

      const allAudioSources = participants.flatMap(p =>
        (p.audioSources || []).map(s => ({
          sourceId: s.sourceId, sourceType: s.sourceType, sourceName: s.sourceName,
          volume: s.volume, muted: s.muted,
        }))
      );

      socket.emit('audio-settings-loaded', { settings: allSettings, audioSources: allAudioSources });
    } catch (error) {
      logger.error('Error loading audio settings', { sessionId: data.sessionId, error: (error as Error).message });
    }
  });
}
