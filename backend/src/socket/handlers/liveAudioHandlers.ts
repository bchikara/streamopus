import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import Session from '../../models/Session';
import { logger } from '../../utils/logger';
import { readAudioReport, readReports, storedReport } from '../../utils/liveAudio';
import { broadcastStage } from '../../services/stageState';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { roleIn, runsSession, socketUserId } from './access';

/**
 * Live mic processing reports and the voice-effects permission (utils/liveAudio.ts).
 *   audio:state {sessionId, report}  anyone in the session: what their own browser runs; stored under
 *                                    their own user id only (never someone else's). A guest's voice
 *                                    effect is dropped while guests may not use one.
 *   voicefx:allow {sessionId, on}    host or producer: guests may (or may no longer) use voice effects;
 *                                    turning it off clears every guest's effect at once.
 * Both answer problems on `audio:error`. Reports go to the crew in the stage state; guests see labels only.
 */

const MAX_REPORTS = 100;
const refuse = (socket: Socket, message: string) => socket.emit('audio:error', { message });

interface Lean { _id: mongoose.Types.ObjectId; audioReports?: unknown; voiceFx?: { guests?: boolean }; crew?: Array<{ userId: unknown; role?: string }> }

async function onReport(io: Server, socket: Socket, data: unknown): Promise<void> {
  const d = (data ?? {}) as { sessionId?: unknown; report?: unknown };
  const sessionId = d.sessionId;
  const role = await roleIn(socket, sessionId);
  const me = socketUserId(socket);
  if (typeof sessionId !== 'string' || !role || !me) { refuse(socket, 'You are not in this session.'); return; }
  if (!(await allowOrSlowDown(socket, 'audio', sessionId, me))) return;
  const report = readAudioReport(d.report);
  if (typeof report === 'string') { refuse(socket, report); return; }
  const s = await Session.findById(sessionId).select('audioReports voiceFx').lean<Lean>();
  if (!s) return;
  const reports = readReports(s.audioReports);
  if (!(me in reports) && Object.keys(reports).length >= MAX_REPORTS) return;
  const kept = storedReport(report, role, s.voiceFx?.guests === true);
  if (kept.fx !== report.fx) refuse(socket, 'The host has not allowed voice effects for guests.');
  if (JSON.stringify(reports[me]) === JSON.stringify(kept)) return;
  await Session.updateOne({ _id: s._id }, { $set: { [`audioReports.${me}`]: kept } });
  await broadcastStage(io, sessionId);
}

async function onAllow(io: Server, socket: Socket, data: unknown): Promise<void> {
  const d = (data ?? {}) as { sessionId?: unknown; on?: unknown };
  if (typeof d.sessionId !== 'string' || !(await runsSession(socket, d.sessionId))) { refuse(socket, 'Only the host or a producer can allow voice effects.'); return; }
  if (typeof d.on !== 'boolean') { refuse(socket, 'Say on or off.'); return; }
  if (!(await allowOrSlowDown(socket, 'audio', d.sessionId, socketUserId(socket)))) return;
  const s = await Session.findById(d.sessionId).select('audioReports crew').lean<Lean>();
  if (!s) return;
  const set: Record<string, unknown> = { 'voiceFx.guests': d.on };
  if (!d.on) {
    const guests = new Set((s.crew ?? []).filter((c) => c.role === 'guest').map((c) => String(c.userId)));
    for (const [id, r] of Object.entries(readReports(s.audioReports))) if (guests.has(id) && r.fx !== 'none') set[`audioReports.${id}.fx`] = 'none';
  }
  await Session.updateOne({ _id: s._id }, { $set: set });
  await broadcastStage(io, d.sessionId);
}

export function registerLiveAudioHandlers(io: Server, socket: Socket): void {
  socket.on('audio:state', (data: unknown) => {
    onReport(io, socket, data).catch((error: unknown) => logger.error('audio:state failed', { error: (error as Error).message }));
  });
  socket.on('voicefx:allow', (data: unknown) => {
    onAllow(io, socket, data).catch((error: unknown) => {
      logger.error('voicefx:allow failed', { error: (error as Error).message });
      refuse(socket, 'That could not be changed. Try again.');
    });
  });
}
