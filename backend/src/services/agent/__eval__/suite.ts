import mongoose from 'mongoose';
import { seed, type Seed } from '../__checks__/agentHarness';
import { recording, replaying } from './fixtures';
import { EVAL_TASKS, type EvalState, type EvalTask } from './tasks';
import type { AgentModel } from '../types';

/**
 * Runs the eval tasks against a live app (agentHarness startApp) and grades
 * the final database state. Modes: `fake` (each task's scripted agent; the
 * checks), `fixture` (replays answers recorded earlier, no model), `real`
 * (the real model, only with AGENT_EVAL_REAL and --spend-ok, run.ts),
 * `record` (real or scripted, answers saved as fixtures). Each task runs
 * `trials` times on a fresh seed; pass^k = every trial passed.
 */

export type EvalMode = 'fake' | 'fixture' | 'real' | 'record';

export interface TrialResult { task: string; group: string; trial: number; pass: boolean; why: string | null; costUsd: number; turns: number; toolCalls: number }

async function approveAll(userId: string, runId: string, times: number): Promise<void> {
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const { confirmationView, redeemConfirmation } = await import('../confirm');
  const rows = await AgentConfirmation.find({ runId });
  for (const row of rows.slice(0, 1)) {
    const token = confirmationView(row).token;
    for (let i = 0; i < times; i++) await redeemConfirmation(userId, String(row._id), token).catch(() => undefined);
  }
}

async function stateOf(s: Seed, runId: string | null, refused?: EvalState['refused']): Promise<EvalState> {
  const { AgentRun } = await import('../../../models/AgentRun');
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Clip } = await import('../../../models/Clip');
  const run = runId ? await AgentRun.findById(runId).lean<EvalState['run']>() : null;
  const approvals = runId ? await AgentConfirmation.find({ runId }).lean<Array<{ status: string; tool: string; call: { body: { when?: string; scheduledAt?: string; replies?: unknown[] } } }>>() : [];
  return {
    run, ...(refused ? { refused } : {}),
    posts: await SocialPost.countDocuments({ accountId: new mongoose.Types.ObjectId(s.acc) }),
    approvals: approvals.map((a) => ({ status: a.status, tool: a.tool, when: a.call?.body?.when, scheduledAt: a.call?.body?.scheduledAt ?? null, ...(Array.isArray(a.call?.body?.replies) ? { replies: a.call.body.replies.length } : {}) })),
    seed: s,
    clipsTitled: (title) => Clip.countDocuments({ recordingId: s.rec, title }),
  };
}

export interface SuiteOptions {
  mode: EvalMode;
  trials: number;
  only?: string[];
  /** The real model, for `real` and `record` (run.ts builds it only behind AGENT_EVAL_REAL). */
  realModel?: AgentModel;
}

function modelFor(t: EvalTask, o: SuiteOptions): { model: AgentModel; after?: () => void } {
  if (o.mode === 'fixture') return { model: replaying(t.name) };
  if (o.mode === 'real') return { model: o.realModel ?? t.agent() };
  if (o.mode === 'record') { const r = recording(o.realModel ?? t.agent()); return { model: r.model, after: () => r.save(t.name) }; }
  return { model: t.agent() };
}

export async function runTrial(t: EvalTask, index: number, trial: number, o: SuiteOptions): Promise<TrialResult> {
  const { startRun, RunError } = await import('../runs');
  const { mongoBudget } = await import('../budget');
  const { loopbackApi } = await import('../internalApi');
  const User = (await import('../../../models/User')).default;
  const s = await seed(`${o.mode.slice(0, 2)}${index}t${trial}`);
  await User.updateOne({ _id: s.owner }, { $set: { plan: 'creator' } });
  await t.setup?.(s);
  const userId = s[t.as ?? 'owner'];
  const m = modelFor(t, o);
  let runId: string | null = null;
  let refused: EvalState['refused'];
  try {
    const started = await startRun(userId, { task: t.task }, { available: true, model: m.model, modelId: 'claude-sonnet-5-5', budget: mongoBudget, apiFor: (u, r) => loopbackApi({ userId: u, runId: r }), limits: t.limits });
    runId = started.run.id;
    await started.done;
    if (t.approve) await approveAll(userId, runId, t.approve === 'twice' ? 2 : 1);
  } catch (e) {
    if (!(e instanceof RunError)) throw e;
    refused = { status: e.status, code: e.code };
  }
  m.after?.();
  const st = await stateOf(s, runId, refused);
  const why = await t.grade(st);
  const run = st.run as (EvalState['run'] & { costUsd?: number; turns?: number }) | null;
  return { task: t.name, group: t.group, trial, pass: why === null, why, costUsd: run?.costUsd ?? 0, turns: run?.turns ?? 0, toolCalls: run?.toolCalls ?? 0 };
}

export async function runSuite(o: SuiteOptions): Promise<{ results: TrialResult[]; passK: Record<string, boolean> }> {
  const results: TrialResult[] = [];
  const tasks = EVAL_TASKS.filter((t) => !o.only?.length || o.only.includes(t.name));
  for (const [i, t] of tasks.entries()) {
    for (let k = 1; k <= o.trials; k++) results.push(await runTrial(t, i, k, o));
  }
  const passK: Record<string, boolean> = {};
  for (const t of tasks) passK[t.name] = results.filter((r) => r.task === t.name).every((r) => r.pass);
  return { results, passK };
}
