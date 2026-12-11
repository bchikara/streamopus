import { Server, Socket } from 'socket.io';
import Session from '../../models/Session';
import { logger } from '../../utils/logger';
import { applySelect, readSelectChange, rowsOf, skipOf } from '../../utils/recordSelection';
import { broadcastStage } from '../../services/stageState';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { hostsSession, runsSession, socketUserId } from './access';

/**
 * What is recorded of each person, and the guests' mix-minus (rec-selective-mixminus; utils/recordSelection.ts).
 *  - `record:select {sessionId, person, source, recorded}`: the host only (the person who answers for what is
 *    kept), never during a take (the take's selection is fixed at its start, as its music facts are). The
 *    person must be the host, on stage or in the crew.
 *  - `mix:minus {sessionId, on}`: the host or a producer, like the Mixer.
 * Both are written to the session and everyone's stage state follows; each guest sees their own entry.
 */

const refuse = (socket: Socket, message: string) => socket.emit('record:error', { message });

interface SessionLean { userId: unknown; recordingActive?: boolean; recordSkip?: unknown; stage?: unknown[]; crew?: Array<{ userId: unknown }> }

export function registerRecordSelectHandlers(io: Server, socket: Socket): void {
  socket.on('record:select', async (data: unknown) => {
    const sessionId = (data as { sessionId?: unknown } | null)?.sessionId;
    try {
      if (typeof sessionId !== 'string' || !(await hostsSession(socket, sessionId))) { refuse(socket, 'Only the host chooses what is recorded.'); return; }
      if (!(await allowOrSlowDown(socket, 'mix', sessionId, socketUserId(socket)))) return;
      const change = readSelectChange(data);
      if (typeof change === 'string') { refuse(socket, change); return; }
      const s = await Session.findById(sessionId).select('userId recordingActive recordSkip stage crew').lean<SessionLean>();
      if (!s) return;
      if (s.recordingActive) { refuse(socket, 'What is recorded is fixed for this take. Change it after you stop.'); return; }
      const known = new Set([String(s.userId), ...(s.stage ?? []).map(String), ...(s.crew ?? []).map((c) => String(c.userId))]);
      if (!known.has(change.person)) { refuse(socket, 'That person is not in this session.'); return; }
      const next = applySelect(skipOf(s.recordSkip), change);
      // Written only while no take runs, so a take that starts meanwhile keeps the selection it stamped.
      const r = await Session.updateOne({ _id: sessionId, recordingActive: { $ne: true } }, { $set: { recordSkip: rowsOf(next) } });
      if (!r.matchedCount) { refuse(socket, 'What is recorded is fixed for this take. Change it after you stop.'); return; }
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('record:select failed', { sessionId, error: (error as Error).message });
      refuse(socket, 'That could not be changed. Try again.');
    }
  });

  socket.on('mix:minus', async (data: unknown) => {
    const d = (data ?? {}) as { sessionId?: unknown; on?: unknown };
    try {
      if (typeof d.sessionId !== 'string' || !(await runsSession(socket, d.sessionId))) { refuse(socket, 'Only the host or a producer can change what guests hear.'); return; }
      if (typeof d.on !== 'boolean') { refuse(socket, 'Say on or off.'); return; }
      if (!(await allowOrSlowDown(socket, 'mix', d.sessionId, socketUserId(socket)))) return;
      await Session.updateOne({ _id: d.sessionId }, { $set: { mixMinus: d.on } });
      await broadcastStage(io, d.sessionId);
    } catch (error) {
      logger.error('mix:minus failed', { sessionId: d.sessionId, error: (error as Error).message });
      refuse(socket, 'That could not be changed. Try again.');
    }
  });
}
