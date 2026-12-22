import mongoose, { Document, Schema } from 'mongoose';
import { withSoftDelete, type ISoftDeleted } from './trash';
import type { TiktokFields, YoutubeFields } from '../services/social/postRules';
import type { FacebookFields, InstagramFields } from '../services/social/metaRules';
import type { LinkedinFields, XFields } from '../services/social/lxRules';
import type { PostDisclosure } from '../services/social/aiDisclosure';

/**
 * One video going to one connected account (services/social/posts.ts,
 * queues/socialPublishQueue.ts). Status in plain steps:
 * scheduled -> uploading -> processing (the platform working on it) ->
 * published (with link) | inbox (a TikTok draft waiting in the app) | failed
 * (with the reason in plain words) | cancelled. `waiting` = held until
 * YouTube's daily quota resets. Kept for 400 days after it finishes
 * (`purgeAt`, TTL), or until deleted, the account is deleted or the
 * workspace removed.
 */

export interface PostMetricsState {
  lastAt?: Date;
  nextAt?: Date;
  failures: number;
  /** Plain words: why the last fetch did not work. */
  error?: string;
  /** Latest lifetime totals, only the metrics the platform gave. */
  latest?: Record<string, number>;
}

export type SocialPostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';

export interface ISocialPost extends Document, ISoftDeleted {
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
  /** Kept so the calendar still names the account after it is disconnected. */
  accountName: string;
  projectId: mongoose.Types.ObjectId;
  source: { kind: 'export' | 'clip'; id: mongoose.Types.ObjectId; aspect?: string; name: string };
  youtube?: YoutubeFields & { publishAt?: string };
  tiktok?: TiktokFields;
  instagram?: InstagramFields;
  facebook?: FacebookFields;
  linkedin?: LinkedinFields;
  x?: XFields;
  /** When it should go out; null: as soon as possible. */
  scheduledAt?: Date | null;
  /** The time came from the workspace's queue posting times (services/social/postingSchedule.ts). */
  queued?: boolean;
  /** The composer's key for one press of Publish: sending it again returns the same posts (no doubles). */
  requestKey?: string;
  /**
   * The AI label (services/social/aiDisclosure.ts): `field` = the platform's
   * API flag (the platform's fields carry aiGenerated: true), `caption` = the
   * line in the words, `in-app` = a TikTok draft the creator labels in the
   * app. `required` when the source was made with Cue's AI avatar. Absent: no label.
   */
  aiDisclosure?: PostDisclosure | null;
  /** Who changed the words or settings last (posts.ts editPost); a post under "Approval required before posting" asks for approval from them too. */
  lastEditedBy?: mongoose.Types.ObjectId;
  /** Made by the Publisher worker from a draft (services/publisher/); `held` while Pause all stops it. */
  publisher?: { draftId: mongoose.Types.ObjectId; auto: boolean; held?: boolean };
  /** One post of a drip (models/DripCampaign.ts, social-crosspost-drip). */
  dripId?: mongoose.Types.ObjectId;
  status: SocialPostStatus;
  /** 0..1 of the file sent. */
  progress: number;
  /** Plain words: why it failed, or why it is waiting. */
  error?: string;
  /**
   * Held, not failed: Cue lost access to the account (token expired or
   * revoked), so the post waits in the queue and goes out once the account
   * is reconnected (services/social/reconnectRelease.ts). Never retried
   * against the platform while held. 'trash': its recording (or edit) is in
   * the Trash (services/social/trashHold.ts); it goes on restore and is
   * cancelled on delete forever. 'approval': the workspace needs an approval
   * before posting (services/approvals/postGate.ts); it goes once approved.
   */
  hold?: 'reconnect' | 'suspended' | 'trash' | 'approval';
  /** Deleted on the platform from Cue (the AI activity log's undo, services/aiActivity/undo.ts). */
  removedAt?: Date;
  removedBy?: mongoose.Types.ObjectId;
  /** Why it stopped or is held, per post: the kind, the platform's own reason code, when. */
  failure?: { kind: 'reconnect' | 'policy' | 'gave-up' | 'other'; code?: string; at: Date };
  /** A transient failure: when Cue tries again by itself. */
  nextTryAt?: Date;
  /** Things worth knowing that did not stop it ("uploaded as private", "thumbnail not set"). */
  notes: string[];
  /** YouTube video id, TikTok publish id, Instagram container id (media id once posted) Facebook video id, LinkedIn video urn or X media id. */
  remoteId?: string;
  url?: string;
  /** A YouTube resumable session address, sealed, so a retry continues instead of starting over. */
  sessionSealed?: string;
  attempts: number;
  /** Bumped each time a job is queued for it, to name the job. */
  jobSeq: number;
  quotaUnits: number;
  /** When the platform got the whole file (status checks stop after a few hours). */
  processingAt?: Date;
  publishedAt?: Date;
  purgeAt?: Date;
  /** The take the video was cut from (per-recording results). Filled at creation; older posts by the metrics sweep. */
  recordingId?: mongoose.Types.ObjectId;
  /** A clip's moment score (0-100) when it was posted: the prediction its results are judged against. */
  clipScore?: number;
  /** The platform's id of the post: YouTube video id, TikTok public post id (not the publish id), Instagram media id, Facebook video id, LinkedIn post urn, X post id. */
  platformPostId?: string;
  /** Results fetching (services/social/metrics): when last and next, failures in a row, the latest totals. */
  metrics?: PostMetricsState;
  createdAt: Date;
  updatedAt: Date;
}

