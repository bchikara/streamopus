import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import { announceTakeEnd, endAbsence, finishTakeEnd, HOST_GRACE_MS, hostAwaySince } from '../../services/hostPresence';
import { producerMayEndSession } from '../../utils/producerControl';
import { hostsSession, roleIn, socketUserId } from './access';
import { endMeetingOf } from '../../services/meetingLive';
import { broadcastStage } from '../../services/stageState';
import { endOnAir, overlayAtRest } from '../../services/showEnd';
import { noticeHostOfRecap } from '../../services/recap/hostRecapNotice';
import { endMeetingRecording } from '../../services/meetingRecording';

/** The host ends the session; a producer may too once the host has been gone past the grace period (services/hostPresence.ts). */
async function mayEnd(socket: Socket, sessionId: string): Promise<'host' | 'producer' | null> {
  const role = await roleIn(socket, sessionId);
  if (role === 'host') return 'host';
  if (role === 'producer' && producerMayEndSession({ hostAwaySince: hostAwaySince(sessionId), now: Date.now(), graceMs: HOST_GRACE_MS })) return 'producer';
  return null;
}

/** Everything the end does after the room was told: recordings and streams stopped, the session marked ended. */
async function finishEnd(io: Server, socket: Socket, sessionId: string, by: 'host' | 'producer', takeRan: boolean): Promise<void> {
  if (takeRan) await finishTakeEnd(io, sessionId);
  // A recorded meeting's composite (services/meetingRecording.ts): stopped, saved, the chat told; a no-op when nothing records.
  await endMeetingRecording(sessionId, io);
  await endMeetingOf(sessionId);
  // Ending while live ends the stream too (StreamYard's End broadcast): egress stopped, live setup and show cleared.
  const { setupId } = await endOnAir(io, sessionId);
  await SessionStateService.updateSessionStatus(sessionId, 'ended');
  // The host was away and never pressed End: tell them where the recap is.
  if (by === 'producer') void noticeHostOfRecap(sessionId, socketUserId(socket) ?? null);
  // The stream renderer gets the ended stage (nothing on it); overlay links go back to the setup at rest.
  await broadcastStage(io, sessionId);
  await overlayAtRest(setupId);
  const activeParticipants = await SessionStateService.getActiveParticipants(sessionId);
  for (const p of activeParticipants) {
    await SessionStateService.updateParticipantStatus(String(p._id), 'left');
  }
}

export function registerSessionHandlers(io: Server, socket: Socket): void {
  socket.on('check-session-state', async (data: { sessionId: string; userId: string }) => {
    const { sessionId } = data;
    const userId = socketUserId(socket) ?? '';
    try {
      if (!(await roleIn(socket, sessionId))) return;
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
      if (!(await hostsSession(socket, sessionId))) return;
      await SessionStateService.updateSessionStatus(sessionId, 'active');
      io.to(`studio:${sessionId}`).emit('session-started', { sessionId });
    } catch (error) {
      logger.error('Error starting session', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('end-session', async (sessionId: string, ack?: unknown) => {
    const answer = typeof ack === 'function' ? (ack as (r: { ok: boolean }) => void) : () => undefined;
    const t0 = Date.now();
    try {
      const by = await mayEnd(socket, sessionId);
      if (!by) { answer({ ok: false }); return; }
      // Also stops the host's own leave-studio, sent right after this, from starting a host-away countdown.
      endAbsence(sessionId);

      // The room hears the end first: every browser stops its recorder (and so finalizes its upload) and leaves.
      // Stopping the server-side recordings and streams can take seconds, or hang when LiveKit Egress does not
      // answer, so it runs after; it used to run before and kept everyone in the studio meanwhile.
      const takeRan = await announceTakeEnd(io, sessionId);
      io.to(`studio:${sessionId}`).emit('session-ended', { sessionId, reason: by === 'host' ? 'host-ended' : 'producer-ended' });
      answer({ ok: true });
      logger.info('Session end announced', { sessionId, by, ms: Date.now() - t0 });
      await finishEnd(io, socket, sessionId, by, takeRan);
      logger.info('Session end finished', { sessionId, ms: Date.now() - t0 });
    } catch (error) {
      answer({ ok: false });
      logger.error('Error ending session', { sessionId, error: (error as Error).message });
    }
  });
}
