import mongoose, { Document, Schema } from 'mongoose';
import { hashPassword, verifyPassword } from '../services/passwordHash';
import type { LinkedIdentity } from '../utils/identityRules';
import type { BillingState } from '../utils/billing/billingRules';
import type { PlanId } from '../config/plans';

export interface IUser extends Document {
  name: string;
  email: string;
  password?: string;
  picture?: string;
  bio?: string;
  /** How the account was made ('guest' marks name-only identities). Ways in are `identities` plus the password. */
  provider: 'local' | 'google' | 'github' | 'guest';
  /** Before 2026-11-27 the single linked identity; folded into `identities` lazily (utils/identityRules identitiesOf). */
  providerId?: string;
  /** Google/GitHub identities that may sign in to this account (docs/AUTH_FLOWS.md). */
  identities?: LinkedIdentity[];
  emailVerified: boolean;
  /** Billing plan (config/plans.ts); set by billing, free until then. */
  plan?: 'free' | 'creator' | 'pro' | 'business';
  /** Stripe subscription state (utils/billing/billingRules.ts); the effective plan is worked out from it in services/usage.ts planFor. */
  billing?: BillingState;
  /** The workspace the app shows (services/workspaceAccess.ts); unset or left: the personal one. */
  currentWorkspaceId?: mongoose.Types.ObjectId;
  /** Raised to sign the account out everywhere (services/tokenVersion). */
  tokenVersion?: number;
  /** Suspended by Cue staff (services/trust/suspension.ts): no sign-in, public pages, feeds, API keys, posts or streams. */
  suspension?: { at?: Date | null; reason?: string; by?: mongoose.Types.ObjectId | null };
  /** A plan given by staff without a payment (services/admin/plan.ts); the effective plan is the higher of this and billing's. */
  comp?: { plan?: PlanId; until?: Date | null; by?: mongoose.Types.ObjectId; note?: string; at?: Date } | null;
  emailVerificationToken?: string;
  emailVerificationExpires?: Date;
  /** The same-site page to open after the verification link (utils/returnPath). */
  emailVerificationRedirect?: string;
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  /** Email change waiting for the new address to confirm (only the link's SHA-256 is kept). */
  pendingEmail?: string;
  emailChangeToken?: string;
  emailChangeExpires?: Date;
  /** Which notification kinds also arrive by email (models/Notification.ts); in-app always shows them. */
  notificationPrefs?: { email: string[]; emailOff?: string[]; lifecycleOff?: string[]; batch?: string };
  /** Last day Cue saw the account signed in (services/lifecycle/activity.ts, at most twice a day); win-back email reads it. */
  lastActiveAt?: Date;
  /** End of the 14-day trial (utils/billing/entitlement.ts). Set at sign-up; older accounts get it on their first sign-in after the release (services/lifecycle/activity.ts). */
  trialEndsAt?: Date;
  /** Meeting memory turned off (services/meetingMemory.ts): no new meetings are remembered. Unset = on. */
  meetingMemoryOff?: boolean;
  useCase?: string;
  teamSize?: string;
  /** First-run questions (services/onboarding). `startedAt` is set only on accounts made since onboarding existed, so older accounts are never asked. */
  onboarding?: {
    startedAt?: Date;
    making?: 'podcast' | 'video' | 'live' | 'webinar' | 'meetings';
    company?: 'solo' | 'guests';
    answeredAt?: Date;
    skippedAt?: Date;
    checklistDismissedAt?: Date;
  };
  /** When the account first reached each milestone, kept for a later product-analytics integration. Written once (services/onboarding/activation). */
  activation?: { firstTakeAt?: Date; firstGuestJoinedAt?: Date; firstExportAt?: Date; firstLiveAt?: Date };
  /** Settings > Privacy & data "Share product usage" turned off: no product-analytics event is sent for this account (services/analytics). */
  analyticsOptOut?: boolean;
  // Social media links
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
  /** The host's own terms for guests, linked under the recording consent line (https only). */
  recordingTermsUrl?: string | null;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'Please provide your name'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Please provide your email'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email'],
    },
    password: {
      type: String,
      minlength: [8, 'Password must be at least 8 characters'],
      select: false, // Don't return password by default
    },
    picture: {
      type: String,
      default: null,
    },
    bio: {
      type: String,
      maxlength: [500, 'Bio cannot exceed 500 characters'],
      default: null,
    },
    provider: {
      type: String,
      enum: ['local', 'google', 'github', 'guest'],
      default: 'local',
    },
    providerId: {
      type: String,
      default: null,
    },
    identities: {
      type: [{
        _id: false,
        provider: { type: String, enum: ['google', 'github'], required: true },
        providerId: { type: String, required: true },
        email: { type: String, lowercase: true, trim: true },
        linkedAt: { type: Date, default: Date.now },
      }],
      default: undefined,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    plan: {
      type: String,
      enum: ['free', 'creator', 'pro', 'business'],
      default: 'free',
    },
    billing: {
      customerId: String,
      subscriptionId: String,
      itemId: String,
      plan: { type: String, enum: ['creator', 'pro', 'business'] },
      interval: { type: String, enum: ['month', 'year'] },
      status: { type: String, enum: ['active', 'trialing', 'past_due', 'canceled', 'incomplete', 'unpaid', 'paused'] },
      currentPeriodEnd: Date,
      cancelAtPeriodEnd: Boolean,
      trialEnd: Date,
      trialUsed: Boolean,
      pastDueSince: Date,
      failureNotifiedAt: Date,
      graceEndedAt: Date,
      eventAt: Date,
      amount: Number,
      currency: String,
    },
    currentWorkspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    suspension: {
      at: { type: Date, default: undefined },
      reason: { type: String, maxlength: 40 },
      by: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    comp: {
      plan: { type: String, enum: ['creator', 'pro', 'business'] },
      until: { type: Date },
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      note: { type: String, maxlength: 1000 },
      at: { type: Date },
    },
    emailVerificationToken: {
      type: String,
      select: false,
    },
    emailVerificationExpires: {
      type: Date,
      select: false,
    },
    emailVerificationRedirect: { type: String, select: false, maxlength: 2048 },
    passwordResetToken: {
      type: String,
      select: false,
    },
    passwordResetExpires: {
      type: Date,
      select: false,
    },
    pendingEmail: { type: String, select: false, lowercase: true, trim: true },
    emailChangeToken: { type: String, select: false },
    emailChangeExpires: { type: Date, select: false },
    notificationPrefs: {
      email: { type: [String], default: [] },
      emailOff: { type: [String], default: undefined },
      /** Lifecycle email topics turned off (services/lifecycle/topics.ts: tips, digest, usage); on until turned off. */
      lifecycleOff: { type: [String], default: undefined },
      /** How comment and approval emails are batched (utils/notifyBatch.ts): immediate, 15m (unset), hourly, daily, off. */
      batch: { type: String, enum: ['immediate', '15m', 'hourly', 'daily', 'off'] },
    },
    meetingMemoryOff: { type: Boolean },
    useCase: {
      type: String,
      enum: ['podcasting', 'gaming', 'education', 'business', 'content', 'other'],
    },
    teamSize: {
      type: String,
      enum: ['solo', '2-5', '6-10', '11-50', '50+'],
    },
    onboarding: {
      startedAt: Date,
      making: { type: String, enum: ['podcast', 'video', 'live', 'webinar', 'meetings'] },
      company: { type: String, enum: ['solo', 'guests'] },
      answeredAt: Date,
      skippedAt: Date,
      checklistDismissedAt: Date,
    },
    activation: {
      firstTakeAt: Date,
      firstGuestJoinedAt: Date,
      firstExportAt: Date,
      firstLiveAt: Date,
    },
    analyticsOptOut: { type: Boolean, default: undefined },
    lastActiveAt: { type: Date },
    trialEndsAt: { type: Date },
    // Social Media Links
    website: {
      type: String,
      trim: true,
      default: null,
    },
    twitter: {
      type: String,
      trim: true,
      default: null,
    },
    instagram: {
      type: String,
      trim: true,
      default: null,
    },
    linkedin: {
      type: String,
      trim: true,
      default: null,
    },
    youtube: {
      type: String,
      trim: true,
      default: null,
    },
    tiktok: {
      type: String,
      trim: true,
      default: null,
    },
    facebook: {
      type: String,
      trim: true,
      default: null,
    },
    recordingTermsUrl: { type: String, trim: true, default: null, maxlength: 300 },
  },
  {
    timestamps: true,
  }
);

