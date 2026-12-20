import mongoose, { Document, Schema } from 'mongoose';

/**
 * One "Ask Cue" agent run (services/agent/runs.ts): the person's request,
 * each step (a tool call with its tier and outcome, a line the model said,
 * an approval it prepared), the post drafts it wrote (held here, nothing
 * left Cue), totals (turns, tool calls, tokens, estimated cost), how it
 * ended, and whether it counts as one of the plan's tasks. Tool inputs and
 * outputs are not stored (they hold transcript text); the model's own lines
 * are, as plain text, capped. Kept 90 days (`purgeAt`), deleted with the
 * account. `active` is set only while the run is queued or running: a
 * unique partial index on it gives each person at most one run at a time.
 */

export const AGENT_RUN_STATUSES = ['running', 'done', 'stopped', 'timeout', 'limit', 'budget', 'refused', 'failed'] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

export interface AgentStep {
  at: Date;
  kind: 'tool' | 'text' | 'approval';
  tool?: string;
  tier?: number;
  ok?: boolean;
  ms?: number;
  confirmationId?: string;
  text?: string;
}

export interface AgentRunDraft { id: string; clipId: string; accountId: string; platform: string; fields: Record<string, unknown> }

export interface IAgentRun extends Document {
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  task: string;
  status: AgentRunStatus;
  active?: boolean;
  stopRequested?: boolean;
  /** The model id (llmModel, as in LlmUsage: `model` is taken by Mongoose documents). */
  llmModel: string;
  /** The tools this run was given (after role and plan), in order. */
  tools: string[];
  steps: AgentStep[];
  drafts: AgentRunDraft[];
  turns: number;
  toolCalls: number;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  costUsd: number;
  /** Held from the AI allowance at start (services/agent/budget.ts), released at the end. */
  estimateUsd: number;
  /** Whether it counts as one of the month's tasks (a finished run; a stopped or failed one is refunded). */
  counted?: boolean;
  finalText: string;
  reason?: string;
  startedAt: Date;
  endedAt?: Date;
  purgeAt: Date;
}

const StepSchema = new Schema<AgentStep>({
  at: { type: Date, required: true },
  kind: { type: String, enum: ['tool', 'text', 'approval'], required: true },
  tool: { type: String, maxlength: 60 },
  tier: Number,
  ok: Boolean,
  ms: Number,
  confirmationId: { type: String, maxlength: 24 },
  text: { type: String, maxlength: 1000 },
}, { _id: false });

const DraftSchema = new Schema<AgentRunDraft>({
  id: { type: String, required: true },
  clipId: { type: String, required: true },
  accountId: { type: String, required: true },
  platform: { type: String, required: true },
  fields: { type: Schema.Types.Mixed, default: {} },
}, { _id: false, minimize: false });

const AgentRunSchema = new Schema<IAgentRun>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, immutable: true },
  task: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: AGENT_RUN_STATUSES, default: 'running' },
  active: { type: Boolean },
  stopRequested: { type: Boolean },
  llmModel: { type: String, required: true },
  tools: { type: [String], default: [] },
  steps: { type: [StepSchema], default: [] },
  drafts: { type: [DraftSchema], default: [] },
  turns: { type: Number, default: 0 },
  toolCalls: { type: Number, default: 0 },
  usage: { input: { type: Number, default: 0 }, output: { type: Number, default: 0 }, cacheRead: { type: Number, default: 0 }, cacheWrite: { type: Number, default: 0 } },
  costUsd: { type: Number, default: 0 },
  estimateUsd: { type: Number, default: 0 },
  counted: { type: Boolean },
  finalText: { type: String, default: '', maxlength: 4000 },
  reason: { type: String, maxlength: 40 },
  startedAt: { type: Date, default: Date.now },
  endedAt: { type: Date },
  purgeAt: { type: Date, required: true },
}, { minimize: false });

AgentRunSchema.index({ userId: 1, startedAt: -1 });
AgentRunSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active_run_per_user' });
AgentRunSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const AgentRun = mongoose.model<IAgentRun>('AgentRun', AgentRunSchema);
