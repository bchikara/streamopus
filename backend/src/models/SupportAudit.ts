import mongoose, { Document, Schema } from 'mongoose';

/**
 * Who on the Cue team looked at or changed a support thread, and when
 * (services/support/supportAudit.ts). Opening a thread counts, because it
 * shows the person's messages, reply address and diagnostics. Holds ids and
 * the action only, never message text. Kept one year, then removed by TTL.
 */

export const SUPPORT_AUDIT_ACTIONS = [
  'view', 'reply', 'note', 'assign', 'status', 'notice', 'key-view', 'key-reply', 'inbound',
] as const;
export type SupportAuditAction = (typeof SUPPORT_AUDIT_ACTIONS)[number];

export const SUPPORT_AUDIT_RETENTION_SECONDS = 365 * 24 * 3600;

export interface ISupportAudit extends Document {
  /** Staff user id; null for the shared-key routes and inbound mail. */
  actorId?: mongoose.Types.ObjectId | null;
  action: SupportAuditAction;
  threadId?: mongoose.Types.ObjectId;
  /** Short machine detail: the new status, 'assigned:<id>', 'unassigned'. Never message text. */
  detail?: string;
  createdAt: Date;
}

const auditSchema = new Schema<ISupportAudit>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    action: { type: String, enum: SUPPORT_AUDIT_ACTIONS, required: true },
    threadId: { type: Schema.Types.ObjectId, ref: 'SupportThread' },
    detail: { type: String, maxlength: 80 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditSchema.index({ threadId: 1, createdAt: -1 });
auditSchema.index({ actorId: 1, createdAt: -1 });
auditSchema.index({ createdAt: 1 }, { expireAfterSeconds: SUPPORT_AUDIT_RETENTION_SECONDS });

export const SupportAudit = mongoose.model<ISupportAudit>('SupportAudit', auditSchema);
