import mongoose, { Schema, Document } from 'mongoose';

/**
 * "Download all my content" (services/contentExport/): one row per request.
 * The archive parts are stored at `parts[].key` (under uploads/content-exports/)
 * and files too large for any part stay where they are, offered as their own
 * links (`links[].key`, an original track or export). Keys never leave the
 * server: downloads go through GET /api/content-exports/:id/parts|links/:n,
 * which checks the row is the caller's and not expired, then signs a 10-minute
 * link. Stored parts are removed KEEP_DAYS after `readyAt` (status 'expired');
 * the row itself goes 30 days after that (`purgeAt` TTL), or with the account.
 */

export type ContentExportStatus = 'queued' | 'building' | 'ready' | 'failed' | 'expired';

export interface IContentExportPart { n: number; key: string; sizeBytes: number; files: number }
export interface IContentExportLink { n: number; key: string; path: string; sizeBytes: number }

export interface IContentExport extends Document {
  userId: mongoose.Types.ObjectId;
  scope: 'mine' | 'workspace';
  workspaceId?: mongoose.Types.ObjectId;
  workspaceName?: string;
  status: ContentExportStatus;
  claim?: string;
  heartbeatAt?: Date;
  progress?: { done: number; total: number };
  parts: IContentExportPart[];
  links: IContentExportLink[];
  totals?: { files: number; bytes: number; recordings: number; missing: number };
  error?: string;
  readyAt?: Date;
  expiresAt?: Date;
  emailedAt?: Date;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ContentExportSchema = new Schema<IContentExport>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  scope: { type: String, enum: ['mine', 'workspace'], required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
  workspaceName: { type: String, maxlength: 200 },
  status: { type: String, enum: ['queued', 'building', 'ready', 'failed', 'expired'], default: 'queued' },
  claim: { type: String },
  heartbeatAt: { type: Date },
  progress: { done: { type: Number }, total: { type: Number } },
  parts: { type: [{ _id: false, n: Number, key: String, sizeBytes: Number, files: Number }], default: [] },
  links: { type: [{ _id: false, n: Number, key: String, path: String, sizeBytes: Number }], default: [] },
  totals: { files: Number, bytes: Number, recordings: Number, missing: Number },
  error: { type: String, maxlength: 500 },
  readyAt: { type: Date },
  expiresAt: { type: Date },
  emailedAt: { type: Date },
  purgeAt: { type: Date },
}, { timestamps: true });

ContentExportSchema.index({ userId: 1, createdAt: -1 });
ContentExportSchema.index({ status: 1, expiresAt: 1 });
// One export being made at a time per person: a second request while one runs is refused by the database too.
ContentExportSchema.index({ userId: 1 }, { unique: true, name: 'one_active_per_user', partialFilterExpression: { status: { $in: ['queued', 'building'] } } });
ContentExportSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const ContentExport = mongoose.model<IContentExport>('ContentExport', ContentExportSchema);
