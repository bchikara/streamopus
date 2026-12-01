import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { EngageComment, EngageLog, type IEngageComment } from '../../models/EngageComment';
import { accountById, tokenDepsFor } from '../social/accounts';
import { withToken } from '../social/tokens';
import { isSocialError } from '../social/types';
import { LlmError, type LlmClient } from '../llm';
import { stricter } from './classify';
import { aiDraft, MAX_REPLY, rulesDraft } from './draft';
import { notifyFlagged } from './flag';
import { commentFor, InboxError, viewsOf, type CommentView } from './inbox';
import { adapterFor } from './platforms';
import type { SendDeps } from './send';
import { draftContext } from './sync';

/**
 * What a person does to one comment besides sending: edit or redraft the
 * reply, hide it (in Cue; on the platform too when asked), bring it back,
 * flag it as abusive, mark it done, or reopen it. Every change is
 * conditional on the status it starts from, so two tabs cannot undo each
 * other's work.
 */

async function one(c: IEngageComment): Promise<CommentView> {
  const fresh = await EngageComment.findById(c._id);
  return (await viewsOf(fresh ? [fresh] : [c]))[0];
}

async function move(c: IEngageComment, from: string[], set: Record<string, unknown>, unset: Record<string, 1> = {}): Promise<void> {
  const r = await EngageComment.updateOne({ _id: c._id, status: { $in: from } }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
  if (!r.modifiedCount) throw new InboxError(409, 'This comment changed in the meantime. It has been refreshed.');
}

export async function saveDraft(userId: string, id: unknown, text: unknown): Promise<CommentView> {
  const c = await commentFor(userId, id);
  if (typeof text !== 'string' || text.length > MAX_REPLY) throw new InboxError(400, `Keep the reply under ${MAX_REPLY} characters.`);
  await move(c, ['new', 'escalated'], { draft: { text, by: 'person', at: new Date() } });
  return one(c);
}

/** A fresh draft from the model (or the rules when AI writing is off), in the creator's voice. */
export async function redraft(userId: string, id: unknown, llm: LlmClient): Promise<{ comment: CommentView; by: 'ai' | 'rules'; needsCreator: boolean }> {
  const c = await commentFor(userId, id);
  if (c.status !== 'new' && c.status !== 'escalated') throw new InboxError(409, 'This comment is not waiting for a reply.');
  const ctx = await draftContext(c);
  let draft = rulesDraft(ctx);
  if (llm.available) {
    try {
      draft = await aiDraft(llm, userId, ctx);
    } catch (e) {
      if (e instanceof LlmError && e.code === 'limit') throw new InboxError(402, e.message, 'limit');
      draft = rulesDraft(ctx);
    }
  }
  const category = draft.category ? stricter(c.category, draft.category) : c.category;
  await move(c, ['new', 'escalated'], { draft: { text: draft.text, by: draft.by, at: new Date() }, category });
  return { comment: await one(c), by: draft.by, needsCreator: draft.needsCreator };
}

/** Out of the inbox; with `onPlatform`, also held for review on the platform (logged, quota counted). */
export async function hideComment(userId: string, id: unknown, onPlatform: boolean, deps: SendDeps): Promise<CommentView> {
  const c = await commentFor(userId, id);
  if (!['new', 'escalated', 'hidden', 'done'].includes(c.status)) throw new InboxError(409, 'This comment has been answered already.');
  if (onPlatform && !c.hiddenOnPlatform) await hideOnPlatform(userId, c, deps);
  await move(c, ['new', 'escalated', 'hidden', 'done'], { status: 'hidden', ...(onPlatform ? { hiddenOnPlatform: true } : {}) });
  return one(c);
}

async function hideOnPlatform(userId: string, c: IEngageComment, deps: SendDeps): Promise<void> {
  const acc = await accountById(c.accountId);
  const adapter = adapterFor(c.platform);
  if (!acc || !adapter) throw new InboxError(409, 'The account this comment came from is no longer connected.');
  if (!(await deps.budget.canSpend(adapter.costs.hide))) throw new InboxError(429, "Today's YouTube allowance for comments is used up. It was hidden in Cue only; try again tomorrow.", 'quota');
  const key = `${String(c._id)}:hide:${randomUUID()}`;
  const base = {
    key, workspaceId: c.workspaceId, accountId: c.accountId, platform: c.platform, action: 'hide', mode: 'person', userId: new mongoose.Types.ObjectId(userId),
    commentExternalId: c.externalId, category: c.category, quotaUnits: adapter.costs.hide, purgeAt: new Date(Date.now() + 400 * 86_400_000),
  };
  try {
    await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), (t) => adapter.hide(deps.http, t, c.externalId));
  } catch (error) {
    await deps.budget.spend(adapter.costs.hide);
    const message = isSocialError(error) ? error.message : 'It could not be hidden on the platform. Try again.';
    await EngageLog.create({ ...base, outcome: 'failed', error: message });
    throw new InboxError(502, message);
  }
  await deps.budget.spend(adapter.costs.hide);
  await EngageLog.create({ ...base, outcome: 'sent' });
}

export async function unhideComment(userId: string, id: unknown): Promise<CommentView> {
  const c = await commentFor(userId, id);
  await move(c, ['hidden'], { status: 'new' });
  return one(c);
}

/** Flags a comment as abusive: out of the reply queue, and the workspace's owner and admins are told. */
export async function escalateComment(userId: string, id: unknown): Promise<CommentView> {
  const c = await commentFor(userId, id);
  await move(c, ['new', 'hidden', 'done'], { status: 'escalated', category: 'abuse', reason: 'Flagged by a teammate' });
  await notifyFlagged(c, userId);
  return one(c);
}

export async function resolveComment(userId: string, id: unknown): Promise<CommentView> {
  const c = await commentFor(userId, id);
  await move(c, ['new', 'escalated'], { status: 'done' });
  return one(c);
}

export async function reopenComment(userId: string, id: unknown): Promise<CommentView> {
  const c = await commentFor(userId, id);
  await move(c, ['done', 'escalated'], { status: 'new' });
  return one(c);
}
