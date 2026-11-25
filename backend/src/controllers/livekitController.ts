import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { findSessionRole } from '../services/sessionAccess';
import { livekitConfig, syncStageToRoom } from '../services/livekitServer';
import { openStreamRun, refuseStream, settleStreams } from '../services/usage';
import { isTestStreamUrl } from './testStreamController';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { acceptableStreamUrl, streamTargets } from '../utils/streamUrl';
import { guestSources } from '../services/guestPermissions';
import { guestCanOf } from '../services/stageState';
import { guestLiveView } from '../services/liveView';
import { hostConnected } from '../services/hostPresence';
import { hostSetupGroups, type CanvasGroup } from '../services/hostSetups';
import { mayStartStream } from '../utils/producerControl';

export const generateToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { AccessToken, TrackSource } = await import('livekit-server-sdk');
    const { roomName, participantName, name } = req.body;
    if (!roomName) {
      res.status(400).json({ error: 'roomName is required' });
      return;
    }

    // A room is a session. Only its host and crew may join, and identity is
    // always the caller's own user id so nobody can appear as someone else.
    const access = await findSessionRole(String(roomName), req.user?.userId);
    if (!access) {
      res.status(403).json({ error: 'You are not on this session' });
      return;
    }
    const resolvedIdentity = String(req.user?.userId);
    const given = typeof name === 'string' && name.trim() ? name : typeof participantName === 'string' ? participantName : '';
    const resolvedName = given.trim().slice(0, 80) || resolvedIdentity;
    // The room is always the session's own id, never the caller's spelling of it.
    const room = String(access.session._id);

    const { apiKey, apiSecret, wsUrl } = livekitConfig();
    const at = new AccessToken(apiKey, apiSecret, {
      identity: resolvedIdentity,
      name: resolvedName,
      metadata: JSON.stringify({ role: access.role }),
      ttl: '6h',
    });
    // A guest's grant leaves out the screen while the host has screen sharing off for guests.
    // Producers publish only the push-to-talk mic: never a camera or a screen (owner decision 2026-11-24).
    const canPublishSources = access.role === 'guest' ? guestSources(guestCanOf(access.session)) : access.role === 'producer' ? [TrackSource.MICROPHONE] : [];
    at.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true, ...(canPublishSources.length ? { canPublishSources } : {}) });
    const token = await at.toJwt();

    // The identity goes back too: a studio tab that joined as someone else sees
    // the browser's account changed under it and stops instead of rejoining.
    // Two tabs of one account: LiveKit keeps the newer join and disconnects the
    // older with DUPLICATE_IDENTITY, which that client shows without retrying.
    res.json({ token, wsUrl, identity: resolvedIdentity });
  } catch (error) {
    logger.error('LiveKit token generation failed', error as Error);
    res.status(500).json({ error: 'Failed to generate token' });
  }
};

type Canvas = 'landscape' | 'portrait' | 'square';
/** 'portrait' = the 9:16 version at 1080x1920 (TikTok, Reels, Shorts); 'square' = 1:1 at 1080x1080. */
const CANVAS: Record<Exclude<Canvas, 'landscape'>, { layout: string; width: number; height: number }> = {
  portrait: { layout: 'portrait', width: 1080, height: 1920 },
  square: { layout: 'square', width: 1080, height: 1080 },
};

/** One egress for one canvas. Cue's own renderer (stage only, branded) when configured; LiveKit's grid otherwise. */
async function startCanvasEgress(room: string, format: Canvas, streamUrls: string[], hostId: string): Promise<{ egressId: string; status: unknown }> {
  const { EgressClient, StreamOutput, EncodingOptions } = await import('livekit-server-sdk');
  const canvas = format === 'landscape' ? null : CANVAS[format];
  const { apiKey, apiSecret, host } = livekitConfig();
  const info = await new EgressClient(host, apiKey, apiSecret).startRoomCompositeEgress(room, new StreamOutput({ urls: streamUrls }), {
    layout: canvas?.layout ?? 'stage',
    ...(env.EGRESS_TEMPLATE_URL ? { customBaseUrl: env.EGRESS_TEMPLATE_URL } : {}),
    ...(canvas ? { encodingOptions: new EncodingOptions({ width: canvas.width, height: canvas.height, framerate: 30, videoBitrate: 4500, audioBitrate: 128 }) } : {}),
  });
  logger.info('LiveKit egress started', { roomName: room, egressId: info.egressId, format });
  await openStreamRun(info.egressId, room, hostId).catch((e: Error) => logger.warn('Stream usage not opened', { error: e.message }));
  return { egressId: info.egressId, status: info.status };
}

