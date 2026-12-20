import mongoose from 'mongoose';
import { AgentConfirmation } from '../../models/AgentConfirmation';
import { AgentRun, type AgentRunDraft, type AgentStep, type IAgentRun } from '../../models/AgentRun';
import { confirmationView, type ConfirmationView } from './confirm';
import type { DraftStore } from './tools/types';

/**
 * Reading and writing one run's row (models/AgentRun.ts): the drafts the
 * agent wrote (tier 2, held on the run), its steps, and the view the panel
 * reads. Steps are capped at the last 100.
 */

export const MAX_STEPS = 100;

export function mongoDrafts(runId: string): DraftStore {
  return {
    async save(d) {
      const draft: AgentRunDraft = { ...d, id: new mongoose.Types.ObjectId().toString() };
      await AgentRun.updateOne({ _id: runId }, { $push: { drafts: { $each: [draft], $slice: -50 } } });
      return draft;
    },
    async get(id) {
      const run = await AgentRun.findById(runId).select('drafts').lean<{ drafts?: AgentRunDraft[] }>();
      return run?.drafts?.find((x) => x.id === id) ?? null;
    },
  };
}

export async function pushStep(runId: string, step: AgentStep): Promise<void> {
  await AgentRun.updateOne({ _id: runId }, { $push: { steps: { $each: [step], $slice: -MAX_STEPS } } });
}

export interface RunView {
  id: string; status: string; task: string; model: string; tools: string[];
  steps: Array<Omit<AgentStep, 'at'> & { at: string }>;
  /** `fromStoppedRun`: the run was stopped or ran out of time, so nothing from it can be approved (its approvals are expired). */
  drafts: Array<AgentRunDraft & { fromStoppedRun: boolean }>;
  approvals: ConfirmationView[];
  turns: number; toolCalls: number; costUsd: number; estimateUsd: number; counted: boolean;
  /** Plain text: render as text, never as HTML or Markdown. */
  finalText: string;
  reason?: string; startedAt: string; endedAt: string | null;
}

export async function runView(doc: IAgentRun, withApprovals = true): Promise<RunView> {
  // Plain objects: spreading Mongoose subdocuments would carry their internals.
  const r = (typeof doc.toObject === 'function' ? doc.toObject() : doc) as IAgentRun;
  const approvals = withApprovals ? await AgentConfirmation.find({ runId: r._id }).sort({ createdAt: 1 }) : [];
  return {
    id: String(r._id), status: r.status, task: r.task, model: r.llmModel, tools: r.tools,
    steps: r.steps.map((s) => ({ ...s, at: new Date(s.at).toISOString() })), drafts: r.drafts.map((d) => ({ ...d, fromStoppedRun: r.status === 'stopped' || r.status === 'timeout' || r.reason === 'interrupted' })), approvals: approvals.map(confirmationView),
    turns: r.turns, toolCalls: r.toolCalls, costUsd: r.costUsd, estimateUsd: r.estimateUsd, counted: Boolean(r.counted),
    finalText: r.finalText, ...(r.reason ? { reason: r.reason } : {}), startedAt: r.startedAt.toISOString(), endedAt: r.endedAt ? r.endedAt.toISOString() : null,
  };
}

/** The short form for a list (no steps, drafts or approvals). */
export function runSummary(r: Pick<IAgentRun, '_id' | 'status' | 'task' | 'toolCalls' | 'costUsd' | 'counted' | 'startedAt' | 'endedAt'>): Record<string, unknown> {
  return { id: String(r._id), status: r.status, task: r.task.slice(0, 200), toolCalls: r.toolCalls, costUsd: r.costUsd, counted: Boolean(r.counted), startedAt: r.startedAt.toISOString(), endedAt: r.endedAt ? r.endedAt.toISOString() : null };
}