// Hash password before saving
userSchema.pre('save', async function (next) {
  // Only hash if password is modified
  if (!this.isModified('password')) return next();

  // Don't hash if no password (OAuth users)
  if (!this.password) return next();

  try {
    this.password = await hashPassword(this.password);
    next();
  } catch (error: unknown) {
    next(error instanceof Error ? error : new Error(String(error)));
  }
});

// Compare password method
userSchema.methods.comparePassword = async function (
  candidatePassword: string
): Promise<boolean> {
  if (!this.password) return false;
  return verifyPassword(candidatePassword, this.password);
};

// Index for better query performance
userSchema.index({ email: 1 });
userSchema.index({ emailVerificationToken: 1 });
userSchema.index({ 'identities.provider': 1, 'identities.providerId': 1 }, { sparse: true });
userSchema.index({ provider: 1, providerId: 1 }, { sparse: true });
userSchema.index({ passwordResetToken: 1 });
userSchema.index({ emailChangeToken: 1 }, { sparse: true });
// Stripe webhooks find the account by customer or subscription; the grace sweep by status.
userSchema.index({ 'billing.customerId': 1 }, { sparse: true });
userSchema.index({ 'billing.subscriptionId': 1 }, { sparse: true });
userSchema.index({ 'billing.status': 1, 'billing.pastDueSince': 1 }, { sparse: true });
userSchema.index({ 'suspension.at': 1 }, { partialFilterExpression: { 'suspension.at': { $type: 'date' } } });
userSchema.index({ 'billing.status': 1, 'billing.currentPeriodEnd': 1 }, { sparse: true });
userSchema.index({ lastActiveAt: 1 }, { sparse: true });
// The trial emails and the read-only cleanup read accounts by trial end (services/billing/trialPass.ts).
userSchema.index({ trialEndsAt: 1 }, { sparse: true });

const User = mongoose.model<IUser>('User', userSchema);

export default User;
