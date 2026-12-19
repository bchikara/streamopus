import express, { type Request, type Response } from 'express';
import { protect } from '../middleware/authMiddleware';
import { purgeExpired } from '../services/trash/purge';
import { expireExports } from '../services/contentExport/store';
import { logger } from '../utils/logger';
import { runLifecycleTick } from '../services/lifecycle/tick';
import { currentWorkspace } from '../services/workspaceAccess';
import { audiencePass } from '../services/social/audience/audience';
import { readWorkspace } from '../services/social/competitors/daily';
import { competitorDeps } from '../services/social/competitors/access';
import { fetchHttp } from '../services/social/accounts';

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

/**
 * The daily audience and competitor reads for the caller's current workspace,
 * now and, with `backDays`, once for each of the days before (oldest first),
 * so a browser test sees a trend without waiting days.
 */
router.post('/analytics-daily', async (req: Request, res: Response) => {
  try {
    const raw = Number((req.body as { backDays?: unknown } | undefined)?.backDays ?? 0);
    const back = Number.isFinite(raw) ? Math.min(30, Math.max(0, Math.floor(raw))) : 0;
    const { ws } = await currentWorkspace(String(req.user?.userId));
    const now = Date.now();
    let channels = 0;
    for (let d = back; d >= 0; d--) channels += (await readWorkspace(ws._id, { ...competitorDeps(), now: now - d * 86_400_000 })).channels;
    const audience = await audiencePass(fetchHttp, now, [ws._id]);
    res.json({ success: true, channels, audience });
  } catch (error) {
    logger.error('Dev analytics run failed', error as Error);
    res.status(500).json({ success: false });
  }
});

export default router;
