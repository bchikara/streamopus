import mongoose from 'mongoose';
import { EngageComment, EngageSettings, type IEngageComment, type IEngageSettings } from '../../models/EngageComment';
import { logger } from '../../utils/logger';
import type { LlmClient } from '../llm/client';
import { AUTOPILOT_SAFE, autopilotEligible, stricter } from './classify';
import { aiDraft, autopilotReply, type DraftContext } from './draft';
import { autopilotTextOk } from './gate';
import { looksLikeInjection, looksLinkish } from './linkish';
import { sendReply, type SendDeps } from './send';

/**
 * Autopilot: off by default, turned on per connected account (so per
 * platform and channel). It only ever answers praise ("thank you" replies),
 * never questions, negative, sensitive, abusive or unclear comments, and at
 * most `dailyCap` replies a UTC day per account (default 20, at most
 * AUTOPILOT_MAX_CAP). Each send goes through the same once-only path as a
 * person's (send.ts) and is logged as autopilot.
 *
 * What it posts is never model output: a comment can carry instructions
 * aimed at the model (prompt injection), and autopilot posts publicly with
 * no person looking. It posts only a fixed thank-you (draft.ts
 * autopilotReply: no name, no words from the comment), and only after the
 * outgoing gate (gate.ts) passes. When AI writing is on, the model is used
 * as one more veto: if it reads the comment as anything but praise, or its
 * own draft is not plain (a link, a name, anything the gate refuses, or it
 * wants the creator), the comment is left for a person with the model's
 * draft offered for approval.
 */

export const AUTOPILOT_DEFAULT_CAP = 20;
/** The one-line warning shown before autopilot is turned on (ux-ai-trust). */
export const AUTOPILOT_WARNING = 'Autopilot replies to comments on this account without asking you first.';
export const AUTOPILOT_MAX_CAP = 50;

export const utcDay = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** Takes one of today's autopilot replies for the account; false when the cap is reached. Atomic. */
export async function takeSlot(accountId: mongoose.Types.ObjectId, now: number): Promise<boolean> {
  const day = utcDay(now);
  await EngageSettings.updateOne({ accountId, 'autopilot.day': { $ne: day } }, { $set: { 'autopilot.day': day, 'autopilot.sent': 0 } });
  const s = await EngageSettings.findOne({ accountId }).select('autopilot.dailyCap').lean<Pick<IEngageSettings, 'autopilot'>>();
  const cap = Math.min(AUTOPILOT_MAX_CAP, Math.max(0, s?.autopilot.dailyCap ?? AUTOPILOT_DEFAULT_CAP));
  const r = await EngageSettings.updateOne({ accountId, 'autopilot.day': day, 'autopilot.sent': { $lt: cap } }, { $inc: { 'autopilot.sent': 1 } });
  return r.modifiedCount === 1;
}

/** Gives a slot back (the send did not go). */
export async function giveSlot(accountId: mongoose.Types.ObjectId, now: number): Promise<void> {
  await EngageSettings.updateOne({ accountId, 'autopilot.day': utcDay(now), 'autopilot.sent': { $gt: 0 } }, { $inc: { 'autopilot.sent': -1 } });
}

export interface AutopilotDeps extends SendDeps { llm: LlmClient | null; connectorId: string; context: (c: IEngageComment) => Promise<DraftContext> }

/**
 * The model as a veto only. Its text is never sent by autopilot; when it
 * disagrees or its draft is not plain, the comment waits for a person with
 * that draft (and a stricter category, if the model gave one) shown for approval.
 */
async function modelAgrees(c: IEngageComment, deps: AutopilotDeps, now: number): Promise<boolean> {
  if (!deps.llm) return true;
  let draft;
  try {
    draft = await aiDraft(deps.llm, deps.connectorId, await deps.context(c));
  } catch (e) {
    logger.warn('Engager autopilot: model check failed, left for a person', { error: (e as Error).message });
    return false;
  }
  const aiCategory = draft.category ?? 'other';
  const plain = Boolean(draft.text) && !draft.needsCreator && autopilotTextOk(draft.text).ok && !/@/.test(draft.text);
  if (aiCategory === 'praise' && stricter(c.category, aiCategory) === c.category && plain) return true;
  await EngageComment.updateOne({ _id: c._id, status: 'new' }, {
    $set: { category: stricter(c.category, aiCategory), draft: { text: draft.text, by: 'ai', at: new Date(now) }, reason: 'Left for you: the AI draft needs a look' },
  });
  return false;
}

/**
 * Autopilot is on only when it was turned on with its warning accepted
 * (ux-ai-trust: approve first). A switch stored before the warning existed
 * counts as off, so every account drafts for a person until someone opts in.
 */
export const autopilotOn = (s: Pick<IEngageSettings, 'autopilot'> | null | undefined): boolean => Boolean(s?.autopilot?.on && s.autopilot.ackAt);

/** Answers what autopilot may answer among the account's new comments. Returns how many were sent. */
export async function runAutopilot(settings: IEngageSettings, deps: AutopilotDeps): Promise<number> {
  if (!autopilotOn(settings)) return 0;
  const allowed = settings.autopilot.categories.filter((c) => (AUTOPILOT_SAFE as readonly string[]).includes(c));
  if (!allowed.length) return 0;
  const now = deps.now?.() ?? Date.now();
  const rows = await EngageComment.find({ accountId: settings.accountId, status: 'new', category: { $in: allowed }, sendKey: { $exists: false }, 'draft.by': { $ne: 'ai' } })
    .sort({ writtenAt: 1 }).limit(AUTOPILOT_MAX_CAP);
  let sent = 0;
  for (const c of rows) {
    if (!autopilotEligible(c.text, c.category, null, allowed) || looksLinkish(c.text) || looksLikeInjection(c.text)) continue;
    if (deps.llm?.available && !(await modelAgrees(c, deps, now))) continue;
    const text = autopilotReply(c.text, (await deps.context(c)).voice);
    if (!autopilotTextOk(text).ok) continue;
    if (!(await takeSlot(settings.accountId, now))) break;
    const r = await sendReply(String(c._id), text, { mode: 'autopilot' }, deps);
    if (r.ok && !r.already) sent++;
    else await giveSlot(settings.accountId, now);
    if (!r.ok && r.code === 'quota') break;
  }
  return sent;
}
