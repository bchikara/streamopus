import mongoose, { Document, Schema } from 'mongoose';

/**
 * One change to a workspace's meeting policy (utils/meetingPolicy.ts): who
 * made it, when, and each rule from what to what. Shown to the workspace's
 * owners and admins under the policy in Settings > Meeting rules. Only the
 * actor's id is kept (the name is read when shown, so a deleted account
 * reads "A former member"). Kept 400 days, like the agent's audit log, and
 * deleted with the workspace.
 */

export interface IMeetingPolicyAudit extends Document {
  workspaceId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  changes: Array<{ key: string; from: string; to: string }>;
  createdAt: Date;
}

const AuditSchema = new Schema<IMeetingPolicyAudit>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  changes: { type: [{ _id: false, key: String, from: String, to: String }], default: [] },
}, { timestamps: { createdAt: true, updatedAt: false } });

AuditSchema.index({ workspaceId: 1, createdAt: -1 });
export const POLICY_AUDIT_DAYS = 400;
AuditSchema.index({ createdAt: 1 }, { expireAfterSeconds: POLICY_AUDIT_DAYS * 24 * 3600 });

export const MeetingPolicyAudit = mongoose.model<IMeetingPolicyAudit>('MeetingPolicyAudit', AuditSchema);
export default MeetingPolicyAudit;