/** Typed destinations (host) or one of the host's saved setups (host or producer), as push targets per canvas. */
async function canvasGroups(body: { destinations?: unknown; format?: string; setupId?: unknown }, hostId: string): Promise<CanvasGroup[] | string> {
  if (typeof body.setupId === 'string' && body.setupId) {
    return (await hostSetupGroups(hostId, body.setupId)) ?? 'That setup has no destinations, or it is not the host’s.';
  }
  if (!Array.isArray(body.destinations) || body.destinations.length === 0) return 'roomName and destinations are required';
  const format: Canvas = body.format === 'portrait' || body.format === 'square' ? body.format : 'landscape';
  return [{ format, destinations: body.destinations as CanvasGroup['destinations'] }];
}

export const startEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as { roomName?: string; destinations?: unknown; format?: string; setupId?: unknown };
    if (!body.roomName) { res.status(400).json({ error: 'roomName and destinations are required' }); return; }
    const access = await findSessionRole(String(body.roomName), req.user?.userId);
    const role = access?.role ?? null;
    const room = access ? String(access.session._id) : '';
    // Producers go live only with the host's saved setups and only while the host is in the studio (utils/producerControl.ts).
    const verdict = mayStartStream({ role, hostPresent: role === 'producer' ? await hostConnected(room) : true, usesHostSetup: typeof body.setupId === 'string' && Boolean(body.setupId) });
    if (!verdict.ok || !access) { res.status(verdict.ok ? 403 : verdict.status).json({ error: verdict.ok ? 'Only the host or a producer can start a stream' : verdict.message }); return; }

    // Streams are billed to the session's host.
    const hostId = String(access.session.userId);
    const refused = await refuseStream(hostId);
    if (refused) { res.status(402).json({ error: refused, limit: 'stream' }); return; }

    const groups = await canvasGroups(body, hostId);
    if (typeof groups === 'string') { res.status(400).json({ error: groups }); return; }
    const targets = groups.map((g) => ({ format: g.format, urls: streamTargets(g.destinations) }));
    if (targets.some((t) => !t.urls)) {
      res.status(400).json({ error: 'Each destination needs an rtmp, rtmps or srt address on the internet (up to 10).' });
      return;
    }

    await syncStageToRoom(room);
    const started: Array<{ format: Canvas; egressId: string; status: unknown }> = [];
    for (const t of targets) started.push({ format: t.format, ...(await startCanvasEgress(room, t.format, t.urls as string[], hostId)) });
    // Now on air: pin the scene viewers see, so edits in the editor wait for Send to air.
    const io = getIOSafe();
    if (io) await broadcastStage(io, room).catch(() => undefined);
    res.json({ egressId: started[0].egressId, status: started[0].status, egresses: started.map(({ format, egressId }) => ({ format, egressId })) });
  } catch (error) {
    logger.error('LiveKit egress start failed', error as Error);
    res.status(500).json({ error: 'The stream could not start. Try again in a minute.' });
  }
};

/**
 * Stop and update act on an egress by id, so the room it streams must be a
 * session the caller runs; otherwise anyone holding an id could end someone's
 * stream or copy it to their own server.
 */
async function egressYouRun(egressId: unknown, userId: string | undefined): Promise<boolean> {
  if (typeof egressId !== 'string' || !egressId) return false;
  const { EgressClient } = await import('livekit-server-sdk');
  const { apiKey, apiSecret, host } = livekitConfig();
  const [info] = await new EgressClient(host, apiKey, apiSecret).listEgress({ egressId }).catch(() => []);
  if (!info?.roomName) return false;
  const access = await findSessionRole(info.roomName, userId);
  return access?.role === 'host' || access?.role === 'producer';
}

