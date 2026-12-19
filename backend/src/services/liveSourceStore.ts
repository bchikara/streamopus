import Session, { type ISession } from '../models/Session';
import { liveSetup } from './stageState';
import { sessionScenes } from './sceneOverlayStore';
import type { Scene } from '../utils/sceneSchema';
import { maySlide } from '../utils/presenter';
import { roleInSession } from './sessionAccess';
import {
  applyLivePatch, keepEntries, liveLayerOf, normalizeLiveSources, startOf, type LivePatch, type LiveSource,
} from '../utils/liveSources';

/**
 * One live change to a code or 3D source (socket source:set): who may make
 * it, the layer it names in the session's setup (any scene, so the code can
 * be ready before its scene goes on), and the stored entry after it. Changes
 * to one session run one after another in this process, so two quick edits
 * never drop each other's fields. The caller broadcasts the stage.
 */

export type LiveResult = { ok: true; entry: LiveSource } | { ok: false; message: string };

const lanes = new Map<string, Promise<unknown>>();

/** Runs `fn` after the session's previous change in this process. */
function inLane<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = lanes.get(sessionId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  lanes.set(sessionId, run);
  void run.finally(() => { if (lanes.get(sessionId) === run) lanes.delete(sessionId); }).catch(() => undefined);
  return run;
}

/** The layer with this id in the scenes the session shows (the producer's session edits included). */
async function layerIn(session: ISession, layerId: string) {
  const setup = await liveSetup(String(session.userId), session.live?.setupId ? String(session.live.setupId) : undefined);
  if (!setup) return null;
  const scenes: Scene[] = sessionScenes(session, String(setup._id), setup.scenes);
  for (const s of scenes) {
    const l = liveLayerOf(s, layerId);
    if (l) return l;
  }
  return null;
}

export function setLiveSource(sessionId: string, userId: string | undefined, layerId: string, patch: LivePatch, now: () => number = Date.now): Promise<LiveResult> {
  return inLane(sessionId, async (): Promise<LiveResult> => {
    const session = await Session.findById(sessionId);
    if (!session || !userId) return { ok: false, message: 'This studio is not open.' };
    if (session.status === 'ended') return { ok: false, message: 'This show has ended.' };
    const role = roleInSession(session, userId);
    if (!maySlide(role, userId, (session.presenters ?? []).map(String))) {
      return { ok: false, message: 'Only the host, a producer or a presenter can change this source.' };
    }
    const layer = await layerIn(session, layerId);
    const start = layer ? startOf(layer) : null;
    if (!layer || !start || start.kind !== patch.kind) return { ok: false, message: 'That source is not in this show any more.' };
    const all = normalizeLiveSources(session.liveSources);
    const entry = applyLivePatch(all[layerId] ?? start, patch, now(), start);
    if (!entry) return { ok: false, message: 'That source is not in this show any more.' };
    await Session.updateOne({ _id: sessionId }, { $set: { liveSources: keepEntries(all, layerId, entry) } });
    return { ok: true, entry };
  });
}
