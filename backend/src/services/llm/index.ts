import mongoose from 'mongoose';
import { env } from '../../config/env';
import { LlmUsage } from '../../models/LlmUsage';
import { planFor } from '../usage';
import { createLlmClient, type LlmClient } from './client';
import { fetchTransport } from './transport';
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

const monthStart = (d = new Date()): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export const mongoMeter: UsageMeter = {
  async record(row) {
    if (!mongoose.Types.ObjectId.isValid(row.userId)) return;
    const { model, ...rest } = row;
    await LlmUsage.create({ ...rest, llmModel: model, userId: new mongoose.Types.ObjectId(row.userId) });
  },
};

/** Estimated dollars of model use this calendar month (UTC) that counts against the plan: usable answers only, never failed runs. */
export async function aiWritingSpentUsd(userId: string): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const [row] = await LlmUsage.aggregate<{ usd: number }>([
    { $match: { userId: new mongoose.Types.ObjectId(userId), createdAt: { $gte: monthStart() }, counted: { $ne: false } } },
    { $group: { _id: null, usd: { $sum: '$costUsd' } } },
  ]);
  return row?.usd ?? 0;
}

export const planCap: CapCheck = async (userId) => {
  if (!env.USAGE_ENFORCE) return null;
  const [plan, spent] = await Promise.all([planFor(userId), aiWritingSpentUsd(userId)]);
  if (spent < plan.aiWritingUsd) return null;
  return `You have used this month's AI writing on the ${plan.name} plan. It starts again on the 1st.`;
};

/**
 * Counts the answers kept under `key` (JsonCall.countLater) once the person
 * applied what they proposed. Only that person's rows, once: the key is
 * removed as they are counted.
 */
export async function countPending(userId: string, key: string): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId) || !key) return 0;
  const r = await LlmUsage.updateMany(
    { userId: new mongoose.Types.ObjectId(userId), pending: key, counted: false },
    { $set: { counted: true }, $unset: { pending: 1 } },
  );
  return r.modifiedCount;
}

let client: LlmClient | null = null;

export function getLlm(): LlmClient {
  if (!client) {
    client = createLlmClient({ apiKey: env.ANTHROPIC_API_KEY, transport: fetchTransport(env.ANTHROPIC_API_KEY), meter: mongoMeter, cap: planCap });
  }
  return client;
}

export const llmAvailable = (): boolean => getLlm().available;
