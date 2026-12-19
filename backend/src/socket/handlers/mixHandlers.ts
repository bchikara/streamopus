import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import Session from '../../models/Session';
import { logger } from '../../utils/logger';
import { applyMixChange, normalizeMix, readMixChange } from '../../utils/programMix';
import { broadcastStage } from '../../services/stageState';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { runsSession, socketUserId } from './access';

/**
 * The studio's Mixer (utils/programMix.ts): `mix:set {sessionId, target, person?, gain?, muted?}`
 * from the host or a producer changes one channel of the program mix; everyone's stage state and
 * the stream renderer's room metadata follow (services/stageView.ts). Guests are refused, and so
 * is a person who is not in the session. Each changed field is written on its own path, so two
 * producers moving different faders at once both land.
 */

const refuse = (socket: Socket, message: string) => socket.emit('mix:error', { message });

interface SessionLean { _id: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; mix?: unknown; stage?: unknown[]; crew?: Array<{ userId: unknown }> }

export function registerMixHandlers(io: Server, socket: Socket): void {
  socket.on('mix:set', async (data: unknown) => {
    const sessionId = (data as { sessionId?: unknown } | null)?.sessionId;
    try {
      if (typeof sessionId !== 'string' || !(await runsSession(socket, sessionId))) { refuse(socket, 'Only the host or a producer can change the mix.'); return; }
      if (!(await allowOrSlowDown(socket, 'mix', sessionId, socketUserId(socket)))) return;
      const change = readMixChange(data);
      if (typeof change === 'string') { refuse(socket, change); return; }
      const s = await Session.findById(sessionId).select('userId mix stage crew').lean<SessionLean>();
      if (!s) return;
      const known = new Set([String(s.userId), ...(s.stage ?? []).map(String), ...(s.crew ?? []).map((c) => String(c.userId))]);
      const next = applyMixChange(normalizeMix(s.mix), change, known);
      if (typeof next === 'string') { refuse(socket, next); return; }
      const t = change.target;
      const base = t.kind === 'person' ? `mix.people.${t.id}` : `mix.${t.kind}`;
      const ch = t.kind === 'person' ? next.people[t.id] ?? { gain: 1, muted: false } : next[t.kind];
      await Session.updateOne({ _id: s._id }, { $set: { [`${base}.gain`]: ch.gain, [`${base}.muted`]: ch.muted } });
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('mix:set failed', { sessionId, error: (error as Error).message });
      refuse(socket, 'The mix could not be changed. Try again.');
    }
  });
}
