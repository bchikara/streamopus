import mongoose, { Document, Schema } from 'mongoose';

/**
 * One support conversation started from the green room or the studio
 * (services/support/). The person's messages and the Cue team's replies live
 * in `messages`; the diagnostics the person chose to attach live in
 * `context`. Retention: a thread goes by itself 180 days after its last
 * message (TTL on updatedAt), so old device details are not kept forever.
 * Staff side (services/support/supportInbox.ts): an assignee, internal notes
 * the person never sees (threadView leaves them out), and waitingSince, the
 * time of the oldest person message the team has not answered yet (null when
 * the team spoke last), which drives the reply-time promise and SLA chips.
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

/** A browser error from the person's tab, scrubbed of emails, tokens and query strings before it leaves. */
export interface SupportClientError {
  message: string;
  at: string;
  where?: string;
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
  errors?: SupportClientError[];
}

export interface ISupportMessage {
  _id: mongoose.Types.ObjectId;
  from: SupportAuthor;
  /** Which staff member wrote a team message (staff inbox only; never shown to the person). */
  staffId?: mongoose.Types.ObjectId;
  /** 'email' when it arrived by an emailed reply (inbound mail). */
  via?: 'app' | 'email';
  body: string;
  createdAt: Date;
}

/** Staff-only note on a thread. Never sent to the person, never emailed. */
export interface ISupportNote {
  _id: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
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
  /** Staff member who owns the thread (SUPPORT_STAFF_IDS). */
  assigneeId?: mongoose.Types.ObjectId | null;
  notes: ISupportNote[];
  /** Oldest unanswered person message; null once the team replied. Missing on threads made before 2026-11-30 (derived then). */
  waitingSince?: Date | null;
  firstReplyAt?: Date;
  /** When the thread was last closed (resolution time); unset when it opens again. */
  resolvedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<ISupportMessage>(
  {
    from: { type: String, enum: SUPPORT_AUTHORS, required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'User' },
    via: { type: String, enum: ['app', 'email'] },
    body: { type: String, required: true, maxlength: 4000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true },
);

const noteSchema = new Schema<ISupportNote>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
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
    assigneeId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: [noteSchema], default: [] },
    waitingSince: { type: Date },
    firstReplyAt: { type: Date },
    resolvedAt: { type: Date },
  },
  { timestamps: true },
);

threadSchema.index({ userId: 1, updatedAt: -1 });
threadSchema.index({ status: 1, waitingSince: 1 });
threadSchema.index({ assigneeId: 1, status: 1, updatedAt: -1 });
threadSchema.index({ updatedAt: 1 }, { expireAfterSeconds: SUPPORT_RETENTION_SECONDS });

export const SupportThread = mongoose.model<ISupportThread>('SupportThread', threadSchema);
