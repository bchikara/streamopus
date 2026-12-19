import Session from '../models/Session';
import Webinar from '../models/Webinar';
import Registrant from '../models/Registrant';
import AudienceMessage from '../models/AudienceMessage';
import { CrmSync } from '../models/CrmSync';
import { endedAtOf } from './webinarWatch';
import { registrantsDeleteAt } from '../utils/webinarRules';
import { SWEEP_BATCH } from '../utils/retention';
import { logger } from '../utils/logger';

/**
 * Registrant data is deleted `retentionDays` after the show ended (default
 * 30, docs/legal/DATA_RETENTION.md) unless the host exported the list; then it
 * stays with the show and goes when the session or the account is deleted.
 * Runs with the retention sweep (services/retention.ts). Idempotent.
 */
export async function purgeOldRegistrants(now = Date.now()): Promise<number> {
  const rows = await Webinar.find({ purgedAt: { $exists: false }, exportedAt: { $exists: false }, createdAt: { $lt: new Date(now - 86400000) } })
    .sort({ _id: 1 }).limit(SWEEP_BATCH);
  let purged = 0;
  for (const w of rows) {
    const session = await Session.findById(w.sessionId);
    if (!session) { await Promise.all([Registrant.deleteMany({ webinarId: w._id }), AudienceMessage.deleteMany({ webinarId: w._id }), CrmSync.deleteMany({ webinarId: w._id }), Webinar.deleteOne({ _id: w._id })]); continue; }
    const at = registrantsDeleteAt({ endedAt: endedAtOf(session), retentionDays: w.retentionDays, exported: Boolean(w.exportedAt) });
    if (at === null || now < at) continue;
    const r = await Registrant.deleteMany({ webinarId: w._id });
    // The audience's chat goes with the people who wrote it.
    await AudienceMessage.deleteMany({ webinarId: w._id });
    // Where each one stood in the host's CRM goes too (the CRM keeps its own copy, the host's to manage).
    await CrmSync.deleteMany({ webinarId: w._id });
    await Webinar.updateOne({ _id: w._id }, { $set: { purgedAt: new Date(now), open: false } });
    purged += r.deletedCount ?? 0;
  }
  if (purged) logger.info('Retention: webinar registrants deleted', { purged });
  return purged;
}
