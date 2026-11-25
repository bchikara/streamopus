/**
 * Studio Mode's lined-up scene (OBS Preview), shared by the crew: the host and
 * every producer see the same "Next" scene and either can send it live with
 * Transition. Whether a person works in Studio Mode stays their own view
 * setting; the pick itself is the crew's.
 *
 * Rules (pure, so services/__checks__ can run them with nothing started):
 * - only the host or a producer may line up or clear a scene;
 * - the scene must be in the setup that is live now, and not the one on air;
 * - a pick stops counting once the live setup changes, its scene leaves the
 *   setup, or it goes on air (Transition ran scene:set);
 * - guests never receive it (services/stageView.ts guestStageView).
 */

export interface NextScene {
  setupId: string;
  sceneId: string;
  /** Who lined it up (user id) and their name, for "Lined up by Yash". */
  by: string;
  byName: string;
  at: number;
}

/** The live setup as far as these rules care: which one, what is on air, which scenes it has. */
export interface LiveSetupView { setupId: string; sceneId: string; scenes: ReadonlyArray<{ id: string }> }

export type NextRole = 'host' | 'producer' | 'guest' | null;

export const mayLineUp = (role: NextRole): boolean => role === 'host' || role === 'producer';

const MAX_NAME = 80;

/** A stored value read back, or null when it is not a lined-up scene. */
export function readNextScene(raw: unknown): NextScene | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.setupId !== 'string' || typeof v.sceneId !== 'string' || typeof v.by !== 'string') return null;
  if (!v.setupId || !v.sceneId || !v.by) return null;
  return {
    setupId: v.setupId, sceneId: v.sceneId, by: v.by,
    byName: typeof v.byName === 'string' ? v.byName.slice(0, MAX_NAME) : '',
    at: typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : 0,
  };
}

/** The pick if it still counts against what is live now, else null (it should be cleared). */
export function currentNext(next: NextScene | null, live: LiveSetupView | null): NextScene | null {
  if (!next || !live) return null;
  if (next.setupId !== live.setupId) return null;
  if (next.sceneId === live.sceneId) return null;
  return live.scenes.some((s) => s.id === next.sceneId) ? next : null;
}

export type LineUpResult = { ok: true; next: NextScene | null } | { ok: false; error: string };

/**
 * A crew member asks to line up `sceneId` (or clear the pick with null).
 * Lining up the scene already on air clears the pick: there is nothing to send.
 */
export function lineUp(o: { role: NextRole; live: LiveSetupView | null; sceneId: unknown; by: string; byName: string; now: number }): LineUpResult {
  if (!mayLineUp(o.role)) return { ok: false, error: 'Only the host or a producer can line up a scene.' };
  if (o.sceneId === null) return { ok: true, next: null };
  if (typeof o.sceneId !== 'string' || !o.sceneId) return { ok: false, error: 'Pick a scene to line up.' };
  if (!o.live) return { ok: false, error: 'No setup is live, so there is no scene to line up.' };
  if (!o.live.scenes.some((s) => s.id === o.sceneId)) return { ok: false, error: 'That scene is not in the live setup.' };
  if (o.sceneId === o.live.sceneId) return { ok: true, next: null };
  return { ok: true, next: { setupId: o.live.setupId, sceneId: o.sceneId, by: o.by, byName: o.byName.slice(0, MAX_NAME), at: o.now } };
}
