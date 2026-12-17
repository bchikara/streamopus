import mongoose, { Document, Schema } from 'mongoose';

/**
 * The Engager (services/engage/): comments on the creator's own published
 * posts, pulled from connected platforms into one inbox, with a reply drafted
 * for the creator to edit and approve.
 *
 * Commenters are third parties, so a row keeps only what answering needs:
 * the commenter's public handle and platform id, the comment text, when it
 * was written and which post it is on. No profile picture, no email, no
 * follower data. Rows go by themselves at `purgeAt` (ENGAGE_KEEP_DAYS after
 * the comment was written), and at once when the account is disconnected or
 * the person who connected it deletes their Cue account (services/engage/cleanup.ts).
 */

export const ENGAGE_CATEGORIES = ['question', 'praise', 'spam', 'abuse', 'negative', 'sensitive', 'other'] as const;
export type EngageCategory = (typeof ENGAGE_CATEGORIES)[number];

/**
 * new: waiting for the creator. sending: a reply is on its way (claimed, see
 * services/engage/send.ts). sent: answered from Cue. answered: the creator
 * answered on the platform itself. hidden: spam, out of the inbox (and held
 * for review on the platform when they chose that). escalated: abuse flagged
 * to the workspace's owners and admins. done: dismissed without a reply.
 */
export const COMMENT_STATUSES = ['new', 'sending', 'sent', 'answered', 'hidden', 'escalated', 'done'] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

export interface IEngageComment extends Document {
  workspaceId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  platform: string;
  /** The comment's id on the platform. */
  externalId: string;
  /** What a reply attaches to (YouTube: the top-level comment id). */
  threadId: string;
  /** The platform's id of the video or media it is on. */
  remoteVideoId: string;
  /** The Cue post (models/SocialPost.ts) it is on, for the title and the clip it came from. */
  postId?: mongoose.Types.ObjectId;
  author: { handle: string; platformId: string };
  text: string;
  writtenAt: Date;
  category: EngageCategory;
  /** Why it was put in that category, in plain words ("asks a question"). */
  reason: string;
  status: CommentStatus;
  draft?: { text: string; by: 'ai' | 'rules' | 'person'; at: Date };
  /** The reply that went out. */
  reply?: { text: string; remoteId?: string; at?: Date; by: 'person' | 'autopilot'; userId?: mongoose.Types.ObjectId };
  /** The send in flight: its key (also the audit row's key) and when it was claimed. */
  sendKey?: string;
  claimedAt?: Date;
  /** Plain words on why the last send did not go. */
  sendError?: string;
  /** True when hidden on the platform too (held for review), not only in Cue. */
  hiddenOnPlatform?: boolean;
  /** Its mood for the sentiment summary (utils/sentimentRules.ts): read by the rules on arrival, by the model when someone asks. */
  sentiment?: 'positive' | 'neutral' | 'negative' | 'question';
  sentimentBy?: 'rules' | 'ai';
  purgeAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const EngageCommentSchema = new Schema<IEngageComment>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true, index: true },
    platform: { type: String, required: true },
    externalId: { type: String, required: true },
    threadId: { type: String, required: true },
    remoteVideoId: { type: String, required: true },
    postId: { type: Schema.Types.ObjectId, ref: 'SocialPost' },
    author: { type: new Schema({ handle: { type: String, default: '' }, platformId: { type: String, default: '' } }, { _id: false }), required: true },
    text: { type: String, required: true, maxlength: 10_000 },
    writtenAt: { type: Date, required: true },
    category: { type: String, enum: ENGAGE_CATEGORIES, required: true },
    reason: { type: String, default: '' },
    status: { type: String, enum: COMMENT_STATUSES, default: 'new' },
    draft: { type: new Schema({ text: String, by: { type: String, enum: ['ai', 'rules', 'person'] }, at: Date }, { _id: false }) },
    reply: { type: new Schema({ text: String, remoteId: String, at: Date, by: { type: String, enum: ['person', 'autopilot'] }, userId: Schema.Types.ObjectId }, { _id: false }) },
    sendKey: { type: String },
    claimedAt: { type: Date },
    sendError: { type: String },
    hiddenOnPlatform: { type: Boolean },
    sentiment: { type: String, enum: ['positive', 'neutral', 'negative', 'question'] },
    sentimentBy: { type: String, enum: ['rules', 'ai'] },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true },
);

