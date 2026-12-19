import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { presentUserIds } from '../../services/stageState';
import { clearTalkbacksOf, emitTalkback, setTalkbackTarget, setTalking } from '../../services/talkback';
import { normalizeTalkbackTarget } from '../../utils/producerControl';
import { roleIn, socketUserId } from './access';

/**
 * Producer push-to-talk (services/talkback.ts). Only producers talk back; the
 * host and guests use their own mics. The target is checked against who is
 * in the room, never trusted from the payload.
 */
export function registerTalkbackHandlers(io: Server, socket: Socket): void {
  socket.on('talkback:target', async ({ sessionId, to }: { sessionId: string; to: unknown }) => {
    try {
      const id = socketUserId(socket);
      if (!id || (await roleIn(socket, sessionId)) !== 'producer') return;
      const target = normalizeTalkbackTarget(to, id, await presentUserIds(io, sessionId));
      if (!target) { socket.emit('stage-error', { message: 'That person is not in the studio.' }); return; }
      await setTalkbackTarget(sessionId, id, target);
      await emitTalkback(io, sessionId);
    } catch (error) {
      logger.error('talkback:target failed', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('talkback:talk', async ({ sessionId, on }: { sessionId: string; on: unknown }) => {
    try {
      const id = socketUserId(socket);
      if (!id || (await roleIn(socket, sessionId)) !== 'producer') return;
      if (await setTalking(sessionId, id, on === true)) await emitTalkback(io, sessionId);
    } catch (error) {
      logger.error('talkback:talk failed', { sessionId, error: (error as Error).message });
    }
  });

  const forget = (sessionId: string) => {
    const id = socketUserId(socket);
    if (!id) return;
    void clearTalkbacksOf(sessionId, id)
      .then((changed) => (changed ? emitTalkback(io, sessionId) : undefined))
      .catch((error: Error) => logger.error('talkback clear failed', { sessionId, error: error.message }));
  };
  socket.on('leave-studio', (sessionId: unknown) => { if (typeof sessionId === 'string') forget(sessionId); });
  socket.on('disconnecting', () => {
    for (const room of Array.from(socket.rooms)) {
      const m = /^studio:([0-9a-f]{24})$/.exec(room);
      if (m) forget(m[1]);
    }
  });
}
