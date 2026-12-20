import mongoose from 'mongoose';
import { env } from '../../config/env';
import type { Plan } from '../../config/plans';
import { AgentRun } from '../../models/AgentRun';
import { LlmUsage } from '../../models/LlmUsage';
import { readOnlyMessage } from '../../utils/billing/entitlement';
import { logger } from '../../utils/logger';
import { aiWritingSpentUsd, countPending } from '../llm';
import { planFor } from '../usage';
import type { RunBudget } from './runs';

/**
 * What an Ask Cue run spends (agent-budget-meter). Every answered model
 * turn is metered to the person in LlmUsage under the feature `agent`
 * (tokens and estimated cost, never text), from the same monthly AI pool as
 * every AI feature (config/plans.ts aiWritingUsd). People see it as tasks
 * left (plans.ts agentTasks; suggested 8 / 25 / 70 / 200, owner sign-off
 * pending, docs/PRICING.md). At start the estimate of one task is held (a
 * pending LlmUsage row, the 24-hour hold of llm/index.ts) and the turns are
 * held under the run's key; at the end the hold is released (only the part
 * of the estimate above what was really used comes back) and every metered
 * turn counts against the pool, whatever the end (security review: a Stop
 * just before the end must not make work free). The run counts as a task
 * unless it ended before any tool call succeeded (refused or failed at the
 * start); a stopped or timed-out run that did work counts. Every started
 * run counts toward the day's cap. With USAGE_ENFORCE, a run is refused
 * (402) on a read-only account, a plan without tasks, the month's tasks
 * used, the day's cap, or a pool that cannot hold the estimate.
 */

/** One typical task on Sonnet with caching is about $0.11 (reports/AI agent that operates Cue.md); held with some room. */
export const AGENT_TASK_ESTIMATE_USD = 0.15;
/** At most this many tasks a day, whatever the month allows. */
export const AGENT_DAILY_MAX = 20;

export const dailyCapOf = (plan: Pick<Plan, 'agentTasks'>): number => Math.min(AGENT_DAILY_MAX, plan.agentTasks);
const monthStart = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const dayStart = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const holdKey = (runId: string): string => `agent-hold:${runId}`;
const turnsKey = (runId: string): string => `agent:${runId}`;

export interface AgentUsage {
  tasksAllowed: number; tasksUsed: number; tasksLeft: number; dailyCap: number; usedToday: number;
  aiPoolUsd: number; aiPoolLeftUsd: number; estimateUsd: number; enforced: boolean; readOnly: boolean; plan: string;
}

/** Tasks left = the smallest of: the month's allowance left, today's cap left, and what the AI pool left can hold. */
export function tasksLeftOf(u: Omit<AgentUsage, 'tasksLeft'>): number {
  const byPool = Math.floor(u.aiPoolLeftUsd / u.estimateUsd);
  return Math.max(0, Math.min(u.tasksAllowed - u.tasksUsed, u.dailyCap - u.usedToday, byPool));
}

export async function agentUsage(userId: string, now = new Date()): Promise<AgentUsage> {
  const uid = new mongoose.Types.ObjectId(userId);
  const [plan, spent, used, today] = await Promise.all([
    planFor(userId), aiWritingSpentUsd(userId, now),
    AgentRun.countDocuments({ userId: uid, counted: true, startedAt: { $gte: monthStart(now) } }),
    // Every run started today, whatever its end: stopping early does not give the day's slot back.
    AgentRun.countDocuments({ userId: uid, startedAt: { $gte: dayStart(now) } }),
  ]);
  const base = {
    tasksAllowed: plan.agentTasks, tasksUsed: used, dailyCap: dailyCapOf(plan), usedToday: today, aiPoolUsd: plan.aiWritingUsd,
    aiPoolLeftUsd: Math.max(0, Math.round((plan.aiWritingUsd - spent) * 100) / 100), estimateUsd: AGENT_TASK_ESTIMATE_USD, enforced: env.USAGE_ENFORCE, readOnly: plan.readOnly, plan: plan.id,
  };
  return { ...base, tasksLeft: tasksLeftOf(base) };
}

/** Why a new run is refused, or null. Only with USAGE_ENFORCE, like every limit. */
export function refusalOf(u: AgentUsage): { code: string; message: string } | null {
  if (!u.enforced) return null;
  if (u.readOnly) return { code: 'read-only', message: readOnlyMessage('ai', null) };
  if (u.tasksAllowed <= 0) return { code: 'plan-feature', message: 'Ask Cue is not part of this plan.' };
  if (u.tasksUsed >= u.tasksAllowed) return { code: 'agent-limit', message: `You have used this month's ${u.tasksAllowed} Ask Cue tasks. They start again on the 1st.` };
  if (u.usedToday >= u.dailyCap) return { code: 'agent-daily', message: `That is today's ${u.dailyCap} Ask Cue tasks. Try again tomorrow.` };
  if (u.aiPoolLeftUsd < u.estimateUsd) return { code: 'ai-limit', message: 'This month\'s AI allowance is used up. It starts again on the 1st.' };
  return null;
}

export async function meterTurn(userId: string, model: string, usage: { input: number; output: number; cacheRead: number; cacheWrite: number }, costUsd: number, held?: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  await LlmUsage.create({
    userId: new mongoose.Types.ObjectId(userId), feature: 'agent', llmModel: model,
    inputTokens: usage.input + usage.cacheRead + usage.cacheWrite, outputTokens: usage.output, costUsd,
    ...(held ? { counted: false, pending: held } : { counted: true }),
  });
}

export const mongoBudget: RunBudget = {
  async reserve(userId, runId) {
    const u = await agentUsage(userId);
    const no = refusalOf(u);
    if (no) return { ok: false, status: 402, ...no };
    await LlmUsage.create({ userId: new mongoose.Types.ObjectId(userId), feature: 'agent-hold', llmModel: 'estimate', inputTokens: 0, outputTokens: 0, costUsd: u.estimateUsd, counted: false, pending: holdKey(runId) });
    return { ok: true, estimateUsd: u.estimateUsd };
  },
  async meter(userId, runId, model, usage, costUsd) {
    try { await meterTurn(userId, model, usage, costUsd, turnsKey(runId)); } catch (e) { logger.error('Agent usage was not recorded', e as Error); }
  },
  async settle(userId, runId, _status, didWork) {
    await LlmUsage.deleteMany({ userId: new mongoose.Types.ObjectId(userId), pending: holdKey(runId) });
    // Tokens used always count; the task only when a tool call succeeded.
    await countPending(userId, turnsKey(runId));
    return didWork;
  },
};

/** Meters every turn as used; no allowance, no hold (kept for tools that need no plan, e.g. evals with a real model). */
export const meterOnlyBudget: RunBudget = {
  async reserve() { return { ok: true, estimateUsd: 0 }; },
  async meter(userId, _runId, model, usage, costUsd) {
    try { await meterTurn(userId, model, usage, costUsd); } catch (e) { logger.error('Agent usage was not recorded', e as Error); }
  },
  async settle(_u, _r, _s, didWork) { return didWork; },
};
