import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { EngageComment, EngageLog, EngageSettings, type IEngageComment } from '../../models/EngageComment';
import { accountById, tokenDepsFor } from '../social/accounts';
import type { SocialConfig } from '../social/config';
import { withToken } from '../social/tokens';
import { isSocialError, type Http } from '../social/types';
import { logger } from '../../utils/logger';
import type { EngageBudget } from './budget';
import { MAX_REPLY } from './draft';
import { adapterFor } from './platforms';

/**
 * Sending one reply, exactly once.
 *
 * 1. Claim: one conditional update moves the comment to `sending` and gives
 *    it a send key. A second click, a second tab or autopilot racing a person
 *    finds nothing to claim and is told it is already on its way (or sent).
 *    A claim older than CLAIM_STALE_MS (a crash mid-send) can be taken again.
 * 2. A comment that had a send attempt before (a key already on it) is
 *    checked on the platform first: when our reply with the same words is
 *    already there (the answer was lost), it is recorded, not sent twice.
 * 3. The platform call, its quota counted (budget.ts), then the comment is
 *    marked sent and one audit row is written under the send key (unique).
 * A refused send puts the comment back where it was with the reason.
 */

export const CLAIM_STALE_MS = 2 * 60_000;

export type SendWho = { mode: 'person'; userId: string } | { mode: 'autopilot' };

export interface SendDeps { http: Http; budget: EngageBudget; cfg?: SocialConfig; now?: () => number }

export type SendResult =
  | { ok: true; comment: IEngageComment; already: boolean }
  | { ok: false; code: 'invalid' | 'not-found' | 'busy' | 'quota' | 'platform' | 'gone'; message: string };

const VOICE_MAX = 20;

export function cleanReply(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const t = text.replace(/\r\n/g, '\n').trim();
  return t.length >= 1 && t.length <= MAX_REPLY ? t : null;
}

type Claimed = { doc: IEngageComment; previous: 'new' | 'escalated'; retake: boolean };

async function claim(id: mongoose.Types.ObjectId, text: string, who: SendWho, now: number): Promise<Claimed | SendResult> {
  const before = await EngageComment.findById(id).lean<IEngageComment>();
  if (!before) return { ok: false, code: 'not-found', message: 'That comment is gone.' };
  if (before.status === 'sent') return { ok: true, comment: before, already: true };
  const stale = before.status === 'sending' && (!before.claimedAt || before.claimedAt.getTime() < now - CLAIM_STALE_MS);
  if (before.status === 'sending' && !stale) return { ok: false, code: 'busy', message: 'This reply is already on its way.' };
  if (!stale && before.status !== 'new' && before.status !== 'escalated') return { ok: false, code: 'invalid', message: 'This comment is not waiting for a reply.' };
  const retake = Boolean(before.sendKey);
  const key = before.sendKey ?? `${String(id)}:${randomUUID()}`;
  const filter = stale ? { _id: id, status: 'sending', claimedAt: before.claimedAt } : { _id: id, status: before.status };
  const doc = await EngageComment.findOneAndUpdate(filter, {
    $set: {
      status: 'sending', claimedAt: new Date(now), sendKey: key,
      reply: { text, by: who.mode, ...(who.mode === 'person' ? { userId: new mongoose.Types.ObjectId(who.userId) } : {}) },
    },
    $unset: { sendError: 1 },
  }, { new: true });
  if (!doc) return { ok: false, code: 'busy', message: 'This reply is already on its way.' };
  const previous = stale ? 'new' : (before.status as 'new' | 'escalated');
  return { doc, previous, retake };
}

async function release(doc: IEngageComment, previous: string, message: string): Promise<void> {
  await EngageComment.updateOne({ _id: doc._id, status: 'sending' }, { $set: { status: previous, sendError: message }, $unset: { claimedAt: 1 } });
}

async function audit(doc: IEngageComment, who: SendWho, fields: { outcome: 'sent' | 'failed'; text: string; remoteId?: string; units: number; error?: string; key: string }, now: number): Promise<void> {
  await EngageLog.updateOne({ key: fields.key }, {
    $setOnInsert: {
      key: fields.key, workspaceId: doc.workspaceId, accountId: doc.accountId, platform: doc.platform, action: 'reply', mode: who.mode,
      ...(who.mode === 'person' ? { userId: new mongoose.Types.ObjectId(who.userId) } : {}),
      commentExternalId: doc.externalId, text: fields.text, remoteId: fields.remoteId, category: doc.category, quotaUnits: fields.units,
      outcome: fields.outcome, error: fields.error, purgeAt: new Date(now + 400 * 86_400_000),
    },
  }, { upsert: true });
}

/** Sends `text` as the reply to one comment (see the file comment for the steps). */
export async function sendReply(commentId: string, rawText: unknown, who: SendWho, deps: SendDeps): Promise<SendResult> {
  const now = deps.now?.() ?? Date.now();
  const text = cleanReply(rawText);
  if (!text) return { ok: false, code: 'invalid', message: `Write a reply of 1 to ${MAX_REPLY} characters.` };
  if (!mongoose.Types.ObjectId.isValid(commentId)) return { ok: false, code: 'not-found', message: 'That comment is gone.' };
  const c = await claim(new mongoose.Types.ObjectId(commentId), text, who, now);
  if ('ok' in c) return c;
  const { doc, previous, retake } = c;
  const key = doc.sendKey ?? '';
  const acc = await accountById(doc.accountId);
  const adapter = adapterFor(doc.platform);
  if (!acc || !adapter) {
    await release(doc, previous, 'The account this comment came from is no longer connected.');
    return { ok: false, code: 'gone', message: 'The account this comment came from is no longer connected.' };
  }
  const units = adapter.costs.reply + (retake ? adapter.costs.findReply : 0);
  if (!(await deps.budget.canSpend(units, now))) {
    const m = "Today's YouTube allowance for replies is used up. Try again after midnight Pacific time.";
    await release(doc, previous, m);
    return { ok: false, code: 'quota', message: m };
  }
  let remoteId: string | null = null;
  let spent = 0;
  try {
    remoteId = await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), async (token) => {
      if (retake) {
        spent += adapter.costs.findReply;
        const found = await adapter.findOwnReply(deps.http, token, doc.threadId, acc.externalId, text);
        if (found) return found;
      }
      spent += adapter.costs.reply;
      return (await adapter.reply(deps.http, token, doc.threadId, text)).remoteId;
    });
  } catch (error) {
    await deps.budget.spend(spent, now);
    const message = isSocialError(error) ? error.message : 'The reply was not sent. Try again.';
    if (!isSocialError(error)) logger.warn('Engager send failed', { error: (error as Error).message });
    await release(doc, previous, message);
    await audit(doc, who, { outcome: 'failed', text, units: spent, error: message, key: `${key}:failed:${now}` }, now);
    return { ok: false, code: 'platform', message };
  }
  await deps.budget.spend(spent, now);
  const sent = await EngageComment.findOneAndUpdate(
    { _id: doc._id, status: 'sending', sendKey: key },
    { $set: { status: 'sent', 'reply.remoteId': remoteId, 'reply.at': new Date(now) }, $unset: { claimedAt: 1, sendError: 1 } },
    { new: true },
  );
  await audit(doc, who, { outcome: 'sent', text, remoteId: remoteId ?? undefined, units: spent, key }, now);
  if (who.mode === 'person') {
    await EngageSettings.updateOne({ accountId: doc.accountId }, { $push: { voice: { $each: [text.slice(0, 500)], $position: 0, $slice: VOICE_MAX } } });
  }
  return { ok: true, comment: sent ?? doc, already: false };
}
