import { randomBytes } from 'crypto';
import { Request, Response } from 'express';
import { env } from '../config/env';
import { findSessionRole } from '../services/sessionAccess';
import { livekitConfig, syncStageToRoom } from '../services/livekitServer';
import { logger } from '../utils/logger';
import { withPublishLogin } from '../utils/mediaPublish';
import { comingSoon } from '../utils/comingSoon';

/**
 * A private test of the real stream before going public (Go live research:
 * YouTube's "check the preview in the Live Control Room", Twitch streamers
 * faking it with a test key). The same renderer and encoder as Go live, but
 * sent to Cue's own media server under a random path and played back in the
 * Go live dialog. Nobody else knows the address; it stops by itself after
 * two minutes; it is not counted as streaming time and never shows as Live.
 * Needs TEST_STREAM_RTMP_URL (where the encoder sends) and
 * TEST_STREAM_PLAYER_URL (that server's player); without them it is off.
 */

const TEST_MS = 2 * 60_000;
const running = new Map<string, { egressId: string; timer: NodeJS.Timeout }>();

export const testStreamOn = () => Boolean(env.TEST_STREAM_RTMP_URL && env.TEST_STREAM_PLAYER_URL);
/** Is a private test stream running for this room on this server? */
export const testRunning = (roomName: string): boolean => running.has(roomName);
/** A stream address that belongs to a test, so the live status can leave it out. */
export const isTestStreamUrl = (url: string) => Boolean(env.TEST_STREAM_RTMP_URL) && url.startsWith(env.TEST_STREAM_RTMP_URL);

async function client() {
  const { EgressClient } = await import('livekit-server-sdk');
  const { apiKey, apiSecret, host } = livekitConfig();
  return new EgressClient(host, apiKey, apiSecret);
}

async function stopRoom(roomName: string): Promise<void> {
  const t = running.get(roomName);
  if (!t) return;
  running.delete(roomName);
  clearTimeout(t.timer);
  await (await client()).stopEgress(t.egressId).catch(() => undefined);
}

async function mayRun(req: Request, roomName: string): Promise<boolean> {
  const access = await findSessionRole(roomName, req.user?.userId);
  return access?.role === 'host' || access?.role === 'producer';
}

/** POST /api/livekit/egress/test {roomName, format?} */
export const startTestStream = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!testStreamOn()) { res.status(404).json({ error: comingSoon('Private test streams', true) }); return; }
    const { roomName, format } = req.body as { roomName?: string; format?: string };
    if (!roomName || !(await mayRun(req, roomName))) { res.status(403).json({ error: 'Only the host or a producer can test the stream' }); return; }
    await stopRoom(roomName);
    await syncStageToRoom(roomName);
    const { StreamOutput, EncodingOptions } = await import('livekit-server-sdk');
    const portrait = format === 'portrait';
    const key = `test-${randomBytes(12).toString('hex')}`;
    const base = env.TEST_STREAM_RTMP_URL.replace(/\/$/, '');
    const info = await (await client()).startRoomCompositeEgress(roomName, new StreamOutput({ urls: [withPublishLogin(`${base}/${key}`, env.MEDIA_PUBLISH_USER, env.MEDIA_PUBLISH_PASS)] }), {
      layout: portrait ? 'portrait' : 'stage',
      ...(env.EGRESS_TEMPLATE_URL ? { customBaseUrl: env.EGRESS_TEMPLATE_URL } : {}),
      ...(portrait ? { encodingOptions: new EncodingOptions({ width: 1080, height: 1920, framerate: 30, videoBitrate: 4500, audioBitrate: 128 }) } : {}),
    });
    const timer = setTimeout(() => void stopRoom(roomName), TEST_MS);
    running.set(roomName, { egressId: info.egressId, timer });
    logger.info('Test stream started', { roomName, egressId: info.egressId });
    res.json({ egressId: info.egressId, playerUrl: `${env.TEST_STREAM_PLAYER_URL.replace(/\/$/, '')}/${key}/`, stopsAt: Date.now() + TEST_MS });
  } catch (error) {
    // LiveKit streams only a room someone is in.
    if ((error as { status?: number }).status === 404) {
      res.status(409).json({ error: 'Join the studio first: the test shows what is in the room.' });
      return;
    }
    logger.error('Test stream start failed', error as Error);
    // The host sees why (as Go live does): usually no egress worker, or the room is empty.
    res.status(500).json({ error: 'The test stream did not start. Try again in a minute.' });
  }
};

/** POST /api/livekit/egress/test/stop {roomName} */
export const stopTestStream = async (req: Request, res: Response): Promise<void> => {
  const { roomName } = req.body as { roomName?: string };
  if (!roomName || !(await mayRun(req, roomName))) { res.status(403).json({ error: 'Only the host or a producer can stop the test' }); return; }
  await stopRoom(roomName);
  res.json({ ok: true });
};

/** GET /api/livekit/egress/test: is this server set up for tests (the dialog shows the button only then). */
export const testStreamAvailable = (_req: Request, res: Response): void => { res.json({ available: testStreamOn() }); };
