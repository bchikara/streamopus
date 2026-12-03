import type { NextFunction, Request, Response } from 'express';
import { readinessReport } from '../services/healthChecks';
import { activeNotice, noticeHistory } from '../services/support/statusNotices';
import { publicStatus, type HealthLike, type PublicStatus } from '../services/support/statusRules';
import { logger } from '../utils/logger';
import { platforms } from '../services/social/platformRegistry';
import { socialConfig } from '../services/social/config';

/**
 * GET /api/status: the public status page (frontend app/status) and the
 * notice line in support chat. No sign-in. Cached 30 s, because each fresh
 * reading touches every dependency. Shows five plain components and the
 * team's notice, never internal names, counts or errors. A part not turned
 * on here (publishing without platform keys) says Coming soon, not Working.
 */

let cached: { at: number; status: PublicStatus } | null = null;
const TTL_MS = 30_000;

/** Parts not turned on here: publishing while no platform has its keys (the same state the composer and Settings show). */
function notOnYet(): Set<string> {
  const ready = platforms.info(socialConfig()).some((p) => p.state === 'ready');
  return new Set(ready ? [] : ['publishing']);
}

async function health(): Promise<HealthLike | null> {
  try { return await readinessReport(); } catch (error) {
    logger.warn('Status page could not read health', { error: (error as Error).message });
    return null;
  }
}

export const getStatus = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!cached || Date.now() - cached.at > TTL_MS) {
      const [h, notice, history] = await Promise.all([health(), activeNotice(), noticeHistory()]);
      cached = { at: Date.now(), status: publicStatus(h, notice, history, new Date(), notOnYet()) };
    }
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ success: true, ...cached.status });
  } catch (error) { next(error); }
};

/** Drops the cache so a notice the team just posted shows at once. */
export const forgetStatusCache = (): void => { cached = null; };
