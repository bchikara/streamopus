import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import { closeIdleSession } from '../../services/sessionIdle';
import { endMeetingRecording } from '../../services/meetingRecording';

export const socketToParticipant = new Map<string, string>();

export const disconnectTimeouts = new Map<string, {
  participantId: string;
  socketId: string;
  timeoutId: NodeJS.Timeout;
}>();

export const RECONNECTION_TIMEOUT = 20_000;
const SESSION_IDLE_GRACE_MS = 10 * 60 * 1000;

/**
 * Ten minutes after the last person left: close the session if nobody came back. A visit before the
 * booked start that never went on air or recorded puts it back to scheduled instead of ending it
 * (services/sessionIdle.ts), so a test visit days ahead never ends the booked show. Runs on a timer,
 * outside any request, so it must never throw: the session may have been deleted meanwhile
 * (updateSessionStatus throws "Session not found"), and an unhandled rejection stops the API.
 */
async function endIfStillEmpty(io: Server, sessionId: string): Promise<void> {
  try {
    const stillActive = await SessionStateService.getActiveParticipants(sessionId);
    if (stillActive.length > 0) return;
    // Everyone left a recorded meeting: the recording stops and is saved (services/meetingRecording.ts).
    await endMeetingRecording(sessionId, io);
    if ((await closeIdleSession(sessionId)) !== 'ended') return;
    io.to(`studio:${sessionId}`).emit('session-ended', { sessionId });
  } catch (error) {
    logger.warn('Idle session not ended', { sessionId, error: (error as Error).message });
  }
}

export async function handleLeaveStudio(socket: Socket, sessionId: string, io: Server, isPermanent = false): Promise<void> {
  try {
    const participant = await SessionStateService.getParticipantBySocket(socket.id);
    // Only the session this socket is actually in, whatever the payload names.
    if (!participant || String(participant.sessionId) !== String(sessionId)) return;

    const status = isPermanent ? 'left' : 'disconnected';
    await SessionStateService.updateParticipantStatus(String(participant._id), status);

    socketToParticipant.delete(socket.id);
    socket.leave(`studio:${sessionId}`);

    socket.to(`studio:${sessionId}`).emit('participant-left', {
      socketId: socket.id,
      participantId: String(participant._id),
      userId: participant.userId?.toString(),
      isPermanent,
    });

    const isHost = participant.role === 'host';
    const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);

    if (isHost && activeParticipants.length > 0) return;

    if (activeParticipants.length === 0) {
      setTimeout(() => { void endIfStillEmpty(io, sessionId); }, SESSION_IDLE_GRACE_MS);
    }
  } catch (error) {
    logger.error('Error handling studio leave', { socketId: socket.id, sessionId, error: (error as Error).message });
  }
}
