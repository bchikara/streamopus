import mongoose, { Document, Schema } from 'mongoose';

/**
 * One approved (or skipped) meeting agent action for one person
 * (services/connectors/runAction.ts). Proposals are worked out from the notes
 * on every open and are not stored; a row appears when the person approves
 * or skips one, or autopilot runs it. The unique (meeting, person, key) index
 * is the idempotency guard: a second approve finds the row and never runs the
 * action twice. Deleted with the meeting, its session, or the person's account.
 */

export type AgentActionStatus = 'running' | 'done' | 'failed' | 'skipped';

export interface IAgentAction extends Document {
  meetingId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  /** actionKey() in services/connectors/catalogue.ts. */
  key: string;
  kind: 'task' | 'recap' | 'followup' | 'event';
  tool: string;
  itemId?: string;
  /** What was approved, as sent (an issue title, "Recap to #team"). */
  title: string;
  target?: { id: string; name: string };
  status: AgentActionStatus;
  how: 'manual' | 'autopilot';
  /** The id of what Cue made (Linear issue id, Jira issue key, Asana task gid, Calendar event id), so a retry finds it instead of making another. */
  externalId?: string;
  result?: { url: string; label: string };
  error?: string;
  attempts: number;
  /** When a create request last left for the tool (Jira, Asana, Notion, Calendar): a retry after it looks for the result first. */
  sentAt?: Date;
  startedAt?: Date;
  finishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AgentActionSchema = new Schema<IAgentAction>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    key: { type: String, required: true, maxlength: 200 },
    kind: { type: String, enum: ['task', 'recap', 'followup', 'event'], required: true },
    tool: { type: String, required: true },
    itemId: { type: String },
    title: { type: String, required: true, maxlength: 300 },
    target: { type: { _id: false, id: String, name: String }, default: undefined },
    status: { type: String, enum: ['running', 'done', 'failed', 'skipped'], required: true },
    how: { type: String, enum: ['manual', 'autopilot'], default: 'manual' },
    externalId: { type: String },
    result: { type: { _id: false, url: String, label: String }, default: undefined },
    error: { type: String },
    attempts: { type: Number, default: 0 },
    sentAt: { type: Date },
    startedAt: { type: Date },
    finishedAt: { type: Date },
  },
  { timestamps: true },
);

AgentActionSchema.index({ meetingId: 1, userId: 1, key: 1 }, { unique: true });

export const AgentAction = mongoose.model<IAgentAction>('AgentAction', AgentActionSchema);

/**
 * The audit log of what the agent did for a person: connects, disconnects,
 * every run with its outcome, skips. No tokens and no message bodies; the
 * title of what was sent and where. Kept 400 days, deleted with the account
 * (and a meeting's lines with the meeting).
 */
export type AgentLogEvent = 'connected' | 'disconnected' | 'lost-access' | 'approved' | 'autopilot' | 'done' | 'failed' | 'skipped' | 'undo-skip';

export interface IAgentActionLog extends Document {
  userId: mongoose.Types.ObjectId;
  meetingId?: mongoose.Types.ObjectId;
  tool: string;
  event: AgentLogEvent;
  key?: string;
  detail?: string;
  at: Date;
}

const AgentActionLogSchema = new Schema<IAgentActionLog>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting' },
  tool: { type: String, required: true },
  event: { type: String, required: true },
  key: { type: String },
  detail: { type: String, maxlength: 400 },
  at: { type: Date, default: () => new Date() },
});
AgentActionLogSchema.index({ userId: 1, at: -1 });
AgentActionLogSchema.index({ meetingId: 1 });
AgentActionLogSchema.index({ at: 1 }, { expireAfterSeconds: 400 * 86_400 });

export const AgentActionLog = mongoose.model<IAgentActionLog>('AgentActionLog', AgentActionLogSchema);
