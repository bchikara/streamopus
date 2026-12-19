import mongoose from 'mongoose';
import { env } from '../../config/env';
import { LlmUsage } from '../../models/LlmUsage';
import { planFor } from '../usage';
import { readOnlyMessage } from '../../utils/billing/entitlement';
import { createLlmClient, type LlmClient } from './client';
import { fetchTransport } from './transport';
import { brandVoiceFor } from '../brandKits';
import { creatorPostSamples } from './styleSource';
import type { CapCheck, UsageMeter } from './types';
import { comingSoon } from '../../utils/comingSoon';

/**
 * The app's language-model client: ANTHROPIC_API_KEY from env, usage rows in
 * Mongo, and each plan's monthly AI writing allowance (config/plans.ts,
 * refused only when USAGE_ENFORCE is on, like the other limits).
 */

export { LlmError, LLM_MODELS } from './types';
export type { LlmClient } from './client';

export const LLM_UNAVAILABLE_MESSAGE = comingSoon('AI writing');

const monthStart = (d: Date = new Date()): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export const mongoMeter: UsageMeter = {
  async record(row) {
    if (!mongoose.Types.ObjectId.isValid(row.userId)) return;
    const { model, ...rest } = row;
    await LlmUsage.create({ ...rest, llmModel: model, userId: new mongoose.Types.ObjectId(row.userId) });
  },
};

/**
 * How long an answer held for the person's decision (JsonCall.countLater)
 * counts against the plan while it waits. Held answers count like used ones
 * (asking without applying is not free); one not applied within this window
 * stops counting: the refund, decided here on the server by time alone.
 */
export const PENDING_HOLD_MS = 24 * 60 * 60 * 1000;

/**
 * Estimated dollars of model use this calendar month (UTC) that counts against the plan:
 * usable answers, plus answers still held for the person's decision (refunded after PENDING_HOLD_MS); never failed runs.
 */
export async function aiWritingSpentUsd(userId: string, now = new Date()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const held = new Date(now.getTime() - PENDING_HOLD_MS);
  const [row] = await LlmUsage.aggregate<{ usd: number }>([
    { $match: {
      userId: new mongoose.Types.ObjectId(userId), createdAt: { $gte: monthStart(now) },
      $or: [{ counted: { $ne: false } }, { pending: { $exists: true }, createdAt: { $gte: held } }],
    } },
    { $group: { _id: null, usd: { $sum: '$costUsd' } } },
  ]);
  return row?.usd ?? 0;
}

/** The held keys of this person still inside their window: how many unapplied AI answers they hold. */
export async function openPendingKeys(userId: string, now = new Date()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const keys = await LlmUsage.distinct('pending', { userId: new mongoose.Types.ObjectId(userId), pending: { $exists: true }, createdAt: { $gte: new Date(now.getTime() - PENDING_HOLD_MS) } });
  return keys.length;
}

/** Ends the hold on answers older than the window (they already stopped counting): tidies the key away so they can never be counted later. */
export async function releaseStalePending(userId: string, now = new Date()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const r = await LlmUsage.updateMany(
    { userId: new mongoose.Types.ObjectId(userId), pending: { $exists: true }, createdAt: { $lt: new Date(now.getTime() - PENDING_HOLD_MS) } },
    { $unset: { pending: 1 } },
  );
  return r.modifiedCount;
}

export const planCap: CapCheck = async (userId) => {
  if (!env.USAGE_ENFORCE) return null;
  const [plan, spent] = await Promise.all([planFor(userId), aiWritingSpentUsd(userId)]);
  if (plan.readOnly) return readOnlyMessage('ai', null);
  if (spent < plan.aiWritingUsd) return null;
  return `You have used this month's AI writing on the ${plan.name} plan. It starts again on the 1st.`;
};

/**
 * Counts the answers kept under `key` (JsonCall.countLater) once the person
 * applied what they proposed, inside the hold window. Only that person's
 * rows, once: the key is removed as they are counted.
 */
export async function countPending(userId: string, key: string, now = new Date()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId) || !key) return 0;
  const r = await LlmUsage.updateMany(
    { userId: new mongoose.Types.ObjectId(userId), pending: key, counted: false, createdAt: { $gte: new Date(now.getTime() - PENDING_HOLD_MS) } },
    { $set: { counted: true }, $unset: { pending: 1 } },
  );
  return r.modifiedCount;
}

let client: LlmClient | null = null;

export function getLlm(): LlmClient {
  if (!client) {
    client = createLlmClient({ apiKey: env.ANTHROPIC_API_KEY, transport: fetchTransport(env.ANTHROPIC_API_KEY), meter: mongoMeter, cap: planCap, voice: brandVoiceFor, examples: creatorPostSamples });
  }
  return client;
}

export const llmAvailable = (): boolean => getLlm().available;
