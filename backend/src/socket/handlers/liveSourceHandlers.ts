import type { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { broadcastStage } from '../../services/stageState';
import { setLiveSource } from '../../services/liveSourceStore';
import { LAYER_ID, parseLivePatch } from '../../utils/liveSources';

/**
 * The code and 3D sources driven live (tracker live-presentation-misc):
 * `source:set {sessionId, layerId, patch}` from the host, a producer or a
 * guest presenter. The change is kept on the session and the stage is sent
 * again, so the studio, guests and the stream renderer draw the same code and
 * the same view of the model. Answered by acknowledgement, else `stage-error`.
 */

type Ack = (r: { ok: boolean; message?: string }) => void;

export function registerLiveSourceHandlers(io: Server, socket: Socket): void {
  socket.on('source:set', async (data: { sessionId: string; layerId: unknown; patch: unknown }, ack?: Ack) => {
    const reply = (r: { ok: boolean; message?: string }) => {
      if (typeof ack === 'function') ack(r);
      else if (!r.ok) socket.emit('stage-error', { message: r.message });
    };
    try {
      const { sessionId, layerId } = data;
      if (typeof layerId !== 'string' || !LAYER_ID.test(layerId)) return reply({ ok: false, message: 'Pick a source.' });
      const parsed = parseLivePatch(data.patch);
      if (!parsed.ok) return reply({ ok: false, message: parsed.message });
      const userId = (socket.data as { userId?: string }).userId;
      const r = await setLiveSource(sessionId, userId, layerId, parsed.patch);
      if (!r.ok) return reply({ ok: false, message: r.message });
      reply({ ok: true });
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('source:set failed', { sessionId: data?.sessionId, error: (error as Error).message });
      reply({ ok: false, message: 'Could not change that source. Try again.' });
    }
  });
}
