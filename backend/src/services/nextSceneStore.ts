import { readJson, updateJson } from './studioStore';
import { currentNext, readNextScene, type LiveSetupView, type NextScene } from '../utils/nextScene';

/**
 * The crew's lined-up scene (utils/nextScene.ts) for one session, in the
 * studio store (Redis) like talks, so every server instance and a backend
 * restart agree on it. A pick nobody sent goes away on its own after the TTL.
 */

export const NEXT_SCENE_TTL_SECONDS = 6 * 60 * 60;

const keyOf = (sessionId: string) => `studio:next-scene:${sessionId}`;

export async function storedNextScene(sessionId: string): Promise<NextScene | null> {
  return readNextScene(await readJson<unknown>(keyOf(sessionId), null));
}

/** Saves the pick, or clears it with null. */
export function saveNextScene(sessionId: string, next: NextScene | null): Promise<void> {
  return updateJson<unknown, void>(keyOf(sessionId), NEXT_SCENE_TTL_SECONDS, null, () => ({ next, result: undefined }));
}

/**
 * The pick as it counts against what is live now. A pick that no longer
 * counts (the setup changed, its scene was removed, or it went on air) is
 * cleared, unless someone lined up a new one in the meantime.
 */
export async function liveNextScene(sessionId: string, live: LiveSetupView | null): Promise<NextScene | null> {
  const stored = await storedNextScene(sessionId);
  const next = currentNext(stored, live);
  if (stored && !next) {
    await updateJson<unknown, void>(keyOf(sessionId), NEXT_SCENE_TTL_SECONDS, null, (raw) => {
      const now = readNextScene(raw);
      const same = now && now.at === stored.at && now.sceneId === stored.sceneId;
      return { next: same ? null : (raw ?? null), result: undefined };
    });
  }
  return next;
}
