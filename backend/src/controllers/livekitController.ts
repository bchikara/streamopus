import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { findSessionRole } from '../services/sessionAccess';

function livekitConfig() {
  return {
    apiKey: process.env.LIVEKIT_API_KEY || 'devkey',
    apiSecret: process.env.LIVEKIT_API_SECRET || 'secret',
    wsUrl: process.env.LIVEKIT_WS_URL || 'ws://localhost:7880',
    // The server SDK needs an http(s) address; a bare host:port made every egress call fail with "Invalid URL".
    host: (process.env.LIVEKIT_WS_URL || 'ws://localhost:7880').replace(/^ws(s?):\/\//, 'http$1://'),
  };
}

export const generateToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { AccessToken } = await import('livekit-server-sdk');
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
    const resolvedName = name || participantName || resolvedIdentity;

    const { apiKey, apiSecret, wsUrl } = livekitConfig();
    const at = new AccessToken(apiKey, apiSecret, {
      identity: resolvedIdentity,
      name: resolvedName,
      metadata: JSON.stringify({ role: access.role }),
      ttl: '6h',
    });
    at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true, canPublishData: true });
    const token = await at.toJwt();

    res.json({ token, wsUrl });
  } catch (error) {
    logger.error('LiveKit token generation failed', error as Error);
    res.status(500).json({ error: 'Failed to generate token' });
  }
};

export const startEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { EgressClient, StreamOutput, EncodingOptions } = await import('livekit-server-sdk');
    const { roomName, destinations, format } = req.body as {
      roomName: string;
      destinations: Array<{ url: string; streamKey: string }>;
      /** 'portrait' = the 9:16 version at 1080x1920 (TikTok, Reels, Shorts); 'square' = 1:1 at 1080x1080. */
      format?: string;
    };
    const canvas = format === 'portrait' ? { layout: 'portrait', width: 1080, height: 1920 } : format === 'square' ? { layout: 'square', width: 1080, height: 1080 } : null;

    if (!roomName || !destinations?.length) {
      res.status(400).json({ error: 'roomName and destinations are required' });
      return;
    }
    const access = await findSessionRole(roomName, req.user?.userId);
    if (access?.role !== 'host' && access?.role !== 'producer') {
      res.status(403).json({ error: 'Only the host or a producer can start a stream' });
      return;
    }

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const streamUrls = destinations.map(d =>
      d.streamKey ? `${d.url.replace(/\/$/, '')}/${d.streamKey}` : d.url
    );

    // Cue's own renderer (stage only, branded) when configured; LiveKit's default grid otherwise.
    // The template reads `layout` to choose the canvas; each canvas is its own egress at its own size.
    const info = await egressClient.startRoomCompositeEgress(roomName, new StreamOutput({ urls: streamUrls }), {
      layout: canvas?.layout ?? 'stage',
      ...(env.EGRESS_TEMPLATE_URL ? { customBaseUrl: env.EGRESS_TEMPLATE_URL } : {}),
      ...(canvas ? { encodingOptions: new EncodingOptions({ width: canvas.width, height: canvas.height, framerate: 30, videoBitrate: 4500, audioBitrate: 128 }) } : {}),
    });
    logger.info('LiveKit egress started', { roomName, egressId: info.egressId, format: canvas?.layout ?? 'landscape' });
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress start failed', error as Error);
    res.status(500).json({ error: (error as Error).message || 'Failed to start egress' });
  }
};

export const stopEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { EgressClient } = await import('livekit-server-sdk');
    const { egressId } = req.body as { egressId: string };

    if (!egressId) {
      res.status(400).json({ error: 'egressId is required' });
      return;
    }

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const info = await egressClient.stopEgress(egressId);
    logger.info('LiveKit egress stopped', { egressId });
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress stop failed', error as Error);
    res.status(500).json({ error: (error as Error).message || 'Failed to stop egress' });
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

    if (!egressId) {
      res.status(400).json({ error: 'egressId is required' });
      return;
    }

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const info = await egressClient.updateStream(egressId, addUrls, removeUrls);
    logger.info('LiveKit egress updated', { egressId, added: addUrls.length, removed: removeUrls.length });
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress update failed', error as Error);
    res.status(500).json({ error: (error as Error).message || 'Failed to update egress' });
  }
};

export const listEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { EgressClient } = await import('livekit-server-sdk');
    const { roomName } = req.query as { roomName: string };

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const list = await egressClient.listEgress({ roomName });
    res.json({ egress: list });
  } catch (error) {
    logger.error('LiveKit egress list failed', error as Error);
    res.status(500).json({ error: (error as Error).message || 'Failed to list egress' });
  }
};
