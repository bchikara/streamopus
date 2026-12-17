import mongoose from 'mongoose';
import Session from '../../models/Session';
import { AlertLog } from '../../models/AlertLog';
import type { AlertEvent } from '../../utils/alertEvent';
import { logger } from '../../utils/logger';

/**
 * Keeps a platform alert for the session's engagement report (models/AlertLog.ts):
 * kind, amount, currency, platform, time; never the supporter's name or
 * message. Best effort: a failed write is logged and the alert still plays.
 */
export function logPlatformAlert(sessionId: string, e: AlertEvent): void {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
  void (async () => {
    const s = await Session.findById(sessionId).select('userId').lean<{ userId?: mongoose.Types.ObjectId }>();
    if (!s?.userId) return;
    await AlertLog.create({
      sessionId, userId: s.userId, kind: e.kind, source: e.source, at: new Date(e.at),
      ...(typeof e.amount === 'number' ? { amount: e.amount } : {}), ...(e.currency ? { currency: e.currency } : {}),
    });
  })().catch((error: unknown) => logger.warn('Alert not logged for the report', { sessionId, error: (error as Error).message }));
}