export const stopEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { EgressClient } = await import('livekit-server-sdk');
    const { egressId } = req.body as { egressId: string };

    if (!(await egressYouRun(egressId, req.user?.userId))) {
      res.status(403).json({ error: 'Only the host or a producer of this session can change its stream' });
      return;
    }

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const info = await egressClient.stopEgress(egressId);
    void settleStreams().catch(() => undefined);
    logger.info('LiveKit egress stopped', { egressId });
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress stop failed', error as Error);
    res.status(500).json({ error: 'The stream could not be stopped. Try again.' });
  }
};

export const updateEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { EgressClient } = await import('livekit-server-sdk');
    const { egressId, addUrls = [], removeUrls = [] } = req.body as {
      egressId: string;
      addUrls?: string[];
      removeUrls?: string[];
    };

    if (!(await egressYouRun(egressId, req.user?.userId))) {
      res.status(403).json({ error: 'Only the host or a producer of this session can change its stream' });
      return;
    }

    if (!Array.isArray(addUrls) || !Array.isArray(removeUrls) || addUrls.length + removeUrls.length > 10 || !addUrls.every((u) => acceptableStreamUrl(u)) || !removeUrls.every((u) => typeof u === 'string')) {
      res.status(400).json({ error: 'Stream addresses must be rtmp, rtmps or srt links' });
      return;
    }

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const info = await egressClient.updateStream(egressId, addUrls, removeUrls);
    logger.info('LiveKit egress updated', { egressId, added: addUrls.length, removed: removeUrls.length });
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress update failed', error as Error);
    res.status(500).json({ error: 'The stream could not be changed. Try again.' });
  }
};

/**
 * GET /api/livekit/egress/list?roomName= — what is actually going out from this
 * session right now, for the studio's honest live chip (host and producers only).
 * A compact summary: raw EgressInfo carries BigInt fields that JSON cannot hold.
 */
/** Does the egress worker behind this stream still answer? A timeout or "unavailable" means it is gone. */
async function workerAnswers(client: { updateStream: (id: string, add: string[], remove: string[]) => Promise<unknown> }, egressId: string): Promise<boolean> {
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 2500));
  try {
    const result = await Promise.race([client.updateStream(egressId, [], []).then(() => 'ok' as const), timeout]);
    return result === 'ok';
  } catch (error) {
    const status = (error as { status?: number }).status;
    return status !== 503 && status !== 408;
  }
}

/** StreamInfo_Status.FAILED in @livekit/protocol (not re-exported by the server SDK). */
const STREAM_FAILED = 2;

export const listEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { EgressClient, EgressStatus } = await import('livekit-server-sdk');
    const roomName = String((req.query as { roomName?: string }).roomName ?? '');
    const access = await findSessionRole(roomName, req.user?.userId);
    if (!access) {
      res.status(403).json({ error: 'You are not on this session' });
      return;
    }
    const { apiKey, apiSecret, host } = livekitConfig();
    const client = new EgressClient(host, apiKey, apiSecret);
    // A private test (testStreamController) is not going out to anyone: never count it as live.
    const list = (await client.listEgress({ roomName, active: true }))
      .filter((e) => e.streamResults.length > 0 && !e.streamResults.every((r) => isTestStreamUrl(r.url)));
    // LiveKit can keep an egress "active" after its worker died (seen: 8 h after a restart), which would make the
    // studio say Live with nothing going out. Only a stream whose worker answers counts (a no-op update).
    const reachable = await Promise.all(list.map((e) => workerAnswers(client, e.egressId)));
    const streams = list
      .map((e, i) => ({
        egressId: e.egressId,
        active: e.status === EgressStatus.EGRESS_ACTIVE && reachable[i],
        destinations: e.streamResults.length,
        failing: e.streamResults.filter((r) => Number(r.status) === STREAM_FAILED).length,
        error: e.error || undefined,
      }));
    // Guests learn only whether the show is live (services/liveView.ts); stream details stay with the crew.
    if (access.role !== 'host' && access.role !== 'producer') { res.json(guestLiveView(streams)); return; }
    res.json({ streams });
  } catch (error) {
    logger.error('LiveKit egress list failed', error as Error);
    res.status(500).json({ error: 'Could not check the stream.' });
  }
};
