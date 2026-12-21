import type { Request, Response } from 'express';
import { loadFunnel, readFunnelQuery } from '../services/analytics/funnel';
import { staffAudit } from '../services/trust/audit';
import { logger } from '../utils/logger';

/**
 * GET /api/admin/funnel?weeks=&via= (routes/adminRoutes.ts: protect +
 * requireStaff). The 14-day trial funnel for the admin console: counts,
 * shares and medians only, never an account id, name or email. Audited like
 * every admin read.
 */
export const getFunnel = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = readFunnelQuery(req.query as Record<string, unknown>);
    await staffAudit({ actorId: req.user!.userId, action: 'funnel.view', detail: `${q.weeks} weeks${q.via ? `, ${q.via}` : ''}` });
    res.json({ success: true, funnel: await loadFunnel(q) });
  } catch (e) {
    logger.error('Admin funnel failed', e as Error);
    res.status(500).json({ success: false, message: 'Could not load the funnel' });
  }
};
