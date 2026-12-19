import { Request, Response } from 'express';
import { PLANS } from '../config/plans';
import { usageReport } from '../services/usage';
import { logger } from '../utils/logger';

/** GET /api/usage: this month's use against the plan, and every plan for comparison. */
export const getUsage = async (req: Request, res: Response): Promise<void> => {
  try {
    const report = await usageReport(String(req.user?.userId));
    res.json({ success: true, usage: report, plans: Object.values(PLANS) });
  } catch (error) {
    logger.error('getUsage failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your usage' });
  }
};
