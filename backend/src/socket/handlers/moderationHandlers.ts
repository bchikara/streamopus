import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import { RoomServiceClient } from 'livekit-server-sdk';

import Session from '../../models/Session';
import Participant from '../../models/Participant';
import { findSessionRole } from '../../services/sessionAccess';
import { broadcastStage, endTalksOf } from '../../services/stageState';
import { livekitConfig } from '../../services/livekitServer';
import { logger } from '../../utils/logger';

/**
 * The host and producers moderating people in the room (Meet, Zoom and
 * StreamYard model): mute someone's mic or turn off their camera (never turn
 * them on: only the person can do that), and remove someone. A removed
 * person is taken off the crew and the stage, out of the LiveKit room, and
 * kept out: the join link no longer lets them back in for this session.
 *
 * A producer can moderate guests; only the host can moderate a producer;
 * nobody can moderate the host or themselves.
 */

type Target = { sessionId: string; userId: string };

async function authorise(socket: Socket, t: Target): Promise<{ targetRole: 'producer' | 'guest' } | null> {
  const me = (socket.data as { userId?: string }).userId;
  if (!me || !t?.userId || t.userId === me || !mongoose.Types.ObjectId.isValid(t.userId)) return null;
  const mine = await findSessionRole(t.sessionId, me);
  if (mine?.role !== 'host' && mine?.role !== 'producer') return null;
  const theirs = mine.session.crew?.find((c) => String(c.userId) === t.userId)?.role;
  if (!theirs) return null;
  if (theirs === 'producer' && mine.role !== 'host') return null;
  return { targetRole: theirs };
}

async function removeFromRoom(sessionId: string, userId: string): Promise<void> {
  try {
    const { apiKey, apiSecret, host } = livekitConfig();
    await new RoomServiceClient(host, apiKey, apiSecret).removeParticipant(sessionId, userId);
  } catch (error) {
    // Not in the video room right now (backstage before connecting, or already gone).
    logger.debug('Remove: not in the LiveKit room', { sessionId, userId, error: (error as Error).message });
  }
}

export function registerModerationHandlers(io: Server, socket: Socket): void {
  socket.on('participant:mute', async (data: Target & { kind: 'mic' | 'camera' }) => {
    try {
      if (data?.kind !== 'mic' && data?.kind !== 'camera') return;
      if (!(await authorise(socket, data))) return;
      io.to(`user:${data.userId}`).emit('host-mute-request', { sessionId: data.sessionId, kind: data.kind });
    } catch (error) {
      logger.error('Mute failed', { sessionId: data?.sessionId, error: (error as Error).message });
    }
  });

  socket.on('participant:remove', async (data: Target) => {
    try {
      if (!(await authorise(socket, data))) return;
      const { sessionId, userId } = data;
      await Session.updateOne(
        { _id: sessionId },
        { $pull: { crew: { userId: new mongoose.Types.ObjectId(userId) }, stage: userId }, $addToSet: { removed: new mongoose.Types.ObjectId(userId) } },
      );
      endTalksOf(sessionId, userId);
      // Their own browser stops and uploads its recording, then leaves; the room drop is the backstop.
      io.to(`user:${userId}`).emit('removed-from-session', { sessionId });
      await Participant.updateMany({ sessionId, userId, status: { $ne: 'left' } }, { $set: { status: 'left', leftAt: new Date() } });
      io.to(`studio:${sessionId}`).emit('participant-left', { userId, socketId: '', participantId: '', isPermanent: true });
      await broadcastStage(io, sessionId);
      setTimeout(() => { void removeFromRoom(sessionId, userId); }, 15000);
      logger.info('Participant removed', { sessionId, userId, by: (socket.data as { userId?: string }).userId });
    } catch (error) {
      logger.error('Remove failed', { sessionId: data?.sessionId, error: (error as Error).message });
    }
  });
}
