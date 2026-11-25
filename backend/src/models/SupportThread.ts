import mongoose, { Document, Schema } from 'mongoose';

/**
 * One support conversation started from the green room or the studio
 * (services/support/). The person's messages and the Cue team's replies live
 * in `messages`; the diagnostics the person chose to attach live in
 * `context`. Retention: a thread goes by itself 180 days after its last
 * message (TTL on updatedAt), so old device details are not kept forever.
 */

export const SUPPORT_ROLES = ['host', 'producer', 'guest', 'other'] as const;
export type SupportRole = (typeof SUPPORT_ROLES)[number];
export const SUPPORT_STATUSES = ['open', 'closed'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export const SUPPORT_AUTHORS = ['person', 'team'] as const;
export type SupportAuthor = (typeof SUPPORT_AUTHORS)[number];

export const SUPPORT_RETENTION_SECONDS = 180 * 24 * 3600;

export interface SupportChecks {
  camera?: boolean | null;
  micHeard?: boolean | null;
  headphones?: boolean | null;
  uplinkMbps?: number | null;
  permission?: string;
}

export interface SupportContext {
  page?: string;
  sessionId?: string;
  role?: SupportRole;
  browser?: string;
  os?: string;
  device?: string;
  screen?: string;
  language?: string;
  online?: boolean;
  checks?: SupportChecks;
}

export interface ISupportMessage {
  _id: mongoose.Types.ObjectId;
  from: SupportAuthor;
  body: string;
  createdAt: Date;
}

export interface ISupportThread extends Document {
  userId: mongoose.Types.ObjectId;
  sessionId?: mongoose.Types.ObjectId;
  role: SupportRole;
  /** Where the team's reply also goes: the account email, or one a guest typed. Empty: in-app only. */
  replyEmail?: string;
  /** Empty when the person turned diagnostics off. */
  context?: SupportContext;
  messages: ISupportMessage[];
  status: SupportStatus;
  /** Last time the team was emailed about this thread (follow-ups are batched, services/support/supportRules.ts). */
  teamNotifiedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<ISupportMessage>(
  {
    from: { type: String, enum: SUPPORT_AUTHORS, required: true },
    body: { type: String, required: true, maxlength: 4000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true },
);

const threadSchema = new Schema<ISupportThread>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session' },
    role: { type: String, enum: SUPPORT_ROLES, default: 'other' },
    replyEmail: { type: String, maxlength: 200 },
    context: { type: Schema.Types.Mixed },
    messages: { type: [messageSchema], default: [] },
    status: { type: String, enum: SUPPORT_STATUSES, default: 'open' },
    teamNotifiedAt: { type: Date },
  },
  { timestamps: true },
);

threadSchema.index({ userId: 1, updatedAt: -1 });
threadSchema.index({ updatedAt: 1 }, { expireAfterSeconds: SUPPORT_RETENTION_SECONDS });

export const SupportThread = mongoose.model<ISupportThread>('SupportThread', threadSchema);
