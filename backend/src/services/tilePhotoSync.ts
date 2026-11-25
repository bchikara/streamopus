import { RoomServiceClient } from 'livekit-server-sdk';
import { getIOSafe } from './socketService';
import { findSessionRole } from './sessionAccess';
import { livekitConfig } from './livekitServer';
import { participantMetadata } from '../utils/tilePhoto';
import { logger } from '../utils/logger';

/**
 * A photo changed (Settings) while its owner is in a studio: their tile shows
 * it now, not at the next join. The studios they are in are the ones their
 * open sockets joined; the metadata is written whole with their role there.
 * Best effort: a room they are not in simply refuses.
 */
export async function pushTilePhoto(userId: string, picture: string | null | undefined): Promise<void> {
  const io = getIOSafe();
  if (!io) return;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  const rooms = new Set<string>();
  for (const s of sockets) s.rooms.forEach((r) => { const m = /^studio:([0-9a-f]{24})$/.exec(r); if (m) rooms.add(m[1]); });
  if (!rooms.size) return;
  const { apiKey, apiSecret, host } = livekitConfig();
  const client = new RoomServiceClient(host, apiKey, apiSecret);
  for (const sessionId of rooms) {
    const access = await findSessionRole(sessionId, userId);
    if (!access) continue;
    await client.updateParticipant(sessionId, userId, { metadata: participantMetadata(access.role, picture) })
      .catch((e: Error) => logger.debug('Tile photo: not in the LiveKit room', { sessionId, error: e.message }));
  }
}
