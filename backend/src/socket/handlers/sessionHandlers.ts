import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import Session from '../../models/Session';
import { pendingJoinRequests } from './sharedState';
import { stopProgramRecording } from '../../services/programRecording';

export function registerSessionHandlers(io: Server, socket: Socket): void {
  socket.on('check-session-state', async (data: { sessionId: string; userId: string }) => {
    const { sessionId, userId } = data;
    try {
      const { session } = await SessionStateService.getSessionWithParticipants(sessionId);
      const rejoinStatus = await SessionStateService.canUserRejoin(sessionId, userId);
      socket.emit('session-state', {
        sessionId,
        state: { status: session.status, startedAt: session.startedAt, endedAt: session.endedAt },
        canRejoin: rejoinStatus.canRejoin,
        reason: rejoinStatus.reason,
        participant: rejoinStatus.participant,
      });
    } catch (error) {
      logger.error('Error checking session state', { sessionId, error: (error as Error).message });
      socket.emit('session-state', { sessionId, state: { status: 'scheduled' }, canRejoin: true });
    }
  });

  socket.on('start-session', async (sessionId: string) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || participant.role !== 'host') return;
      await SessionStateService.updateSessionStatus(sessionId, 'active');
      io.to(`studio:${sessionId}`).emit('session-started', { sessionId });
    } catch (error) {
      logger.error('Error starting session', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('end-session', async (sessionId: string) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant || participant.role !== 'host') return;

      // If recording is still active, stop it cleanly first so every participant's
      // orchestrator finalizes its upload — otherwise guests would be left recording
      // until they happen to handle session-ended.
      const session = await Session.findById(sessionId);
      if (session?.recordingActive) {
        const recordingId = session.activeRecordingId;
        session.recordingActive = false;
        session.recordingEndTime = new Date();
        session.activeRecordingId = undefined;
        session.recordingQuality = undefined;
        await session.save();
        await stopProgramRecording(sessionId);
        io.to(`studio:${sessionId}`).emit('recording-stopped', {
          sessionId,
          recordingEndTime: session.recordingEndTime.getTime(),
          recordingId: recordingId || '',
        });
      }

      await SessionStateService.updateSessionStatus(sessionId, 'ended');
      io.to(`studio:${sessionId}`).emit('session-ended', { sessionId });
      const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
      for (const p of activeParticipants) {
        await SessionStateService.updateParticipantStatus(String(p._id), 'left');
      }
      pendingJoinRequests.delete(sessionId);
    } catch (error) {
      logger.error('Error ending session', { sessionId, error: (error as Error).message });
    }
  });
}
