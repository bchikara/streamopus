import mongoose from 'mongoose';
import { LIFECYCLE_SEND_TTL_DAYS, LifecycleSend } from '../../models/LifecycleSend';
import { logger } from '../../utils/logger';
import { EmailSuppressedError } from '../emailService';

/**
 * Once per (account, kind, key): the row is claimed before the email goes
 * (the unique index makes a second server, a retried job or an overlapping
 * pass lose the claim), and released when the send fails for a reason that
 * may pass (SMTP down), so the next pass tries again. An address on the
 * suppression list keeps the claim: trying again would only be refused again.
 */

export type SendOutcome = 'sent' | 'already' | 'suppressed' | 'failed';

const DAY = 86_400_000;

export async function claim(userId: string, kind: string, key: string, now = new Date()): Promise<boolean> {
  try {
    await LifecycleSend.create({ userId: new mongoose.Types.ObjectId(userId), kind, key, sentAt: now, purgeAt: new Date(now.getTime() + LIFECYCLE_SEND_TTL_DAYS * DAY) });
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return false;
    throw e;
  }
}

export async function release(userId: string, kind: string, key: string): Promise<void> {
  await LifecycleSend.deleteOne({ userId: new mongoose.Types.ObjectId(userId), kind, key });
}

export async function sendOnce(userId: string, kind: string, key: string, send: () => Promise<unknown>): Promise<SendOutcome> {
  if (!(await claim(userId, kind, key))) return 'already';
  try {
    await send();
    return 'sent';
  } catch (e) {
    if (e instanceof EmailSuppressedError) return 'suppressed';
    await release(userId, kind, key).catch(() => undefined);
    logger.warn('Scheduled email not sent; will try again', { kind, error: (e as Error).message });
    return 'failed';
  }
}

export interface PassResult { sent: number; failed: number }

export const tally = (r: PassResult, o: SendOutcome): void => {
  if (o === 'sent') r.sent++;
  else if (o === 'failed') r.failed++;
};
