import mongoose, { Document, Schema } from 'mongoose';

/**
 * One action an "Ask Cue" agent run prepared that leaves Cue or cannot be
 * undone (risk tier 3: schedule a post, approve a Publisher draft), waiting
 * for the person's click (services/agent/confirm.ts). The exact internal
 * call is kept here, on the server, with a hash of user, run, tool, input
 * and call; the model only ever learns the id. Single use: pending ->
 * running -> done | failed, or declined / expired. Deleted with its run
 * (`purgeAt`, 90 days) and with the account.
 */

export type ConfirmationStatus = 'pending' | 'running' | 'done' | 'failed' | 'declined' | 'expired';

export interface IAgentConfirmation extends Document {
  userId: mongoose.Types.ObjectId;
  runId: mongoose.Types.ObjectId;
  tool: string;
  /** What the person approves: a short line and the preview the tool built (the post's words, account, time). */
  summary: string;
  preview: Record<string, unknown>;
  input: Record<string, unknown>;
  call: { method: 'POST'; path: string; body: Record<string, unknown> };
  /** The person's own changes sent with their Approve (services/agent/approvalEdits.ts), applied on top of `call`; null = none. */
  edits?: Record<string, unknown> | null;
  /** SHA-256 over user, run, tool, input and call: checked again when the click is redeemed. */
  argsHash: string;
  status: ConfirmationStatus;
  expiresAt: Date;
  decidedAt?: Date;
  /** The route's answer when it ran: status and a short message, never the body. */
  result?: { status: number; message?: string };
  purgeAt: Date;
  createdAt: Date;
}

const AgentConfirmationSchema = new Schema<IAgentConfirmation>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  runId: { type: Schema.Types.ObjectId, ref: 'AgentRun', required: true, immutable: true },
  tool: { type: String, required: true, immutable: true, maxlength: 60 },
  summary: { type: String, required: true, maxlength: 300 },
  preview: { type: Schema.Types.Mixed, default: {} },
  input: { type: Schema.Types.Mixed, default: {}, immutable: true },
  call: { type: Schema.Types.Mixed, required: true, immutable: true },
  argsHash: { type: String, required: true, immutable: true },
  edits: { type: Schema.Types.Mixed, default: null },
  status: { type: String, enum: ['pending', 'running', 'done', 'failed', 'declined', 'expired'], default: 'pending' },
  expiresAt: { type: Date, required: true },
  decidedAt: { type: Date },
  result: { type: new Schema({ status: Number, message: { type: String, maxlength: 200 } }, { _id: false }) },
  purgeAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, minimize: false });

AgentConfirmationSchema.index({ runId: 1, createdAt: 1 });
AgentConfirmationSchema.index({ userId: 1, status: 1 });
AgentConfirmationSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const AgentConfirmation = mongoose.model<IAgentConfirmation>('AgentConfirmation', AgentConfirmationSchema);
