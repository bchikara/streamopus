import { Request, Response } from 'express';
import { logger } from '../utils/logger';

function livekitConfig() {
  return {
    apiKey: process.env.LIVEKIT_API_KEY || 'devkey',
    apiSecret: process.env.LIVEKIT_API_SECRET || 'secret',
    wsUrl: process.env.LIVEKIT_WS_URL || 'ws://localhost:7880',
    host: (process.env.LIVEKIT_WS_URL || 'ws://localhost:7880').replace(/^wss?:\/\//, ''),
  };
}

export const generateToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { AccessToken } = await import('livekit-server-sdk');
    const { roomName, participantName } = req.body;

    if (!roomName || !participantName) {
      res.status(400).json({ error: 'roomName and participantName are required' });
      return;
    }

    const { apiKey, apiSecret, wsUrl } = livekitConfig();
    const at = new AccessToken(apiKey, apiSecret, { identity: participantName, ttl: '6h' });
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
    const { EgressClient, StreamOutput } = await import('livekit-server-sdk');
    const { roomName, destinations } = req.body as {
      roomName: string;
      destinations: Array<{ url: string; streamKey: string }>;
    };

    if (!roomName || !destinations?.length) {
      res.status(400).json({ error: 'roomName and destinations are required' });
      return;
    }

    const { apiKey, apiSecret, host } = livekitConfig();
    const egressClient = new EgressClient(host, apiKey, apiSecret);

    const streamUrls = destinations.map(d =>
      d.streamKey ? `${d.url.replace(/\/$/, '')}/${d.streamKey}` : d.url
    );

    const info = await egressClient.startRoomCompositeEgress(roomName, new StreamOutput({ urls: streamUrls }));
    logger.info('LiveKit egress started', { roomName, egressId: info.egressId });
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error: any) {
    logger.error('LiveKit egress start failed', error as Error);
    res.status(500).json({ error: error.message || 'Failed to start egress' });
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
  } catch (error: any) {
    logger.error('LiveKit egress stop failed', error as Error);
    res.status(500).json({ error: error.message || 'Failed to stop egress' });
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
  } catch (error: any) {
    logger.error('LiveKit egress update failed', error as Error);
    res.status(500).json({ error: error.message || 'Failed to update egress' });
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
  } catch (error: any) {
    logger.error('LiveKit egress list failed', error as Error);
    res.status(500).json({ error: error.message || 'Failed to list egress' });
  }
};
