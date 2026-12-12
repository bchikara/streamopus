import { Server, Socket } from 'socket.io';
import Session, { type ISession } from '../../models/Session';
import { activeTakeMs, normalizePauses } from '../../utils/takePauses';
import { closedPauses } from '../../services/takeControl';
import { logger } from '../../utils/logger';
import { applySelect, MAX_TAKE_CHANGES, readSelectChange, rowsOf, skipOf, type SelectChange } from '../../utils/recordSelection';
import { broadcastStage } from '../../services/stageState';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { hostsSession, runsSession, socketUserId } from './access';

/**
 * What is recorded of each person, and the guests' mix-minus (rec-selective-mixminus; utils/recordSelection.ts).
 *  - `record:select {sessionId, person, source, recorded}`: the host only (the person who answers for what is
 *    kept), also during a take: the change is stamped on the running take at that moment of its clock, and
 *    assembly cuts the person from there (utils/recordSelection.ts streamPlan). The person must be the host,
 *    on stage or in the crew.
 *  - `mix:minus {sessionId, on}`: the host or a producer, like the Mixer.
 * Both are written to the session and everyone's stage state follows; each guest sees their own entry.
 */

const refuse = (socket: Socket, message: string) => socket.emit('record:error', { message });

const TAKE_FIELDS = 'userId recordingActive activeRecordingId recordingStartTime recordingPausedAt recordingPauses recordingTakes';

/** The running take's stamp, when a take runs and its stamp is there. */
const runningStamp = (s: ISession) => (s.recordingActive && s.activeRecordingId && s.recordingStartTime ? (s.recordingTakes ?? []).find((t) => t.takeId === s.activeRecordingId) ?? null : null);

/**
 * Stamps a change on the running take with one atomic $push (security review round 6: whole-document saves
 * raced the take's start and each other), at that moment of the take's clock (paused stretches left out).
 */
async function stampChange(s: ISession, change: SelectChange, now: number): Promise<void> {
  if (!runningStamp(s) || !s.recordingStartTime) return;
  const pauses = normalizePauses(closedPauses(s), s.recordingPausedAt?.getTime() ?? null, now);
  const atMs = Math.max(0, Math.round(activeTakeMs(s.recordingStartTime.getTime(), now, pauses)));
  await Session.updateOne(
    { _id: s._id },
    { $push: { 'recordingTakes.$[t].changes': { atMs, userId: change.person, source: change.source, recorded: change.recorded } } },
    { arrayFilters: [{ 't.takeId': s.activeRecordingId }] },
  );
}

export function registerRecordSelectHandlers(io: Server, socket: Socket): void {
  socket.on('record:select', async (data: unknown) => {
    const sessionId = (data as { sessionId?: unknown } | null)?.sessionId;
    try {
      if (typeof sessionId !== 'string' || !(await hostsSession(socket, sessionId))) { refuse(socket, 'Only the host chooses what is recorded.'); return; }
      if (!(await allowOrSlowDown(socket, 'mix', sessionId, socketUserId(socket)))) return;
      const change = readSelectChange(data);
      if (typeof change === 'string') { refuse(socket, change); return; }
      const s = await Session.findById(sessionId).select(`${TAKE_FIELDS} recordSkip stage crew`);
      if (!s) return;
      const known = new Set([String(s.userId), ...(s.stage ?? []).map(String), ...(s.crew ?? []).map((c) => String(c.userId))]);
      if (!known.has(change.person)) { refuse(socket, 'That person is not in this session.'); return; }
      // A full stamp refuses new changes rather than dropping old ones (an early "left out" must never be lost).
      if ((runningStamp(s)?.changes?.length ?? 0) >= MAX_TAKE_CHANGES) { refuse(socket, 'This take has had too many changes. Change it after you stop.'); return; }
      const after = await Session.findOneAndUpdate({ _id: sessionId }, { $set: { recordSkip: rowsOf(applySelect(skipOf(s.recordSkip), change)) } }, { new: true }).select(TAKE_FIELDS);
      // Read after the write: a take that started meanwhile either stamped this choice or gets it as a change now.
      if (after) await stampChange(after, change, Date.now());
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
