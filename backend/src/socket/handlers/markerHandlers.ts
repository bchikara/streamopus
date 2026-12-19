import mongoose from 'mongoose';
import { Server, Socket } from 'socket.io';
import Marker from '../../models/Marker';
import Session from '../../models/Session';
import { logger } from '../../utils/logger';
import { roleIn, runsSession, socketUserId } from './access';
import { mayRemoveMarker } from '../../utils/markerRules';
import { closedPauses } from '../../services/takeControl';
import { activeTakeMs, normalizePauses } from '../../utils/takePauses';

/**
 * Marking moments during a take (models/Marker.ts). Host and producers. The
 * time is taken here, on the server, from the take's start, so it does not
 * depend on anyone's clock. Everyone running the session sees the mark; the
 * person who made it, or the host, can take it back (utils/markerRules.ts).
 */

const MAX_PER_TAKE = 500;

export function registerMarkerHandlers(io: Server, socket: Socket): void {
  socket.on('marker:add', async (data: { sessionId: string; label?: unknown }) => {
    const sessionId = data?.sessionId;
    try {
      if (!(await runsSession(socket, sessionId))) return;
      const session = await Session.findById(sessionId).select('recordingActive recordingStartTime activeRecordingId recordingPausedAt recordingPauses');
      if (!session?.recordingActive || !session.recordingStartTime || !session.activeRecordingId) {
        socket.emit('marker-refused', { sessionId, message: 'Start recording to mark a moment.' });
        return;
      }
      const takeId = String(session.activeRecordingId);
      // This session's marks of this take only (services/markerScope.ts): a take id alone is not unique across accounts.
      const mine = { takeId, sessionId: session._id };
      if ((await Marker.countDocuments(mine)) >= MAX_PER_TAKE) {
        socket.emit('marker-refused', { sessionId, message: 'This take has the most marks it can hold.' });
        return;
      }
      const userId = (socket.data as { userId?: string }).userId;
      // On the take's finished timeline: paused stretches are not in the take (utils/takePauses.ts).
      const now = Date.now();
      const pauses = normalizePauses(closedPauses(session), session.recordingPausedAt?.getTime() ?? null, now);
      const atMs = activeTakeMs(session.recordingStartTime.getTime(), now, pauses);
      const label = typeof data.label === 'string' ? data.label.trim().slice(0, 120) : '';
      const marker = await Marker.create({ sessionId, takeId, atMs, userId, ...(label ? { label } : {}) });
      const count = await Marker.countDocuments(mine);
      io.to(`studio:${sessionId}`).emit('marker-added', { sessionId, id: String(marker._id), atMs, by: userId, count });
    } catch (error) {
      logger.error('marker:add failed', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('marker:remove', async (data: { sessionId: string; id: string }) => {
    const sessionId = data?.sessionId;
    try {
      if (!mongoose.Types.ObjectId.isValid(data?.id)) return;
      const role = await roleIn(socket, sessionId);
      const mark = await Marker.findOne({ _id: data.id, sessionId }).select('userId').lean<{ userId: unknown }>();
      if (!mark || !mayRemoveMarker(role, socketUserId(socket), mark.userId)) return;
      const removed = await Marker.findOneAndDelete({ _id: data.id, sessionId, userId: mark.userId });
      if (!removed) return;
      const count = await Marker.countDocuments({ takeId: removed.takeId, sessionId: removed.sessionId });
      io.to(`studio:${sessionId}`).emit('marker-removed', { sessionId, id: data.id, count });
    } catch (error) {
      logger.error('marker:remove failed', { sessionId, error: (error as Error).message });
    }
  });
}
