import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';

export const socketToParticipant = new Map<string, string>();

export const pendingJoinRequests = new Map<string, Array<{
  socketId: string;
  userId: string;
  userName: string;
  role: 'guest' | 'producer';
  timestamp: number;
}>>();

export const disconnectTimeouts = new Map<string, {
  participantId: string;
  socketId: string;
  timeoutId: NodeJS.Timeout;
}>();

export const RECONNECTION_TIMEOUT = 20_000;
const SESSION_IDLE_GRACE_MS = 10 * 60 * 1000;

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
      setTimeout(async () => {
        const stillActive = await SessionStateService.getActiveParticipants(sessionId);
        if (stillActive.length === 0) {
          await SessionStateService.updateSessionStatus(sessionId, 'ended');
          io.to(`studio:${sessionId}`).emit('session-ended', { sessionId });
        }
      }, SESSION_IDLE_GRACE_MS);
    }
  } catch (error) {
    logger.error('Error handling studio leave', { socketId: socket.id, sessionId, error: (error as Error).message });
  }
}
