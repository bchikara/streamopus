import { Request, Response } from 'express';
import { previewPresets } from '../services/streamEncoding';
import { logger } from '../utils/logger';

/** POST /api/setups/presets/preview {quality, destinations: [{platform, preset, format, rtmpUrl?}]} -> settings and warnings per destination. */
export async function previewStreamPresets(req: Request, res: Response): Promise<void> {
  try {
    res.json({ success: true, ...(await previewPresets(String(req.user?.userId), req.body)) });
  } catch (error) {
    logger.error('Stream preset preview failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not work out the stream settings. Try again.' });
  }
}
