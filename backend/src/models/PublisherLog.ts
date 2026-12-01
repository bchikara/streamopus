import mongoose, { Document, Schema } from 'mongoose';

/**
 * Every decision the Publisher worker or a person made about its drafts, in
 * plain words ("why this clip, why this time", skipped, held, approved,
 * rejected, paused). Shown in Library > Posts > Publisher activity. Kept 180
 * days (TTL); deleted earlier with the workspace, the recording, the
 * connected account, or the account of the person named in `userId`.
 */

export type PublisherLogKind = 'run' | 'draft' | 'skip' | 'auto' | 'approve' | 'reject' | 'edit' | 'queued' | 'hold' | 'fail' | 'pause' | 'resume' | 'settings';

export interface IPublisherLog extends Document {
  workspaceId: mongoose.Types.ObjectId;
  kind: PublisherLogKind;
  message: string;
  /** The person who acted, or whose take it was; absent for the worker's own lines. */
  userId?: mongoose.Types.ObjectId;
  recordingId?: mongoose.Types.ObjectId;
  clipId?: mongoose.Types.ObjectId;
  accountId?: mongoose.Types.ObjectId;
  draftId?: mongoose.Types.ObjectId;
  at: Date;
}

const KEEP_SECONDS = 180 * 86_400;

const PublisherLogSchema = new Schema<IPublisherLog>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  kind: { type: String, required: true },
  message: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', index: true },
  clipId: { type: Schema.Types.ObjectId, ref: 'Clip' },
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', index: true },
  draftId: { type: Schema.Types.ObjectId, ref: 'PublisherDraft' },
  at: { type: Date, default: () => new Date() },
});

PublisherLogSchema.index({ workspaceId: 1, at: -1 });
PublisherLogSchema.index({ at: 1 }, { expireAfterSeconds: KEEP_SECONDS });

export const PublisherLog = mongoose.model<IPublisherLog>('PublisherLog', PublisherLogSchema);
