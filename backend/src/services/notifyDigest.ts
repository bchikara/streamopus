import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { Notification } from '../models/Notification';
import User from '../models/User';
import { logger } from '../utils/logger';
import { batchDue, settingOf, type BatchSetting } from '../utils/notifyBatch';
import { sendEmail } from './emailService';
import { appUrl, preferencesUrl } from './email/links';
import { digestMail } from './email/templates/digest';

/**
 * Sends the batched collaboration email (rules in utils/notifyBatch.ts):
 * per person, once their oldest waiting line is a full window old, one email
 * with every waiting line they have not read in the app. Rows are claimed by
 * a conditional write with a claim id before anything is sent, so two workers
 * never send the same line twice. Runs in the collab tick (services/collabTick.ts).
 */

type Id = mongoose.Types.ObjectId;
const MAX_PEOPLE = 200;
const MAX_LINES = 30;

interface Row { _id: Id; title: string; body?: string; link?: string; read: boolean; createdAt: Date }

async function sendFor(userId: Id, now: number): Promise<boolean> {
  const user = await User.findById(userId).select('email provider notificationPrefs').lean<{ email?: string; provider?: string; notificationPrefs?: { batch?: string } }>();
  const setting = settingOf(user?.notificationPrefs?.batch);
  const oldest = await Notification.findOne({ userId, emailPending: true }).sort({ createdAt: 1 }).select('createdAt').lean<{ createdAt: Date }>();
  if (!oldest || !batchDue(setting, new Date(oldest.createdAt).getTime(), now)) return false;
  const claim = randomUUID();
  const ids = (await Notification.find({ userId, emailPending: true }).sort({ createdAt: 1 }).limit(MAX_LINES * 2).select('_id').lean<Array<{ _id: Id }>>()).map((r) => r._id);
  await Notification.updateMany({ _id: { $in: ids }, emailPending: true }, { $set: { emailPending: false, digestClaim: claim } });
  const rows = await Notification.find({ digestClaim: claim }).sort({ createdAt: 1 }).lean<Row[]>();
  // Already read in the app: not emailed. The setting turned off meanwhile, or no real address: none.
  const unread = rows.filter((r) => !r.read).slice(0, MAX_LINES);
  if (!unread.length || setting === 'off' || !user?.email || user.provider === 'guest' || /\.invalid$/i.test(user.email)) return false;
  const mail = digestMail({
    lines: unread.map((r) => ({ title: r.title, ...(r.body ? { body: r.body } : {}), ...(r.link ? { url: appUrl(r.link) } : {}) })),
    inboxUrl: appUrl('/dashboard'), preferencesUrl: preferencesUrl(),
  });
  await sendEmail({ kind: 'collab_digest', to: user.email, ...mail, unsubscribe: { t: 'batch', userId: String(userId) } });
  return true;
}

/** The person's setting (unset = every 15 minutes). */
export async function batchSetting(userId: string): Promise<BatchSetting> {
  const u = await User.findById(userId).select('notificationPrefs.batch').lean<{ notificationPrefs?: { batch?: string } }>();
  return settingOf(u?.notificationPrefs?.batch);
}

/**
 * Saves it. Switching to "each at once" or "off" settles what is waiting: the
 * next pass sends (or, off, drops) it, since a batch is due at once then.
 */
export async function setBatchSetting(userId: string, batch: BatchSetting): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { 'notificationPrefs.batch': batch } });
  if (batch === 'off') await Notification.updateMany({ userId, emailPending: true }, { $set: { emailPending: false } });
}

/** One pass over everyone with waiting lines. */
export async function sendDigests(now = Date.now()): Promise<number> {
  const people = (await Notification.distinct('userId', { emailPending: true })).slice(0, MAX_PEOPLE) as Id[];
  let sent = 0;
  for (const userId of people) {
    try {
      if (await sendFor(userId, now)) sent++;
    } catch (error) {
      logger.warn('Notification batch email not sent', { error: (error as Error).message });
    }
  }
  return sent;
}
