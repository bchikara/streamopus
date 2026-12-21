import { Server, Socket } from 'socket.io';
import Session from '../../models/Session';
import { logger } from '../../utils/logger';
import { broadcastStage } from '../../services/stageState';
import { waitingMessage } from '../../utils/recordingConsent';
import { closedPauses, takeControlPayload } from '../../services/takeControl';
import { countdownSeconds, liveCountdown, pauseVerdict } from '../../utils/takePauses';
import { consentGate } from './recordingHandlers';
import { controlsRecording, socketUserId } from './access';
import { HOST_ONLY_MESSAGE } from '../../utils/recordingPolicy';
import { blockedPayload, refuseForSession } from '../../services/billing/sessionGate';

/**
 * The countdown before a take and pausing a take (utils/takePauses.ts).
 * Whoever may start and stop a take may do these too (host, or a producer
 * unless the webinar's recording policy is host only: controlsRecording, the
 * same rule as start-recording). Times are the server's, so
 * every screen shows the same number and someone joining mid-countdown or
 * mid-pause sees where the room is (recording-state-sync carries both).
 *
 * The countdown is only a shared announcement: when it runs out, the browser
 * that started it sends the usual start-recording, which clears it.
 */

const room = (sessionId: string) => `studio:${sessionId}`;

function registerCountdown(io: Server, socket: Socket): void {
  socket.on('start-countdown', async (data: { sessionId: string; seconds?: unknown }) => {
    const sessionId = data?.sessionId;
    try {
      const may = await controlsRecording(socket, sessionId);
      if (may === 'refused') return void socket.emit('recording-blocked', { sessionId, waitingFor: [], message: HOST_ONLY_MESSAGE });
      if (may !== 'yes') return;
      const session = await Session.findById(sessionId);
      if (!session || session.recordingActive || session.kind === 'meeting') return;
      const now = Date.now();
      const running = liveCountdown(session.recordingCountdown, now);
      if (running && running.endsAt > now) {
        socket.emit('recording-countdown', { sessionId, ...running, serverNow: now });
        return;
      }
      // Same gates as start-recording, before anyone sees 3-2-1 for a take that cannot start.
      const locked = await refuseForSession(session, 'record');
      if (locked) return void socket.emit('recording-blocked', blockedPayload(sessionId, locked));
      const gate = await consentGate(session, sessionId);
      if (gate.ids.length) {
        socket.emit('recording-blocked', { sessionId, waitingFor: gate.ids, message: waitingMessage(gate.names) });
        await broadcastStage(io, sessionId);
        return;
      }
      const seconds = countdownSeconds(data.seconds) || 1;
      // One conditional write: a double click on Record sends two of these at once; the second finds the first's
      // countdown and is told about it, instead of failing a whole-document save on the version check.
      const claimed = await Session.updateOne(
        { _id: session._id, recordingActive: { $ne: true }, $or: [{ recordingCountdown: { $exists: false } }, { 'recordingCountdown.endsAt': { $lte: new Date(now) } }] },
        { $set: { recordingCountdown: { endsAt: new Date(now + seconds * 1000), seconds } } },
      );
      if (!claimed.modifiedCount) {
        const fresh = await Session.findById(sessionId).select('recordingCountdown').lean();
        const other = liveCountdown(fresh?.recordingCountdown, now);
        if (other) socket.emit('recording-countdown', { sessionId, ...other, serverNow: now });
        return;
      }
      io.to(room(sessionId)).emit('recording-countdown', { sessionId, endsAt: now + seconds * 1000, seconds, serverNow: now, by: socketUserId(socket) });
    } catch (error) {
      logger.error('Error starting the countdown', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('cancel-countdown', async (data: { sessionId: string }) => {
    const sessionId = data?.sessionId;
    try {
      if ((await controlsRecording(socket, sessionId)) !== 'yes') return;
      const result = await Session.updateOne(
        { _id: sessionId, recordingActive: { $ne: true }, recordingCountdown: { $exists: true } },
        { $unset: { recordingCountdown: 1 } },
      );
      if (!result.modifiedCount) return;
      io.to(room(sessionId)).emit('recording-countdown-cancelled', { sessionId, by: socketUserId(socket) });
    } catch (error) {
      logger.error('Error cancelling the countdown', { sessionId, error: (error as Error).message });
    }
  });
}

function registerPause(io: Server, socket: Socket): void {
  const change = (want: 'pause' | 'resume') => async (data: { sessionId: string; recordingId: string }) => {
    const sessionId = data?.sessionId;
    try {
      if ((await controlsRecording(socket, sessionId)) !== 'yes') return;
      const session = await Session.findById(sessionId);
      if (!session) return;
      const pausedAt = session.recordingPausedAt ? session.recordingPausedAt.getTime() : null;
      const verdict = pauseVerdict({
        recordingActive: Boolean(session.recordingActive), activeTakeId: session.activeRecordingId ?? null,
        takeId: String(data?.recordingId ?? ''), pausedAt, pauseCount: session.recordingPauses?.length ?? 0,
      }, want);
      if (!verdict.ok) {
        logger.debug('Pause change refused', { sessionId, want, reason: verdict.reason });
        return;
      }
      const now = Date.now();
      if (want === 'pause') {
        session.recordingPausedAt = new Date(now);
      } else {
        session.recordingPauses = [...closedPauses(session), { from: pausedAt as number, to: now }].map((p) => ({ from: new Date(p.from), to: new Date(p.to) }));
        session.recordingPausedAt = undefined;
      }
      await session.save();
      io.to(room(sessionId)).emit(want === 'pause' ? 'recording-paused' : 'recording-resumed', {
        sessionId, recordingId: session.activeRecordingId, recordingStartTime: session.recordingStartTime?.getTime() ?? null,
        ...takeControlPayload(session, now),
      });
      // The take clock stops or runs on in every timer source (utils/showClock.ts).
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error(`Error on ${want} recording`, { sessionId, error: (error as Error).message });
    }
  };
  socket.on('pause-recording', change('pause'));
  socket.on('resume-recording', change('resume'));
}

export function registerTakeControlHandlers(io: Server, socket: Socket): void {
  registerCountdown(io, socket);
  registerPause(io, socket);
}
