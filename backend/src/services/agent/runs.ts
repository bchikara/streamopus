import { track } from '../analytics/track';
import mongoose from 'mongoose';
import { env } from '../../config/env';
import { AgentRun, type AgentRunStatus, type IAgentRun } from '../../models/AgentRun';
import { AgentConfirmation } from '../../models/AgentConfirmation';
import { logger } from '../../utils/logger';
import { comingSoon } from '../../utils/comingSoon';
import { fetchTransport } from '../llm/transport';
import { LLM_MODELS } from '../llm/types';
import { planFor } from '../usage';
import { currentWorkspace } from '../workspaceAccess';
import { auditObserver } from './audit';
import { AGENT_KEEP_MS, mongoConfirmer } from './confirm';
import { plainText, taskText } from './fence';
import { loopbackApi, type InternalApi } from './internalApi';
import { LOOP_DEFAULTS, runAgentLoop, type LoopOptions } from './loop';
import { e2eModel } from './e2eModel';
import { transportModel } from './model';
import { publish } from './progress';
import { AGENT_SYSTEM } from './prompt';
import { mongoDrafts, pushStep, runSummary, runView, type RunView } from './runStore';
import { CATALOG, loopTools, toolsFor, type ToolObserver } from './tools/catalog';
import type { AgentModel, LoopEvent, LoopResult, LoopStatus, ModelUsage } from './types';

/**
 * Ask Cue runs (agent-run-log): start, stop, list, read. A run is one
 * request from the person, executed in the background by the tool-use loop
 * (loop.ts) with the tools their role and plan allow; its row
 * (models/AgentRun.ts) records each step, the drafts and approvals, totals
 * and how it ended; progress goes out live (progress.ts). One run at a time
 * per person (unique partial index). A stop is a flag on the row, seen
 * within 2 seconds by whichever instance runs the loop. A run left
 * `active` by a crash is closed as failed on the next read (its approvals expire;
 * it counts as a task only if a tool call had succeeded).
 * The budget (budget.ts) holds an estimate at start and settles at the end.
 */

export interface RunBudget {
  reserve(userId: string, runId: string): Promise<{ ok: true; estimateUsd: number } | { ok: false; status: number; code: string; message: string }>;
  meter(userId: string, runId: string, model: string, usage: ModelUsage, costUsd: number): Promise<void>;
  /** Ends the hold and counts every metered turn; true when the run counts as one of the month's tasks (`didWork`: a tool call succeeded). */
  settle(userId: string, runId: string, status: LoopStatus, didWork: boolean): Promise<boolean>;
}

export interface RunDeps {
  available: boolean;
  model: AgentModel;
  modelId: string;
  budget: RunBudget;
  apiFor(userId: string, runId: string, forwardedFor?: string): InternalApi;
  limits?: Pick<LoopOptions, 'maxTurns' | 'maxToolCalls' | 'runTimeoutMs' | 'costCeilingUsd'>;
}

export class RunError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

const controllers = new Map<string, AbortController>();
const STALE_MS = LOOP_DEFAULTS.runTimeoutMs + 2 * 60_000;

/** AGENT_FAKE_MODEL (test stacks only, off in production): the scripted model, no Anthropic call. */
export function appRunDeps(budget: RunBudget): RunDeps {
  const fake = env.AGENT_FAKE_MODEL;
  return {
    available: fake || env.ANTHROPIC_API_KEY.trim().length > 0,
    model: fake ? e2eModel() : transportModel({ apiKey: env.ANTHROPIC_API_KEY, transport: fetchTransport(env.ANTHROPIC_API_KEY) }),
    modelId: LLM_MODELS.default,
    budget,
    apiFor: (userId, runId, forwardedFor) => loopbackApi({ userId, runId, forwardedFor }),
  };
}

/** Whether a tool call of the run succeeded (then it counts as a task, however it ended). */
async function didWork(runId: string): Promise<boolean> {
  return Boolean(await AgentRun.exists({ _id: runId, steps: { $elemMatch: { kind: { $in: ['tool', 'approval'] }, ok: true } } }));
}

/** A stopped, timed-out or interrupted run's prepared actions can no longer be approved. */
async function expireApprovals(runId: string): Promise<void> {
  await AgentConfirmation.updateMany({ runId: new mongoose.Types.ObjectId(runId), status: 'pending' }, { $set: { status: 'expired' } });
}

const ENDS_EARLY: readonly LoopStatus[] = ['stopped', 'timeout'];

