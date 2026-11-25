import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import Session, { ISession } from '../../models/Session';
import { broadcastStage, endTalksOf } from '../../services/stageState';
import { startProgramRecording, stopProgramRecording } from '../../services/programRecording';
import { rememberAudioOnlyTake } from '../../services/recordingMode';
import { roleIn, runsSession } from './access';

/**
 * "A take is running": sent to anyone (re)joining mid-take. Carries the take's
 * start and the server's clock now, so the joiner can place their recording on
 * the take's timeline (frontend lib/recording/takeOrigin.ts).
 */
export function recordingSyncPayload(session: ISession, sessionId: string) {
  return {
    sessionId,
    recordingInProgress: session.recordingActive || false,
    recordingStartTime: session.recordingStartTime?.getTime() || null,
    sessionStartTime: session.startedAt?.getTime() || Date.now(),
    recordingId: session.recordingActive ? session.activeRecordingId : null,
    participantJoinTime: Date.now(),
    recommendedQuality: session.recordingQuality || { videoQuality: '1080p', audioQuality: 'high' },
    // The session's mode cannot change during a take, so this is the running take's mode too.
    audioOnly: Boolean(session.audioOnly),
  };
}

export function registerRecordingHandlers(io: Server, socket: Socket): void {
  socket.on('start-recording', async (data: {
    sessionId: string;
    recordingId: string;
    recommendedQuality: { videoQuality: string; audioQuality: string };
  }) => {
    const { sessionId, recordingId, recommendedQuality } = data;
    try {
      if (!(await runsSession(socket, sessionId))) return;

      const session = await Session.findById(sessionId);
      if (!session) return;

      if (session.recordingActive) {
        socket.emit('recording-already-active', { sessionId, recordingStartTime: session.recordingStartTime?.getTime() });
        return;
      }

      session.recordingActive = true;
      session.recordingStartTime = new Date();
      session.activeRecordingId = recordingId;
      session.recordingQuality = recommendedQuality;
      await session.save();
      // The mode comes from the session, never from the caller: every client records what the server says.
      const audioOnly = Boolean(session.audioOnly);
      if (audioOnly) await rememberAudioOnlyTake(sessionId, recordingId);

      // The host's mic is now on tape: a private talk they were in has to end. Broadcasting also
      // pins the on-air scene now (off-air editing), before any edit can slip into the take.
      await endTalksOf(sessionId, String(session.userId));
      await broadcastStage(io, sessionId);

      io.to(`studio:${sessionId}`).emit('recording-started', {
        sessionId,
        recordingStartTime: session.recordingStartTime.getTime(),
        sessionStartTime: session.startedAt?.getTime() || session.recordingStartTime.getTime(),
        recommendedQuality,
        recordingId,
        audioOnly,
      });

      // The finished show, when the host asked for it. Its outcome goes to the whole room so every
      // host and producer screen agrees; a failure never stops the per-person recording.
      const program = await startProgramRecording(sessionId, recordingId);
      if (program.state !== 'off') io.to(`studio:${sessionId}`).emit('program-recording', { sessionId, recordingId, ...program });
    } catch (error) {
      logger.error('Error starting recording', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('stop-recording', async (data: { sessionId: string; recordingId: string }) => {
    const { sessionId, recordingId } = data;
    try {
      if (!(await runsSession(socket, sessionId))) return;

      const session = await Session.findById(sessionId);
      if (!session) return;

      session.recordingActive = false;
      session.recordingEndTime = new Date();
      session.activeRecordingId = undefined;
      session.recordingQuality = undefined;
      await session.save();
      await stopProgramRecording(sessionId);

      io.to(`studio:${sessionId}`).emit('recording-stopped', {
        sessionId,
        recordingEndTime: session.recordingEndTime.getTime(),
        recordingId,
      });
    } catch (error) {
      logger.error('Error stopping recording', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('query-recording-state', async (data: { sessionId: string }) => {
    const { sessionId } = data;
    try {
      if (!(await roleIn(socket, sessionId))) return;
      const session = await Session.findById(sessionId);
      if (!session) return;
      socket.emit('recording-state-sync', recordingSyncPayload(session, sessionId));
    } catch (error) {
      logger.error('Error querying recording state', { sessionId, error: (error as Error).message });
    }
  });
}
