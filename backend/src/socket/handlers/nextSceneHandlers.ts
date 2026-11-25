import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import User from '../../models/User';
import type { ISession } from '../../models/Session';
import { findSessionRole } from '../../services/sessionAccess';
import { readStageState } from '../../services/stageState';
import { emitNextScene } from '../../services/stageView';
import { saveNextScene } from '../../services/nextSceneStore';
import { lineUp } from '../../utils/nextScene';
import { socketUserId } from './access';

/**
 * Studio Mode's shared "Next" scene (utils/nextScene.ts). The host or a
 * producer lines up a scene of the live setup; the whole control room sees
 * it and either can press Transition, which sends the existing scene:set
 * (the pick clears itself once it is on air, services/nextSceneStore.ts).
 * Guests are never told: the change goes to studio:<id>:control only.
 */

async function nameOf(session: ISession, userId: string, role: string): Promise<string> {
  if (role === 'host') {
    const user = await User.findById(userId).select('name').lean();
    return user?.name ?? 'The host';
  }
  return session.crew?.find((c) => String(c.userId) === userId)?.name ?? 'A producer';
}

export function registerNextSceneHandlers(io: Server, socket: Socket): void {
  socket.on('scene:next', async ({ sessionId, sceneId }: { sessionId: unknown; sceneId: unknown }) => {
    try {
      const id = socketUserId(socket);
      if (typeof sessionId !== 'string' || !id) return;
      const access = await findSessionRole(sessionId, id);
      const state = await readStageState(sessionId);
      const scene = state?.scene ?? null;
      const live = scene ? { setupId: scene.setupId, sceneId: scene.sceneId, scenes: scene.scenes } : null;
      const byName = access && access.role !== 'guest' ? await nameOf(access.session, id, access.role) : '';
      const result = lineUp({ role: access?.role ?? null, live, sceneId, by: id, byName, now: Date.now() });
      if (!result.ok) { socket.emit('stage-error', { message: result.error }); return; }
      await saveNextScene(sessionId, result.next);
      emitNextScene(io, sessionId, result.next);
    } catch (error) {
      logger.error('scene:next failed', { sessionId, error: (error as Error).message });
    }
  });
}
