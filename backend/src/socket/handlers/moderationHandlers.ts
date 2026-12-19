import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';

import Session from '../../models/Session';
import Participant from '../../models/Participant';
import { findSessionRole } from '../../services/sessionAccess';
import { broadcastStage, endTalksOf } from '../../services/stageState';
import { keepOutOfRooms } from '../../services/livekitKick';
import { setGuestCan, setMayUnmute, type GuestKey } from '../../services/guestPermissions';
import { runsSession } from './access';
import { logger } from '../../utils/logger';
import { revokeCamerasQuietly } from '../../services/phoneCamera';
import { dropFromCrew, sessionSocketsOf } from '../../services/crewRoom';
import { presenterRoom } from '../../services/presenterFeed';

/**
 * The host and producers moderating people in the room (Meet, Zoom and
 * StreamYard model): mute someone's mic or turn off their camera (never turn
 * them on: only the person can do that), and remove someone. A removed
 * person is taken off the crew and the stage, out of the LiveKit room, and
 * kept out: the join link no longer lets them back in for this session.
 *
 * A producer can moderate guests; only the host can moderate a producer;
 * nobody can moderate the host or themselves.
 *
 * Also what guests may do at all (services/guestPermissions.ts): share a
 * screen, chat, unmute themselves. While guests cannot unmute themselves, the
 * host asks one person to unmute (Zoom's "Ask to unmute"); muting them again
 * takes that back.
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

export function registerModerationHandlers(io: Server, socket: Socket): void {
  socket.on('participant:mute', async (data: Target & { kind: 'mic' | 'camera' }) => {
    try {
      if (data?.kind !== 'mic' && data?.kind !== 'camera') return;
      if (!(await authorise(socket, data))) return;
      io.to(`user:${data.userId}`).emit('host-mute-request', { sessionId: data.sessionId, kind: data.kind });
      if (data.kind === 'mic') {
        await setMayUnmute(data.sessionId, data.userId, false);
        await broadcastStage(io, data.sessionId);
      }
    } catch (error) {
      logger.error('Mute failed', { sessionId: data?.sessionId, error: (error as Error).message });
    }
  });

  socket.on('participant:ask-unmute', async (data: Target) => {
    try {
      if ((await authorise(socket, data))?.targetRole !== 'guest') return;
      await setMayUnmute(data.sessionId, data.userId, true);
      await broadcastStage(io, data.sessionId);
      io.to(`user:${data.userId}`).emit('host-unmute-invite', { sessionId: data.sessionId });
    } catch (error) {
      logger.error('Ask to unmute failed', { sessionId: data?.sessionId, error: (error as Error).message });
    }
  });

  socket.on('guests:set', async (data: { sessionId: string } & Partial<Record<GuestKey, boolean>>) => {
    try {
      if (!(await runsSession(socket, data?.sessionId))) return;
      const can = await setGuestCan(data.sessionId, data);
      if (!can) return;
      await broadcastStage(io, data.sessionId);
      logger.info('Guest permissions changed', { sessionId: data.sessionId, ...can, by: (socket.data as { userId?: string }).userId });
    } catch (error) {
      logger.error('Guest permissions change failed', { sessionId: data?.sessionId, error: (error as Error).message });
    }
  });

  socket.on('participant:remove', async (data: Target) => {
    try {
      if (!(await authorise(socket, data))) return;
      const { sessionId, userId } = data;
      await Session.updateOne(
        { _id: sessionId },
        { $pull: { crew: { userId: new mongoose.Types.ObjectId(userId) }, stage: userId, stageAsk: userId, mayUnmute: new mongoose.Types.ObjectId(userId) }, $addToSet: { removed: new mongoose.Types.ObjectId(userId) } },
      );
      // Out of the crew and presenter rooms now, on every instance (services/crewRoom.ts): a removed producer
      // gets no more crew-only events (transcript lines, stream health, Stream chat) during the grace below.
      await dropFromCrew(io, sessionId, userId, [presenterRoom(sessionId)]);
      await endTalksOf(sessionId, userId);
      // Their phone camera goes with them, at once (services/phoneCamera.ts).
      revokeCamerasQuietly({ sessionId, userId }, 'removed');
      // Their own browser stops and uploads its recording, then leaves; the room drop is the backstop.
      io.to(`user:${userId}`).emit('removed-from-session', { sessionId });
      await Participant.updateMany({ sessionId, userId, status: { $ne: 'left' } }, { $set: { status: 'left', leftAt: new Date() } });
      io.to(`studio:${sessionId}`).emit('participant-left', { userId, socketId: '', participantId: '', isPermanent: true });
      await broadcastStage(io, sessionId);
      // Backstop for a modified client that stays: its sockets stop receiving the studio's broadcasts
      // (chat, stage, crew reports). Uploads go over REST, so the 15 s grace is only for its own leave.
      setTimeout(() => {
        void sessionSocketsOf(io, sessionId, userId).then((list) => { for (const x of list) x.leave(`studio:${sessionId}`); }).catch(() => undefined);
      }, 15000);
      // Out of the video room (main and breakouts) after the same grace, and again until any token they hold expires.
      keepOutOfRooms(sessionId, userId, 15000);
      logger.info('Participant removed', { sessionId, userId, by: (socket.data as { userId?: string }).userId });
    } catch (error) {
      logger.error('Remove failed', { sessionId: data?.sessionId, error: (error as Error).message });
    }
  });
}
