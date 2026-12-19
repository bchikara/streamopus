import mongoose, { Document, Schema } from 'mongoose';

/**
 * A post the Publisher worker wrote for one clip and one connected account
 * (services/publisher/). pending -> approved (waiting for the clip's file)
 * -> queued (a SocialPost exists, `postId`) | rejected | failed (reason in
 * `error`). One row per clip and account, ever (unique index): that is the
 * "never post the same clip to the same account twice" rule, and a rejected
 * clip is never drafted again. Deleted with the recording, the clip's
 * workspace, the connected account, or the account of the person it was
 * written for; decided rows go 400 days after the decision (`purgeAt`).
 */

export type DraftStatus = 'pending' | 'approved' | 'queued' | 'rejected' | 'failed';

export interface IPublisherDraft extends Document {
  workspaceId: mongoose.Types.ObjectId;
  /** The clip owner (the person whose take it is). */
  userId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  platform: string;
  accountName: string;
  clipId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  clipTitle: string;
  score: number;
  /** The platform's fields as the composer sends them ({title, description...} or {caption...}). */
  fields: Record<string, unknown>;
  /** Who wrote the words: the AI provider, or the built-in rules (no key, or the AI call failed). */
  copyBy: 'ai' | 'rules';
  /** The time it was placed at; null when there was no free posting time. */
  proposedAt?: Date | null;
  why: { clip: string; time: string };
  status: DraftStatus;
  /** Approved by the account's autopilot rules, not a person. */
  auto: boolean;
  decidedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  edited: boolean;
  postId?: mongoose.Types.ObjectId;
  error?: string;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PublisherDraftSchema = new Schema<IPublisherDraft>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true },
    platform: { type: String, required: true },
    accountName: { type: String, required: true },
    clipId: { type: Schema.Types.ObjectId, ref: 'Clip', required: true, index: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    clipTitle: { type: String, default: '' },
    score: { type: Number, required: true },
    fields: { type: Schema.Types.Mixed, required: true },
    copyBy: { type: String, enum: ['ai', 'rules'], required: true },
    proposedAt: { type: Date, default: null },
    why: { type: new Schema({ clip: String, time: String }, { _id: false }), required: true },
    status: { type: String, enum: ['pending', 'approved', 'queued', 'rejected', 'failed'], default: 'pending' },
    auto: { type: Boolean, default: false },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: { type: Date },
    edited: { type: Boolean, default: false },
    postId: { type: Schema.Types.ObjectId, ref: 'SocialPost' },
    error: { type: String },
    purgeAt: { type: Date },
  },
  { timestamps: true },
);

PublisherDraftSchema.index({ accountId: 1, clipId: 1 }, { unique: true });
PublisherDraftSchema.index({ workspaceId: 1, status: 1, proposedAt: 1 });
PublisherDraftSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const PublisherDraft = mongoose.model<IPublisherDraft>('PublisherDraft', PublisherDraftSchema);
