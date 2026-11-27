import { Router, type Request, type Response } from 'express';
import { protect } from '../middleware/authMiddleware';
import { providerStatus } from '../services/aiProviders';
import { logger } from '../utils/logger';

/**
 * GET /api/ai-providers: which provider runs transcription, translation and
 * AI voices on this server, and whether each is ready (Settings > AI services).
 * No keys, no URLs.
 */

const router = Router();

router.get('/', protect, async (_req: Request, res: Response) => {
  try {
    const list = await providerStatus();
    res.json({ success: true, providers: list.map((p) => ({ kind: p.kind, id: p.id, label: p.label, hosted: p.hosted, ready: p.ready, ...(p.reason ? { reason: p.reason } : {}), ...(p.note ? { note: p.note } : {}) })) });
  } catch (error) {
    logger.error('ai providers status failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read the AI services' });
  }
});

export default router;