EngageCommentSchema.index({ accountId: 1, externalId: 1 }, { unique: true });
EngageCommentSchema.index({ workspaceId: 1, status: 1, writtenAt: -1 });
EngageCommentSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
// The sentiment summary per post (services/engage/sentiment.ts).
EngageCommentSchema.index({ workspaceId: 1, postId: 1 });

export const EngageComment = mongoose.model<IEngageComment>('EngageComment', EngageCommentSchema);

/**
 * Engager settings and polling state for one connected account. Autopilot is
 * off by default; when on it only answers the categories listed (praise only
 * today, see services/engage/autopilot.ts), at most `dailyCap` a UTC day.
 * `voice` keeps a few of the creator's own recent replies (their words, not
 * commenters') so drafts sound like them.
 */
export interface IEngageSettings extends Document {
  accountId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  /** `ackAt`: when the person turning it on accepted the warning; autopilot without it stays off (services/engage/autopilot.ts autopilotOn). */
  autopilot: { on: boolean; categories: string[]; dailyCap: number; day: string; sent: number; ackAt?: Date };
  voice: string[];
  /** Newest comment time seen: the next poll stops paging once it reaches it. */
  cursor?: Date;
  lastPolledAt?: Date;
  nextPollAt: Date;
  /** Plain words on why the last poll failed. */
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const EngageSettingsSchema = new Schema<IEngageSettings>(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true, unique: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    autopilot: {
      type: new Schema({
        on: { type: Boolean, default: false }, categories: { type: [String], default: ['praise'] },
        dailyCap: { type: Number, default: 20 }, day: { type: String, default: '' }, sent: { type: Number, default: 0 }, ackAt: { type: Date },
      }, { _id: false }),
      default: () => ({}),
    },
    voice: { type: [String], default: [] },
    cursor: { type: Date },
    lastPolledAt: { type: Date },
    nextPollAt: { type: Date, default: () => new Date() },
    lastError: { type: String },
  },
  { timestamps: true },
);
EngageSettingsSchema.index({ nextPollAt: 1 });

export const EngageSettings = mongoose.model<IEngageSettings>('EngageSettings', EngageSettingsSchema);

/**
 * What the Engager sent, one row per reply (or platform hide): who approved
 * it (or autopilot), the words, where, the platform's id for it and the
 * quota it cost. `key` is unique, so one approval can never be logged or
 * sent twice. The commenter's handle and words are not copied here; the
 * comment's platform id is dropped when the account is disconnected.
 * Kept 400 days (`purgeAt`), or until the workspace's connector deletes their account.
 */
export interface IEngageLog extends Document {
  key: string;
  workspaceId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  platform: string;
  action: 'reply' | 'hide';
  mode: 'person' | 'autopilot';
  userId?: mongoose.Types.ObjectId;
  commentExternalId?: string;
  text?: string;
  remoteId?: string;
  category: string;
  quotaUnits: number;
  /** sent, or failed with the plain reason. */
  outcome: 'sent' | 'failed';
  error?: string;
  purgeAt: Date;
  createdAt: Date;
}

const EngageLogSchema = new Schema<IEngageLog>(
  {
    key: { type: String, required: true, unique: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true, index: true },
    platform: { type: String, required: true },
    action: { type: String, enum: ['reply', 'hide'], required: true },
    mode: { type: String, enum: ['person', 'autopilot'], required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    commentExternalId: { type: String },
    text: { type: String },
    remoteId: { type: String },
    category: { type: String, default: '' },
    quotaUnits: { type: Number, default: 0 },
    outcome: { type: String, enum: ['sent', 'failed'], required: true },
    error: { type: String },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
EngageLogSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const EngageLog = mongoose.model<IEngageLog>('EngageLog', EngageLogSchema);
