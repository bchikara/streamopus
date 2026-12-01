import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { SupportThread } from '../models/SupportThread';
import { readInbound, threadFromHash } from '../services/support/staffRules';
import { parseBody, shouldNotifyTeam } from '../services/support/supportRules';
import { appendPersonMessage, markTeamNotified } from '../services/support/supportThreads';
import { forwardPersonMessage, notifyTeam } from '../services/support/supportDelivery';
import { audit } from '../services/support/supportAudit';
import { logger } from '../utils/logger';

/**
 * POST /api/support/inbound: the person answered a support email and the mail
 * provider's inbound webhook (Postmark inbound JSON; a generic
 * {from, to, text, strippedText, mailboxHash} also works) hands it over.
 * Off (404) unless SUPPORT_INBOUND_ADDRESS and SUPPORT_INBOUND_SECRET are set.
 * The secret comes as X-Support-Inbound-Key or the HTTP Basic password (put
 * it in the webhook URL as https://cue:<secret>@api.../api/support/inbound).
 * The thread is the one signed into the reply address, and the sender must
 * be that thread's reply address; anything else is dropped with a 200 so the
 * provider does not retry it forever.
 */

function sameSecret(given: string | undefined): boolean {
  if (!given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(env.SUPPORT_INBOUND_SECRET).digest();
  return crypto.timingSafeEqual(a, b);
}

function givenSecret(req: Request): string | undefined {
  const header = req.get('x-support-inbound-key');
  if (header) return header;
  const auth = req.get('authorization');
  if (!auth?.startsWith('Basic ')) return undefined;
  const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  return i >= 0 ? decoded.slice(i + 1) : undefined;
}

export const supportInbound = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!env.SUPPORT_INBOUND_ADDRESS || !env.SUPPORT_INBOUND_SECRET) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    if (!sameSecret(givenSecret(req))) { res.status(403).json({ success: false, message: 'Forbidden' }); return; }
    const mail = readInbound(req.body);
    const threadId = threadFromHash(mail.hash, env.SUPPORT_INBOUND_SECRET);
    const thread = threadId ? await SupportThread.findById(threadId) : null;
    if (!thread || !mail.from || mail.from !== thread.replyEmail?.toLowerCase()) {
      logger.info('Inbound support mail dropped', { reason: !thread ? 'no-thread' : 'sender-mismatch' });
      res.json({ success: true, stored: false });
      return;
    }
    const body = parseBody(mail.body.slice(0, 4000));
    if (!body.value) { res.json({ success: true, stored: false }); return; }
    const result = await appendPersonMessage(String(thread.userId), String(thread._id), body.value, undefined, 'email');
    if ('refused' in result) { res.json({ success: true, stored: false }); return; }
    await audit(null, 'inbound', String(thread._id));
    void forwardPersonMessage(result.thread, false, 'Someone');
    const now = new Date();
    if (shouldNotifyTeam({ isNew: thread.status === 'closed', teamNotifiedAt: thread.teamNotifiedAt, now })
      && (await notifyTeam(result.thread, thread.status === 'closed', 'Someone'))) await markTeamNotified(String(thread._id), now);
    res.json({ success: true, stored: true });
  } catch (error) { next(error); }
};
