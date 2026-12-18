import mongoose, { Document, Schema } from 'mongoose';

/**
 * A workspace's own address for its public pages (adv-cdn-custom), e.g.
 * live.acme.com. Proved by a TXT record (`_cue-verification.<host>`, the same
 * record shape as single sign-on's domains) and pointed at Cue by a CNAME to
 * CUSTOM_DOMAIN_TARGET. Only a verified row is ever served or used in a link
 * (services/customDomains/resolve.ts); deleting the row stops it at once.
 */
export interface ICustomDomain extends Document {
  workspaceId: mongoose.Types.ObjectId;
  host: string;
  /** The random value the TXT record must carry. */
  token: string;
  verifiedAt?: Date | null;
  checkedAt?: Date | null;
  /** What the last check found, for the settings row: txt and cname each true or false. */
  lastCheck?: { txt: boolean; cname: boolean } | null;
  /** Periodic re-checks in a row that did not prove it (utils/domainRecheckRules.ts); reset by a proof. */
  failedChecks?: number;
  /** When the current run of misses started (unverified only after MIN_FAILING_MS). */
  firstFailedAt?: Date | null;
  /** The last periodic re-check attempt, whatever its outcome (orders the re-check queue). */
  lastAttemptAt?: Date | null;
  /** The last time the re-check proved it (or the start of a legacy row's window); 7 days without one unverifies. */
  lastProvedAt?: Date | null;
  addedBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const CustomDomainSchema = new Schema<ICustomDomain>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  host: { type: String, required: true, lowercase: true, trim: true, maxlength: 253 },
  token: { type: String, required: true },
  verifiedAt: { type: Date, default: null },
  checkedAt: { type: Date, default: null },
  lastCheck: { type: { txt: Boolean, cname: Boolean }, default: null, _id: false },
  failedChecks: { type: Number, default: 0 },
  firstFailedAt: { type: Date, default: null },
  lastAttemptAt: { type: Date, default: null },
  lastProvedAt: { type: Date, default: null },
  addedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

// A hostname is verified for one workspace only; pending claims by several are fine until one proves it.
CustomDomainSchema.index({ host: 1 }, { unique: true, partialFilterExpression: { verifiedAt: { $type: 'date' } } });
CustomDomainSchema.index({ workspaceId: 1, host: 1 }, { unique: true });

export const CustomDomain = mongoose.model<ICustomDomain>('CustomDomain', CustomDomainSchema);
export default CustomDomain;
