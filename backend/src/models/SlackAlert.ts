import mongoose, { Document, Schema } from 'mongoose';

/**
 * A workspace's Slack alerts for collaboration (services/collabSlack.ts):
 * one Slack incoming webhook (sealed, 'platform-tokens'), either copied from
 * the admin's own Slack connection (the meeting tools' Slack OAuth, which is
 * itself an incoming webhook to one channel) or pasted. Which events post,
 * who set it, and a failure count that turns it off after Slack keeps
 * refusing. One row per workspace; removed with the workspace.
 */

export const SLACK_EVENTS = ['comment', 'mention', 'approval_request', 'approval_decision'] as const;
export type SlackEvent = (typeof SLACK_EVENTS)[number];

export interface ISlackAlert extends Document {
  workspaceId: mongoose.Types.ObjectId;
  webhookSealed: string;
  /** Where it posts, in words: the channel name from Slack, or "a channel" for a pasted address. */
  channel: string;
  source: 'connection' | 'webhook';
  events: SlackEvent[];
  setBy: mongoose.Types.ObjectId;
  failures: number;
  lastError?: string;
  offAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SlackAlertSchema = new Schema<ISlackAlert>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
  webhookSealed: { type: String, required: true, select: false },
  channel: { type: String, maxlength: 120, default: 'a channel' },
  source: { type: String, enum: ['connection', 'webhook'], required: true },
  events: { type: [String], enum: SLACK_EVENTS, default: () => [...SLACK_EVENTS] },
  setBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  failures: { type: Number, default: 0 },
  lastError: { type: String, maxlength: 200 },
  offAt: { type: Date },
}, { timestamps: true });

export const SlackAlert = mongoose.model<ISlackAlert>('SlackAlert', SlackAlertSchema);