/** Closes runs a crash left active (no loop holds them here and they are past any time limit). */
async function settleStale(userId: string, budget: RunBudget): Promise<void> {
  const stale = await AgentRun.find({ userId: new mongoose.Types.ObjectId(userId), active: true, startedAt: { $lt: new Date(Date.now() - STALE_MS) } }).select('_id');
  for (const r of stale) {
    if (controllers.has(String(r._id))) continue;
    const id = String(r._id);
    const done = await AgentRun.updateOne({ _id: r._id, active: true }, { $set: { status: 'failed', reason: 'interrupted', endedAt: new Date(), counted: false }, $unset: { active: 1 } });
    if (!done.modifiedCount) continue;
    await expireApprovals(id);
    const counted = await budget.settle(userId, id, 'failed', await didWork(id)).catch(() => false);
    if (counted) await AgentRun.updateOne({ _id: r._id }, { $set: { counted: true } });
  }
}

/** Writes progress in order (one chain per run) and tells the person. */
function recorder(userId: string, runId: string, tiers: Map<string, number>): { onEvent: (e: LoopEvent) => void; flush: () => Promise<void> } {
  let chain = Promise.resolve();
  const later = (fn: () => Promise<void>): void => { chain = chain.then(fn).catch((e: Error) => logger.warn('Agent run step not saved', { error: e.message })); };
  const onEvent = (e: LoopEvent): void => {
    const at = new Date();
    if (e.type === 'tool_call') publish(userId, runId, { type: 'tool_started', tool: e.name });
    if (e.type === 'tool_result') {
      const step = { at, kind: 'tool' as const, tool: e.name, tier: tiers.get(e.name), ok: e.ok, ms: e.ms };
      later(() => pushStep(runId, step));
      publish(userId, runId, { type: 'step', step: { ...step, at: at.toISOString() } });
    }
    if (e.type === 'text') {
      const step = { at, kind: 'text' as const, text: plainText(e.text).slice(0, 1000) };
      later(() => pushStep(runId, step));
      publish(userId, runId, { type: 'step', step: { ...step, at: at.toISOString() } });
    }
    if (e.type === 'usage') later(() => AgentRun.updateOne({ _id: runId }, { $inc: { costUsd: e.costUsd, turns: 1 } }).then(() => undefined));
  };
  return { onEvent, flush: () => chain };
}

async function finish(userId: string, runId: string, r: LoopResult, budget: RunBudget): Promise<void> {
  if (ENDS_EARLY.includes(r.status)) await expireApprovals(runId);
  const worked = await didWork(runId);
  const counted = await budget.settle(userId, runId, r.status, worked).catch((e: Error) => { logger.error('Agent budget not settled', e); return worked; });
  const status: AgentRunStatus = r.status;
  const finalText = plainText(r.finalText);
  await AgentRun.updateOne({ _id: runId }, {
    $set: { status, turns: r.turns, toolCalls: r.toolCalls, usage: r.usage, costUsd: r.costUsd, finalText, endedAt: new Date(), counted, ...(r.reason ? { reason: r.reason } : {}) },
    $unset: { active: 1, stopRequested: 1 },
  });
  publish(userId, runId, { type: 'end', status, finalText });
  if (counted) track(userId, 'agent_task_run', {}, { dedupeKey: runId });
}

async function execute(run: IAgentRun, deps: RunDeps, forwardedFor?: string): Promise<void> {
  const userId = String(run.userId);
  const runId = String(run._id);
  const ctl = new AbortController();
  controllers.set(runId, ctl);
  const poll = setInterval(() => { void AgentRun.exists({ _id: runId, stopRequested: true }).then((s) => { if (s) ctl.abort(); }).catch(() => undefined); }, 2_000);
  const tiers = new Map(CATALOG.map((t) => [t.name, t.tier]));
  const rec = recorder(userId, runId, tiers);
  const audit = auditObserver(userId, runId);
  const observe: ToolObserver = async (tool, input, ok, extra) => {
    await audit(tool, input, ok, extra);
    if (extra?.confirmationId) {
      const step = { at: new Date(), kind: 'approval' as const, tool: tool.name, tier: 3, ok, confirmationId: extra.confirmationId };
      await pushStep(runId, step);
      publish(userId, runId, { type: 'step', step: { ...step, at: step.at.toISOString() } });
    }
  };
  const tools = loopTools(CATALOG.filter((t) => run.tools.includes(t.name)), { api: deps.apiFor(userId, runId, forwardedFor), drafts: mongoDrafts(runId), userId, runId }, mongoConfirmer(runId), observe);
  try {
    const result = await runAgentLoop({
      model: deps.model, modelId: deps.modelId, system: AGENT_SYSTEM, tools, task: run.task, signal: ctl.signal, onEvent: rec.onEvent,
      onUsage: (model, usage, cost) => deps.budget.meter(userId, runId, model, usage, cost), ...deps.limits,
    });
    await rec.flush();
    await finish(userId, runId, result, deps.budget);
  } finally {
    clearInterval(poll);
    controllers.delete(runId);
  }
}

