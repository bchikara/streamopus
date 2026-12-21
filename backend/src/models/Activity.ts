import mongoose, { Document, Schema } from 'mongoose';
import { ACTIVITY_ACTIONS, ACTIVITY_TTL_SECONDS, ACTIVITY_VIA, type ActivityAction, type ActivityVia } from '../utils/activityRules';

/**
 * One line of a workspace's activity log (services/activity.ts writes them):
 * who did what to which thing, and when. A run of saves by one person folds
 * into one line (`count`, `lastAt`). Lines go by themselves a year after
 * their last change (TTL on `lastAt`; docs/legal/DATA_RETENTION.md).
 */

export const ACTIVITY_TARGET_KINDS = ['show', 'take', 'edit', 'export', 'review_link', 'comment', 'member', 'workspace', 'setup', 'session', 'api_key', 'webhook', 'pack', 'account', 'sso', 'domain', 'audit', 'connection', 'billing', 'brand_kit', 'export_job', 'publishing', 'template', 'agent_run', 'post', 'meeting'] as const;
export type ActivityTargetKind = (typeof ACTIVITY_TARGET_KINDS)[number];

export interface IActivity extends Document {
  workspaceId: mongoose.Types.ObjectId;
  /** The show it happened in, when there is one (the Library's per-show History reads by it). */
  projectId?: mongoose.Types.ObjectId;
  /** Null for someone without an account (a reviewer on a review link) or an account deleted since. */
  actorId?: mongoose.Types.ObjectId | null;
  /** Kept for people without an account, and for deleted accounts ("Deleted account"). */
  actorName?: string;
  action: ActivityAction;
  target: { kind: ActivityTargetKind; id: string; name: string };
  /** A few plain words more (a new role, a new name, a decision's note), never personal data beyond a name. */
  detail?: string;
  count: number;
  at: Date;
  lastAt: Date;
  /**
   * Where the request came from (audit log, adv-audit-logs): the country the
   * edge reports and a device label ("Chrome on macOS"). Never an address.
   * Filled by services/activity.ts from middleware/requestOrigin.ts.
   */
  from?: { country?: string | null; device?: string };
  /** How the actor acted (utils/activityRules.ts ACTIVITY_VIA); absent on lines from before it = a person. */
  via?: ActivityVia;
  /** The Ask Cue run that made it, when `via` is agent (services/agent/runs.ts). */
  agentRunId?: string;
}

const ActivitySchema = new Schema<IActivity>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project' },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  actorName: { type: String, maxlength: 80 },
  action: { type: String, enum: ACTIVITY_ACTIONS, required: true, immutable: true },
  target: {
    kind: { type: String, enum: ACTIVITY_TARGET_KINDS, required: true },
    id: { type: String, required: true, maxlength: 64 },
    name: { type: String, default: '', maxlength: 200 },
  },
  detail: { type: String, maxlength: 200 },
  count: { type: Number, default: 1 },
  // Append-only (adv-audit-logs): who, what, when and from where never change once written.
  // Only a fold (DEBOUNCED saves) moves `lastAt`/`count`, and account deletion anonymises the actor.
  at: { type: Date, default: Date.now, immutable: true },
  from: { type: new Schema({ country: { type: String, maxlength: 2, default: null }, device: { type: String, maxlength: 80 } }, { _id: false }), default: undefined, immutable: true },
  lastAt: { type: Date, default: Date.now },
  via: { type: String, enum: ACTIVITY_VIA, immutable: true },
  agentRunId: { type: String, maxlength: 24, immutable: true },
}, { versionKey: false });

ActivitySchema.index({ workspaceId: 1, _id: -1 });
ActivitySchema.index({ workspaceId: 1, at: -1 });
ActivitySchema.index({ projectId: 1, _id: -1 });
ActivitySchema.index({ workspaceId: 1, actorId: 1, action: 1, 'target.id': 1, lastAt: -1 });
ActivitySchema.index({ actorId: 1 });
ActivitySchema.index({ agentRunId: 1 }, { partialFilterExpression: { agentRunId: { $exists: true } } });
ActivitySchema.index({ lastAt: 1 }, { expireAfterSeconds: ACTIVITY_TTL_SECONDS });

export const Activity = mongoose.model<IActivity>('Activity', ActivitySchema);
