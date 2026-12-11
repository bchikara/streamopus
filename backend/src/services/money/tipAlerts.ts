import mongoose from 'mongoose';
import Tip from '../../models/Tip';
import CreatorMoney from '../../models/CreatorMoney';
import Session from '../../models/Session';
import { ingestPlatformAlert } from '../alerts/sources';
import { alertSourceRunner } from '../alerts/sources/wiring';
import { tipSettingsOf } from '../../utils/payments/tipRules';
import { getIOSafe } from '../socketService';
import { logger } from '../../utils/logger';

/**
 * A paid tip into the studio (YouTube Super Chat, Streamlabs tip alerts): one
 * alert on the existing alert line of every show of the creator that is on
 * now (going live started the alert runner, or the studio the tip came from
 * is open), so the Show panel's Alerts card lists it and the on-air Alerts
 * layer draws it on stream. Claimed once per tip (`alertedAt`), so a repeated
 * webhook or a refund-and-dispute never shows it twice. The creator's
 * Settings list hears `money:tip` on their own socket room.
 */

async function liveSessionsFor(creatorId: mongoose.Types.ObjectId, sourceSession?: mongoose.Types.ObjectId | null): Promise<string[]> {
  const ids = new Set(alertSourceRunner().liveSessionsOf(String(creatorId)));
  if (sourceSession) {
    const open = await Session.exists({ _id: sourceSession, userId: creatorId, status: 'active' });
    if (open) ids.add(String(sourceSession));
  }
  return [...ids];
}

export async function tipAlert(tipId: mongoose.Types.ObjectId): Promise<number> {
  const t = await Tip.findOneAndUpdate({ _id: tipId, status: 'paid', alertedAt: { $exists: false } }, { $set: { alertedAt: new Date() } }, { new: true });
  if (!t) return 0;
  getIOSafe()?.to(`user:${String(t.userId)}`).emit('money:tip', { id: String(t._id) });
  const m = await CreatorMoney.findOne({ userId: t.userId }).select('tips').lean<{ tips?: unknown }>();
  if (!tipSettingsOf(m?.tips).alerts) return 0;
  const sessions = await liveSessionsFor(t.userId, t.source?.sessionId);
  let queued = 0;
  for (const sid of sessions) {
    const r = ingestPlatformAlert(sid, 'cue', { kind: 'tip', name: t.name || 'Someone', amount: t.amount / 100, currency: t.currency.toUpperCase(), message: t.message, eventId: `tip-${String(t._id)}` });
    if (r === 'queued') queued++;
    else logger.info('Tip alert not queued', { sessionId: sid, result: r });
  }
  return queued;
}