const SocialPostSchema = new Schema<ISocialPost>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true, index: true },
    platform: { type: String, enum: ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'], required: true },
    accountName: { type: String, required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    source: { type: new Schema({ kind: { type: String, enum: ['export', 'clip'], required: true }, id: { type: Schema.Types.ObjectId, required: true }, aspect: String, name: String }, { _id: false }), required: true },
    youtube: { type: Schema.Types.Mixed },
    tiktok: { type: Schema.Types.Mixed },
    instagram: { type: Schema.Types.Mixed },
    facebook: { type: Schema.Types.Mixed },
    linkedin: { type: Schema.Types.Mixed },
    x: { type: Schema.Types.Mixed },
    scheduledAt: { type: Date, default: null },
    queued: { type: Boolean, default: false },
    requestKey: { type: String },
    dripId: { type: Schema.Types.ObjectId, ref: 'DripCampaign', index: { sparse: true } },
    aiDisclosure: { type: new Schema({ how: { type: String, enum: ['field', 'caption', 'in-app'], required: true }, field: String, required: { type: Boolean, default: false } }, { _id: false }), default: undefined },
    lastEditedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publisher: { type: new Schema({ draftId: { type: Schema.Types.ObjectId, required: true }, auto: { type: Boolean, default: false }, held: { type: Boolean } }, { _id: false }) },
    status: { type: String, enum: ['scheduled', 'waiting', 'uploading', 'processing', 'published', 'inbox', 'failed', 'cancelled'], default: 'scheduled' },
    progress: { type: Number, default: 0 },
    error: { type: String },
    notes: { type: [String], default: [] },
    hold: { type: String, enum: ['reconnect', 'suspended', 'trash', 'approval'] },
    removedAt: { type: Date },
    removedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    failure: { type: new Schema({ kind: { type: String, enum: ['reconnect', 'policy', 'gave-up', 'other'], required: true }, code: String, at: { type: Date, required: true } }, { _id: false }) },
    nextTryAt: { type: Date },
    remoteId: { type: String },
    url: { type: String },
    sessionSealed: { type: String, select: false },
    attempts: { type: Number, default: 0 },
    jobSeq: { type: Number, default: 0 },
    quotaUnits: { type: Number, default: 0 },
    processingAt: { type: Date },
    publishedAt: { type: Date },
    purgeAt: { type: Date },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
    clipScore: { type: Number },
    platformPostId: { type: String },
    metrics: {
      type: new Schema({ lastAt: Date, nextAt: Date, failures: { type: Number, default: 0 }, error: String, latest: { type: Schema.Types.Mixed } }, { _id: false }),
    },
  },
  { timestamps: true },
);

SocialPostSchema.index({ workspaceId: 1, scheduledAt: -1, createdAt: -1 });
SocialPostSchema.index({ status: 1 });
SocialPostSchema.index({ userId: 1, requestKey: 1, accountId: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string' } } });
SocialPostSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
// The results sweep: published posts whose next fetch is due.
SocialPostSchema.index({ status: 1, 'metrics.nextAt': 1 });
SocialPostSchema.index({ recordingId: 1 });
// TikTok's daily cap per account (services/social/tiktokQuota.ts recentDirectPosts).
SocialPostSchema.index({ accountId: 1, processingAt: -1 });
// Posts held until their account is reconnected.
SocialPostSchema.index({ accountId: 1, hold: 1 }, { partialFilterExpression: { hold: { $exists: true } } });

// The Trash (agent-soft-delete, models/trash.ts): hidden from every read while deleted.
withSoftDelete(SocialPostSchema);
export const SocialPost = mongoose.model<ISocialPost>('SocialPost', SocialPostSchema);

/** Units of YouTube quota spent per Pacific day (services/social/quota.ts). `_id` = "youtube:YYYY-MM-DD". */
export interface IApiQuota { _id: string; units: number; expiresAt: Date }

const ApiQuotaSchema = new Schema<IApiQuota>({
  _id: { type: String, required: true },
  units: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});
ApiQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ApiQuota = mongoose.model<IApiQuota>('ApiQuota', ApiQuotaSchema);
