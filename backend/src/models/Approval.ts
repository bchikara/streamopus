import mongoose, { Document, Schema } from 'mongoose';
import type { ApprovalStatus } from '../utils/approvalRules';

/**
 * The approval of one export, one take or one social post (services/approvals/;
 * posts only under the workspace rule "Approval required before posting",
 * services/approvals/postGate.ts). One row per
 * thing; each request starts a new round (`round`), and `history` keeps every
 * request and decision with its note. The rules: utils/approvalRules.ts.
 * Deleted with what it is about (services/review/reviewCleanup.ts).
 */

export const APPROVAL_KINDS = ['export', 'take', 'post'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export interface IApprover { userId: mongoose.Types.ObjectId; decision: 'pending' | 'approved' | 'changes_requested'; note?: string; at?: Date }
/** A decision through a review link; `key` is the hashed reviewer key or `u:<userId>` for a signed-in holder. */
export interface ILinkDecision { key: string; name: string; decision: 'approved' | 'changes_requested'; note?: string; at: Date; /** Hashed network address of an anonymous reviewer (utils/linkDecisionGuard.ts). */ src?: string }
export interface IApprovalEvent {
  action: 'requested' | 'approved' | 'changes_requested' | 'withdrawn' | 'reopened';
  by?: mongoose.Types.ObjectId | null; name: string; note?: string; round: number; at: Date;
}

export interface IApproval extends Document {
  kind: ApprovalKind;
  /** The export's or the take's id. */
  targetId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  /** Absent on a post whose source has no take (an older export). */
  recordingId?: mongoose.Types.ObjectId;
  editId?: mongoose.Types.ObjectId;
  /** An export: the fingerprint of the version it was made from. */
  docHash?: string;
  status: ApprovalStatus;
  round: number;
  requestedBy?: mongoose.Types.ObjectId | null;
  requestedAt?: Date;
  note?: string;
  approvers: IApprover[];
  viaLink: boolean;
  /** A post: one approval releases it, and owners and admins may decide unnamed (utils/approvalRules.ts anyOne). */
  anyOne?: boolean;
  links: ILinkDecision[];
  history: IApprovalEvent[];
  /** When the asker needs a decision by (this round); reminders in services/approvals/dueReminders.ts. */
  dueAt?: Date;
  /** The round each reminder went out for (day before, overdue), so each is sent once per round. */
  dueSent?: { soon?: number; late?: number };
  decidedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const MAX_HISTORY = 100;

const ApprovalSchema = new Schema<IApproval>({
  kind: { type: String, enum: APPROVAL_KINDS, required: true },
  targetId: { type: Schema.Types.ObjectId, required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
  editId: { type: Schema.Types.ObjectId, ref: 'Edit' },
  docHash: { type: String },
  status: { type: String, enum: ['draft', 'in_review', 'changes_requested', 'approved'], default: 'draft' },
  round: { type: Number, default: 0 },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  requestedAt: { type: Date },
  note: { type: String, maxlength: 1000 },
  approvers: [{
    _id: false,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    decision: { type: String, enum: ['pending', 'approved', 'changes_requested'], default: 'pending' },
    note: { type: String, maxlength: 1000 },
    at: { type: Date },
  }],
  viaLink: { type: Boolean, default: false },
  anyOne: { type: Boolean },
  links: [{
    _id: false,
    key: { type: String, required: true, maxlength: 100 },
    name: { type: String, maxlength: 80 },
    decision: { type: String, enum: ['approved', 'changes_requested'], required: true },
    note: { type: String, maxlength: 1000 },
    at: { type: Date, default: Date.now },
    src: { type: String, maxlength: 64 },
  }],
  history: [{
    _id: false,
    action: { type: String, enum: ['requested', 'approved', 'changes_requested', 'withdrawn', 'reopened'], required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, maxlength: 80 },
    note: { type: String, maxlength: 1000 },
    round: { type: Number, default: 0 },
    at: { type: Date, default: Date.now },
  }],
  dueAt: { type: Date },
  dueSent: { soon: { type: Number }, late: { type: Number } },
  decidedAt: { type: Date },
}, { timestamps: true });

ApprovalSchema.index({ kind: 1, targetId: 1 }, { unique: true });
ApprovalSchema.index({ 'approvers.userId': 1, status: 1 });
ApprovalSchema.index({ editId: 1 });
ApprovalSchema.index({ recordingId: 1 });
ApprovalSchema.index({ projectId: 1 });
ApprovalSchema.index({ workspaceId: 1 });
ApprovalSchema.index({ status: 1, dueAt: 1 }, { partialFilterExpression: { dueAt: { $exists: true } } });

export const Approval = mongoose.model<IApproval>('Approval', ApprovalSchema);
