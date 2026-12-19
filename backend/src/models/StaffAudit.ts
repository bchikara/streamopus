import mongoose, { Document, Schema } from 'mongoose';

/**
 * Every action Cue staff take in the admin console and the trust queue
 * (services/trust/audit.ts): who, what, on which account and item, and a
 * short note. Lookups are logged too (searching for a person, opening their
 * account, starting "view as"), so the log answers "who looked at this
 * account". No content, tokens or passwords. Kept 2 years (TTL on `at`).
 */

export interface IStaffAudit extends Document {
  actorId: mongoose.Types.ObjectId | null;
  /** 'system' for automatic steps (repeat-infringer suspension). */
  actor: 'staff' | 'system';
  action: string;
  userId?: mongoose.Types.ObjectId | null;
  ref?: { kind: string; id: string } | null;
  detail?: string;
  at: Date;
}

const StaffAuditSchema = new Schema<IStaffAudit>({
  actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  actor: { type: String, enum: ['staff', 'system'], default: 'staff' },
  action: { type: String, required: true, maxlength: 60 },
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  ref: { type: new Schema({ kind: { type: String, maxlength: 30 }, id: { type: String, maxlength: 64 } }, { _id: false }), default: null },
  detail: { type: String, maxlength: 500 },
  at: { type: Date, default: Date.now },
}, { versionKey: false });

StaffAuditSchema.index({ at: -1 });
StaffAuditSchema.index({ userId: 1, at: -1 });
StaffAuditSchema.index({ actorId: 1, at: -1 });
StaffAuditSchema.index({ at: 1 }, { expireAfterSeconds: 2 * 365 * 86_400, name: 'at_ttl' });

export const StaffAudit = mongoose.model<IStaffAudit>('StaffAudit', StaffAuditSchema);
