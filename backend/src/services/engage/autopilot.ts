import mongoose from 'mongoose';
import { EngageComment, EngageSettings, type IEngageComment, type IEngageSettings } from '../../models/EngageComment';
import { logger } from '../../utils/logger';
import type { LlmClient } from '../llm/client';
import { AUTOPILOT_SAFE, autopilotEligible, stricter } from './classify';
import { aiDraft, rulesDraft, type DraftContext } from './draft';
import { sendReply, type SendDeps } from './send';

/**
 * Autopilot: off by default, turned on per connected account (so per
 * platform and channel). It only ever answers praise ("thank you" replies),
 * never questions, negative, sensitive, abusive or unclear comments, and at
 * most `dailyCap` replies a UTC day per account (default 20, at most
 * AUTOPILOT_MAX_CAP). Each send goes through the same once-only path as a
 * person's (send.ts) and is logged as autopilot.
 */

export const AUTOPILOT_DEFAULT_CAP = 20;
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

/** Answers what autopilot may answer among the account's new comments. Returns how many were sent. */
export async function runAutopilot(settings: IEngageSettings, deps: AutopilotDeps): Promise<number> {
  if (!settings.autopilot.on) return 0;
  const allowed = settings.autopilot.categories.filter((c) => (AUTOPILOT_SAFE as readonly string[]).includes(c));
  if (!allowed.length) return 0;
  const now = deps.now?.() ?? Date.now();
  const rows = await EngageComment.find({ accountId: settings.accountId, status: 'new', category: { $in: allowed }, sendKey: { $exists: false } })
    .sort({ writtenAt: 1 }).limit(AUTOPILOT_MAX_CAP);
  let sent = 0;
  for (const c of rows) {
    const ctx = await deps.context(c);
    let draft = rulesDraft(ctx);
    if (deps.llm?.available) {
      try { draft = await aiDraft(deps.llm, deps.connectorId, ctx); } catch (e) { logger.warn('Engager autopilot draft fell back to rules', { error: (e as Error).message }); }
    }
    const aiCategory = draft.by === 'ai' ? draft.category ?? 'other' : null;
    if (aiCategory && stricter(c.category, aiCategory) !== c.category) {
      await EngageComment.updateOne({ _id: c._id, status: 'new' }, { $set: { category: stricter(c.category, aiCategory), draft: { text: draft.text, by: draft.by, at: new Date(now) } } });
      continue;
    }
    if (!draft.text || draft.needsCreator || !autopilotEligible(c.text, c.category, aiCategory, allowed)) continue;
    if (!(await takeSlot(settings.accountId, now))) break;
    const r = await sendReply(String(c._id), draft.text, { mode: 'autopilot' }, deps);
    if (r.ok && !r.already) sent++;
    else await giveSlot(settings.accountId, now);
    if (!r.ok && r.code === 'quota') break;
  }
  return sent;
}