/** POST /api/agent/runs {task}: checks, holds the estimate, starts the run in the background; answers at once with the run. */
export async function startRun(userId: string, body: unknown, deps: RunDeps, o: { forwardedFor?: string } = {}): Promise<{ run: RunView; done: Promise<void> }> {
  const task = taskText(typeof (body as { task?: unknown } | null)?.task === 'string' ? (body as { task: string }).task : '');
  if (task.length < 3) throw new RunError(400, 'task', 'Say what Ask Cue should do.');
  if (!deps.available) throw new RunError(503, 'ai-unavailable', comingSoon('Ask Cue'));
  await settleStale(userId, deps.budget);
  const [{ ws, role }, plan] = await Promise.all([currentWorkspace(userId), planFor(userId)]);
  const tools = toolsFor({ role, readOnly: plan.readOnly, enforce: env.USAGE_ENFORCE }).map((t) => t.name);
  const id = new mongoose.Types.ObjectId();
  if (await AgentRun.exists({ userId: new mongoose.Types.ObjectId(userId), active: true })) throw new RunError(409, 'busy', 'Ask Cue is already working on a task. Stop it or wait for it to finish.');
  const held = await deps.budget.reserve(userId, String(id));
  if (!held.ok) throw new RunError(held.status, held.code, held.message);
  let run: IAgentRun;
  try {
    run = await AgentRun.create({ _id: id, userId: new mongoose.Types.ObjectId(userId), workspaceId: ws._id, task, active: true, llmModel: deps.modelId, tools, estimateUsd: held.estimateUsd, purgeAt: new Date(Date.now() + AGENT_KEEP_MS) });
  } catch (e) {
    await deps.budget.settle(userId, String(id), 'failed', false).catch(() => false);
    if ((e as { code?: number }).code === 11000) throw new RunError(409, 'busy', 'Ask Cue is already working on a task. Stop it or wait for it to finish.');
    throw e;
  }
  const done = execute(run, deps, o.forwardedFor).catch(async (e: Error) => {
    logger.error('Agent run crashed', e);
    await finish(userId, String(id), { status: 'failed', finalText: '', turns: 0, toolCalls: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, reason: 'crashed' }, deps.budget).catch(() => undefined);
  });
  return { run: await runView(run), done };
}

async function own(userId: string, id: string): Promise<IAgentRun> {
  const r = mongoose.Types.ObjectId.isValid(id) ? await AgentRun.findOne({ _id: id, userId: new mongoose.Types.ObjectId(userId) }) : null;
  if (!r) throw new RunError(404, 'not-found', 'That task was not found.');
  return r;
}

/** POST /api/agent/runs/:id/stop: the loop stops at its next step (here at once, elsewhere within 2 s); the estimate above what was used comes back, the work done still counts. */
export async function stopRun(userId: string, id: string): Promise<RunView> {
  const r = await own(userId, id);
  if (r.active) {
    await AgentRun.updateOne({ _id: r._id, active: true }, { $set: { stopRequested: true } });
    controllers.get(String(r._id))?.abort();
  }
  return runView((await AgentRun.findById(r._id)) ?? r);
}

export async function getRun(userId: string, id: string, budget: RunBudget): Promise<RunView> {
  await settleStale(userId, budget);
  return runView(await own(userId, id));
}

export async function listRuns(userId: string, limit: unknown, budget: RunBudget): Promise<Array<Record<string, unknown>>> {
  await settleStale(userId, budget);
  const n = Math.min(50, Math.max(1, Number(limit) || 20));
  const rows = await AgentRun.find({ userId: new mongoose.Types.ObjectId(userId) }).sort({ startedAt: -1 }).limit(n).select('status task toolCalls costUsd counted startedAt endedAt');
  return rows.map(runSummary);
}

/** Whether this instance runs the loop (the events stream is live only here). */
export const runsHere = (id: string): boolean => controllers.has(id);
