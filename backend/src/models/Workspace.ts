import mongoose, { Document, Schema } from 'mongoose';
import type { WorkspaceRole } from '../utils/workspaceRoles';

/**
 * A team that owns shows, takes, edits, exports, setups and brand kits.
 * Everyone has a personal one (`personalOf`), made the first time it is
 * needed; their documents from before workspaces belong to it without being
 * touched (utils/workspaceRoles.ts docHome). Members are kept on the
 * workspace, the owner among them.
 */

export interface IWorkspaceMember {
  userId: mongoose.Types.ObjectId;
  role: WorkspaceRole;
  joinedAt: Date;
}

export interface IWorkspace extends Document {
  name: string;
  ownerId: mongoose.Types.ObjectId;
  /** Set on a person's own workspace: their user id. */
  personalOf?: mongoose.Types.ObjectId;
  members: IWorkspaceMember[];
  /**
   * Team rules set by owners and admins. requireApproval: exports download only once approved (utils/approvalRules.ts). requirePostApproval: social posts go out only once approved (services/approvals/postGate.ts).
   * requireTwoStep: members without two-step sign-in cannot open the workspace's work (services/twoStep/enrolled.ts);
   * askAfterSocial: members with two-step give a code after Google/GitHub sign-in too.
   */
  settings?: { requireApproval?: boolean; requirePostApproval?: boolean; requireTwoStep?: boolean; askAfterSocial?: boolean; meetings?: Record<string, unknown>; chatWords?: { useDefaults?: boolean; words?: string[] }; whiteLabel?: Record<string, unknown> };
  createdAt: Date;
  updatedAt: Date;
}

const MemberSchema = new Schema<IWorkspaceMember>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['owner', 'admin', 'editor', 'viewer'], required: true },
  joinedAt: { type: Date, default: Date.now },
}, { _id: false });

const WorkspaceSchema = new Schema<IWorkspace>({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  personalOf: { type: Schema.Types.ObjectId, ref: 'User' },
  members: { type: [MemberSchema], default: [] },
  // meetings: the workspace meeting policy (utils/meetingPolicy.ts policyOf fills what is missing).
  // chatWords: the stream chat's blocked words (services/streamChat/blockedWords.ts readChatWords).
  // whiteLabel: white label settings (utils/whiteLabelRules.ts storedWhiteLabel; adv-white-label).
  settings: { requireApproval: { type: Boolean, default: false }, requirePostApproval: { type: Boolean, default: false }, requireTwoStep: { type: Boolean, default: false }, askAfterSocial: { type: Boolean, default: false }, meetings: { type: Schema.Types.Mixed, default: undefined }, chatWords: { type: Schema.Types.Mixed, default: undefined }, whiteLabel: { type: Schema.Types.Mixed, default: undefined } },
}, { timestamps: true });

// One personal workspace per person, even when two first requests race.
WorkspaceSchema.index({ personalOf: 1 }, { unique: true, partialFilterExpression: { personalOf: { $type: 'objectId' } } });
/**
 * The filter for someone's personal workspace. It repeats the index's partial filter: a plain
 * `{ personalOf: id }` cannot use a partial index and scanned every workspace on each request
 * (load test 2026-12-10, docs/LOAD_TEST.md).
 */
export const personalOfFilter = (userId: mongoose.Types.ObjectId): { personalOf: { $eq: mongoose.Types.ObjectId; $type: 'objectId' } } =>
  ({ personalOf: { $eq: userId, $type: 'objectId' } });
WorkspaceSchema.index({ 'members.userId': 1 });

/**
 * An emailed invite. The link carries a random token; only its SHA-256 is
 * stored (utils/oneTimeToken.ts). Valid 7 days, can be withdrawn, used once.
 */
export interface IWorkspaceInvite extends Document {
  workspaceId: mongoose.Types.ObjectId;
  email: string;
  role: WorkspaceRole;
  tokenHash: string;
  invitedBy: mongoose.Types.ObjectId;
  expiresAt: Date;
  revokedAt?: Date | null;
  acceptedAt?: Date | null;
  acceptedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const InviteSchema = new Schema<IWorkspaceInvite>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ['admin', 'editor', 'viewer'], required: true },
  tokenHash: { type: String, required: true, unique: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  acceptedAt: { type: Date, default: null },
  acceptedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

InviteSchema.index({ workspaceId: 1, email: 1 });
// Old invites are kept 30 days past their expiry for the member list's history, then removed.
InviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const Workspace = mongoose.model<IWorkspace>('Workspace', WorkspaceSchema);
export const WorkspaceInvite = mongoose.model<IWorkspaceInvite>('WorkspaceInvite', InviteSchema);
export default Workspace;
