import { RoomServiceClient } from 'livekit-server-sdk';
import { livekitConfig } from './livekitServer';
import { readBreakouts } from './breakouts';
import { breakoutRoomName } from '../utils/breakouts';
import { logger } from '../utils/logger';

/**
 * LiveKit tokens and removed people (security review M2).
 *
 * A join token lives LIVEKIT_TOKEN_TTL_SECONDS. LiveKit hands connected
 * clients fresh tokens by itself, and a client that lost the room for good
 * rejoins with a new one from /api/livekit/token (frontend hooks/useAutoRejoin.ts),
 * so a short life costs nothing. A token cannot be revoked, so after a
 * removal the person is taken out of the main room and every breakout room
 * again at intervals until any token they could still hold has expired
 * (LiveKit's own refreshed tokens live under 15 minutes too). New tokens are
 * refused at once: the person is off the crew and on `Session.removed`.
 */

export const LIVEKIT_TOKEN_TTL_SECONDS = 15 * 60;

/** When to take a removed person out of the rooms again, in ms after the removal: past every token they may hold. */
export function keepOutSchedule(firstMs = 15_000, ttlSeconds = LIVEKIT_TOKEN_TTL_SECONDS): number[] {
  const end = ttlSeconds * 1000 + 60_000;
  const out = [firstMs];
  for (let at = 60_000; at < end; at += 120_000) if (at > firstMs) out.push(at);
  out.push(end);
  return out;
}

/** True when the person was removed from the session (no token for them, whatever else says). */
export const wasRemoved = (session: { removed?: unknown[] | null }, userId: string): boolean =>
  (session.removed ?? []).some((r) => String(r) === String(userId));

async function removeEverywhere(sessionId: string, userId: string): Promise<void> {
  const { apiKey, apiSecret, host } = livekitConfig();
  const client = new RoomServiceClient(host, apiKey, apiSecret);
  const state = await readBreakouts(sessionId).catch(() => null);
  const rooms = [sessionId, ...(state?.rooms ?? []).map((r) => breakoutRoomName(sessionId, r.id))];
  for (const room of rooms) {
    try {
      await client.removeParticipant(room, userId);
      logger.info('Removed person taken out of the video room', { room, userId });
    } catch (error) {
      // Not in that room right now (never joined it, or already gone).
      logger.debug('Remove: not in the LiveKit room', { room, userId, error: (error as Error).message });
    }
  }
}

/**
 * Takes a removed person out of the video rooms now-ish (after the grace that
 * lets their own browser stop and upload) and again until their tokens expire.
 * In-process timers: a restart in that window drops the later passes.
 */
export function keepOutOfRooms(sessionId: string, userId: string, firstMs = 15_000): void {
  for (const at of keepOutSchedule(firstMs)) {
    const timer = setTimeout(() => { void removeEverywhere(sessionId, userId); }, at);
    timer.unref?.();
  }
}
