import mongoose, { Document, Schema } from 'mongoose';
import { REPORT_ACTIONS, REPORT_REASONS, TARGET_KINDS, type ReportAction, type ReportReason, type TargetKind } from '../utils/trustRules';

/**
 * A report sent with the Report link on a public page (services/trust/reports.ts).
 * The target is stored by ids worked out on the server, never by the link's
 * secret token (a watch or review token is a key; staff do not need it). The
 * reporter's address is optional, and the connection is kept only as a salted
 * hash for spotting floods. Kept 2 years after it is handled (TTL `purgeAt`).
 */

export interface ReportTarget {
  kind: TargetKind;
  /** Webinar, Recording, Edit, PodcastEpisode or Podcast id; none for a plain link. */
  id?: mongoose.Types.ObjectId;
  /** For a review link of an edit or export: the edit, else the take is `id`. */
  editId?: mongoose.Types.ObjectId;
  ownerId?: mongoose.Types.ObjectId;
  /** The title people saw, for the queue. */
  label: string;
  /** A link that is not a Cue page (kind 'link'); never a token. */
  url?: string;
}

export interface ITrustReport extends Document {
  target: ReportTarget;
  reason: ReportReason;
  details: string;
  email?: string | null;
  reporterId?: mongoose.Types.ObjectId | null;
  ipHash: string;
  status: 'open' | 'actioned' | 'dismissed';
  action?: ReportAction;
  note?: string;
  handledBy?: mongoose.Types.ObjectId;
  handledAt?: Date;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const TrustReportSchema = new Schema<ITrustReport>({
  target: {
    kind: { type: String, enum: [...TARGET_KINDS], required: true },
    id: { type: Schema.Types.ObjectId },
    editId: { type: Schema.Types.ObjectId },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User' },
    label: { type: String, maxlength: 300, default: '' },
    url: { type: String, maxlength: 2048 },
  },
  reason: { type: String, enum: [...REPORT_REASONS], required: true },
  details: { type: String, maxlength: 2000, default: '' },
  email: { type: String, maxlength: 254, default: null },
  reporterId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  ipHash: { type: String, maxlength: 64, required: true },
  status: { type: String, enum: ['open', 'actioned', 'dismissed'], default: 'open' },
  action: { type: String, enum: [...REPORT_ACTIONS] },
  note: { type: String, maxlength: 1000 },
  handledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  handledAt: { type: Date },
  purgeAt: { type: Date },
}, { timestamps: true });

TrustReportSchema.index({ status: 1, createdAt: -1 });
TrustReportSchema.index({ 'target.ownerId': 1, createdAt: -1 });
TrustReportSchema.index({ 'target.kind': 1, 'target.id': 1 });
TrustReportSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const TrustReport = mongoose.model<ITrustReport>('TrustReport', TrustReportSchema);
