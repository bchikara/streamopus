import mongoose, { Schema, Document } from 'mongoose';

/**
 * Export for LMS (adv-scorm-lms, services/lms/): one SCORM package of one
 * finished video, an edit's export (`source: 'export'`) or a webinar's replay
 * (`source: 'webinar'`, `webinarId`; the file is the replay's at build time).
 * The zip is stored at `key` (uploads/lms/<id>/) and kept PACKAGE_KEEP_DAYS
 * (`zipExpiresAt`); downloads go through GET /api/lms/packages/:id/download,
 * so keys never leave the server.
 *
 * A streamed package's player plays from GET /api/lms/stream/<token>: only the
 * token's sha256 is stored (`streamHash`), it works until `streamUntil` and
 * stops at once when revoked (`revokedAt`), the package is deleted, or its
 * export or take is deleted or trashed. `streamKey` is the file it plays.
 * `purgeAt` (TTL) drops the row 30 days after the zip and the link both ended.
 */

export type LmsPackageStatus = 'queued' | 'building' | 'ready' | 'failed';

export interface ILmsPackage extends Document {
  userId: mongoose.Types.ObjectId;
  /** The show (absent for a webinar made without one). */
  projectId?: mongoose.Types.ObjectId;
  source: 'export' | 'webinar';
  exportId?: mongoose.Types.ObjectId | null;
  webinarId?: mongoose.Types.ObjectId | null;
  /** The webinar's session (what the host's pages and this source are keyed by). */
  sessionId?: mongoose.Types.ObjectId | null;
  recordingId?: mongoose.Types.ObjectId | null;
  editId?: mongoose.Types.ObjectId | null;
  title: string;
  version: 'scorm12' | 'scorm2004';
  mode: 'embedded' | 'streamed';
  passPercent: number;
  quiz: boolean;
  quizQuestions?: number;
  status: LmsPackageStatus;
  claim?: string;
  heartbeatAt?: Date;
  error?: string;
  key?: string;
  fileName?: string;
  sizeBytes?: number;
  readyAt?: Date;
  zipExpiresAt?: Date;
  streamHash?: string;
  /** The API address the streamed link is built on (PUBLIC_API_URL, else the creating request's). */
  streamBase?: string;
  streamDays?: number;
  streamKey?: string;
  streamUntil?: Date;
  revokedAt?: Date;
  lastStreamAt?: Date;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const LmsPackageSchema = new Schema<ILmsPackage>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project' },
  source: { type: String, enum: ['export', 'webinar'], required: true },
  exportId: { type: Schema.Types.ObjectId, ref: 'Export', default: null },
  webinarId: { type: Schema.Types.ObjectId, ref: 'Webinar', default: null },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', default: null },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', default: null },
  editId: { type: Schema.Types.ObjectId, ref: 'Edit', default: null },
  title: { type: String, required: true, maxlength: 200 },
  version: { type: String, enum: ['scorm12', 'scorm2004'], required: true },
  mode: { type: String, enum: ['embedded', 'streamed'], required: true },
  passPercent: { type: Number, required: true, min: 10, max: 100 },
  quiz: { type: Boolean, default: false },
  quizQuestions: { type: Number },
  status: { type: String, enum: ['queued', 'building', 'ready', 'failed'], default: 'queued' },
  claim: { type: String },
  heartbeatAt: { type: Date },
  error: { type: String, maxlength: 500 },
  key: { type: String },
  fileName: { type: String, maxlength: 120 },
  sizeBytes: { type: Number },
  readyAt: { type: Date },
  zipExpiresAt: { type: Date },
  streamHash: { type: String, select: false },
  streamBase: { type: String, maxlength: 300 },
  streamDays: { type: Number },
  streamKey: { type: String, select: false },
  streamUntil: { type: Date },
  revokedAt: { type: Date },
  lastStreamAt: { type: Date },
  purgeAt: { type: Date },
}, { timestamps: true });

LmsPackageSchema.index({ exportId: 1, createdAt: -1 });
LmsPackageSchema.index({ sessionId: 1, createdAt: -1 });
LmsPackageSchema.index({ userId: 1 });
LmsPackageSchema.index({ recordingId: 1 });
LmsPackageSchema.index({ status: 1, zipExpiresAt: 1 });
LmsPackageSchema.index({ streamHash: 1 }, { unique: true, partialFilterExpression: { streamHash: { $type: 'string' } } });
LmsPackageSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const LmsPackage = mongoose.model<ILmsPackage>('LmsPackage', LmsPackageSchema);
