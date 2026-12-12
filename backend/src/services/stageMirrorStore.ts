import { createHash } from 'crypto';
import { studioStore } from './studioStore';

/**
 * What was last written to each LiveKit room's metadata (services/stageState.ts
 * mirrorStageToRoom), as a hash, in the studio store (Redis) so every API
 * process compares against the same value. A per-process copy let one process
 * skip a write after another process had changed the room in between, leaving
 * the stream renderer on stale (or removed) stage state. Kept with a TTL, and
 * forgotten when the session ends or a write fails, so nothing grows without bound.
 */

export const MIRROR_TTL_SECONDS = 6 * 60 * 60;

const keyOf = (sessionId: string) => `studio:stage-mirror:${sessionId}`;

/** The hash of a mirror without its send time (`at`), so only a change in what is on air counts. */
export function mirrorHash(mirror: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify({ ...mirror, at: 0 })).digest('base64url');
}

export async function mirroredHash(sessionId: string): Promise<string | null> {
  return studioStore().get(keyOf(sessionId));
}

export async function markMirrored(sessionId: string, hash: string): Promise<void> {
  await studioStore().set(keyOf(sessionId), hash, MIRROR_TTL_SECONDS);
}

export async function forgetMirror(sessionId: string): Promise<void> {
  await studioStore().del(keyOf(sessionId));
}
