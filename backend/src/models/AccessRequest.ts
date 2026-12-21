import mongoose, { Document, Schema } from 'mongoose';
import { GUEST_ROLES, type GuestRole } from './ShowGuest';

/**
 * "Request access" (services/access/requests.ts; Figma's and Google Drive's
 * request flow): a signed-in person who cannot open a show (or whose review
 * link was turned off) asks; the show's workspace owners and admins answer
 * with a guest role on that show, or no. One open request per person and
 * show (unique partial index). Kept 30 days after it is answered (TTL), so
 * the person sees the answer and the team can see who asked.
 */

export interface IAccessRequest extends Document {
  projectId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  message?: string;
  /** Where the person was: the show page, or a closed review link. */
  via: 'show' | 'review_link';
  status: 'pending' | 'approved' | 'denied';
  role?: GuestRole;
  decidedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const ACCESS_REQUEST_KEEP_MS = 30 * 86_400_000;

const AccessRequestSchema = new Schema<IAccessRequest>({
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, maxlength: 500 },
  via: { type: String, enum: ['show', 'review_link'], default: 'show' },
  status: { type: String, enum: ['pending', 'approved', 'denied'], default: 'pending' },
  role: { type: String, enum: GUEST_ROLES },
  decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedAt: { type: Date },
  purgeAt: { type: Date },
}, { timestamps: true });

AccessRequestSchema.index({ projectId: 1, userId: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
AccessRequestSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
AccessRequestSchema.index({ userId: 1 });
AccessRequestSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const AccessRequest = mongoose.model<IAccessRequest>('AccessRequest', AccessRequestSchema);
