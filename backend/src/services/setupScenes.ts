import type { ISetup } from '../models/Setup';
import { sanitizeScenes, type Scene } from '../utils/sceneSchema';
import { keepOwnPackRefs } from './packs/setupLayers';
import { setupWorkspaceId } from './setupDestinations';

/**
 * Writes edited scenes onto a setup (not saved yet): cleaned, own pack
 * references kept, and optimistic concurrency on `scenesRev`. Shared by the
 * Setups editor (PUT /api/setups/:id) and the studio's in-place editor
 * (PUT /api/sessions/:id/scenes), so both follow the same rules. `limit`
 * judges the change against the saved scenes (both cleaned the same way) and
 * returns a refusal line, or null to allow it.
 */
export type ScenesWrite = { ok: true } | { ok: false; status: 400 | 403 | 409; message: string };
export type ScenesLimit = (saved: Scene[], next: Scene[]) => string | null;

export async function applyScenes(setup: ISetup, body: { scenes?: unknown; scenesRev?: unknown; force?: unknown }, limit?: ScenesLimit): Promise<ScenesWrite> {
  const cleaned = sanitizeScenes(body.scenes);
  if (typeof cleaned === 'string') return { ok: false, status: 400, message: cleaned };
  const scenes = await keepOwnPackRefs(cleaned, await setupWorkspaceId(setup));
  // The editor says which revision it edited; a newer one on the server wins unless it forces.
  const base = body.scenesRev;
  if (typeof base === 'number' && base !== (setup.scenesRev ?? 0) && body.force !== true) {
    return { ok: false, status: 409, message: 'These scenes were changed in another tab or device.' };
  }
  if (limit) {
    const was = sanitizeScenes(Array.isArray(setup.scenes) ? JSON.parse(JSON.stringify(setup.scenes)) : []);
    const refused = limit(typeof was === 'string' ? [] : was, scenes);
    if (refused) return { ok: false, status: 403, message: refused };
  }
  setup.scenesRev = (setup.scenesRev ?? 0) + 1;
  setup.set('scenes', scenes);
  setup.markModified('scenes');
  return { ok: true };
}
