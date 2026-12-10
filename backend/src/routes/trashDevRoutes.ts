import express, { type Request, type Response } from 'express';
import { protect } from '../middleware/authMiddleware';
import { purgeExpired } from '../services/trash/purge';
import { expireExports } from '../services/contentExport/store';
import { logger } from '../utils/logger';
import { runLifecycleTick } from '../services/lifecycle/tick';

/**
 * Time hooks for browser tests (/api/dev/time, mounted only outside
 * production in server.ts): run the Trash's 30-day purge or the content
 * export's 7-day expiry as if `aheadDays` had passed, instead of waiting,
 * and the hourly lifecycle and renewal reminder email pass now.
 * The same functions the hourly queue passes run.
 */
const router = express.Router();
router.use(protect);

const aheadMs = (req: Request): number => {
  const days = Number((req.body as { aheadDays?: unknown } | undefined)?.aheadDays ?? 0);
  return Number.isFinite(days) ? Math.min(400, Math.max(0, days)) * 86_400_000 : 0;
};

router.post('/trash-purge', async (req: Request, res: Response) => {
  try { res.json({ success: true, ...(await purgeExpired(Date.now() + aheadMs(req))) }); } catch (error) {
    logger.error('Dev trash purge failed', error as Error);
    res.status(500).json({ success: false });
  }
});

router.post('/content-export-expire', async (req: Request, res: Response) => {
  try { res.json({ success: true, ...(await expireExports(new Date(Date.now() + aheadMs(req)))) }); } catch (error) {
    logger.error('Dev content export expiry failed', error as Error);
    res.status(500).json({ success: false });
  }
});

router.post('/lifecycle-tick', async (req: Request, res: Response) => {
  try { res.json({ success: true, passes: await runLifecycleTick(new Date(Date.now() + aheadMs(req))) }); } catch (error) {
    logger.error('Dev lifecycle tick failed', error as Error);
    res.status(500).json({ success: false });
  }
});

export default router;
