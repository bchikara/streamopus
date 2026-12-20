import mongoose, { Document, Schema } from 'mongoose';

/**
 * Someone invited to ONE show (Project) without joining its workspace
 * (services/access/guests.ts; Descript's and Figma's per-file guests):
 * `commenter` watches and comments (no seat), `editor` also changes that
 * show's takes, edits and exports (one seat, docs/PRICING.md). A guest never
 * sees the workspace's other shows and cannot use AI features. Found by
 * `userId`, or by `email` until that address signs in verified (then the
 * row is claimed). Removed with the show, the workspace, or when an owner or
 * admin takes it back; `expiresAt` ends it by itself (TTL).
 */

export const GUEST_ROLES = ['commenter', 'editor'] as const;
export type GuestRole = (typeof GUEST_ROLES)[number];

export interface IShowGuest extends Document {
  projectId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  email: string;
  userId?: mongoose.Types.ObjectId;
  role: GuestRole;
  invitedBy: mongoose.Types.ObjectId;
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const MAX_GUESTS_PER_SHOW = 50;

const ShowGuestSchema = new Schema<IShowGuest>({
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  role: { type: String, enum: GUEST_ROLES, required: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date },
}, { timestamps: true });

ShowGuestSchema.index({ projectId: 1, email: 1 }, { unique: true });
ShowGuestSchema.index({ userId: 1 });
ShowGuestSchema.index({ email: 1 });
ShowGuestSchema.index({ workspaceId: 1, role: 1 });
ShowGuestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ShowGuest = mongoose.model<IShowGuest>('ShowGuest', ShowGuestSchema);
