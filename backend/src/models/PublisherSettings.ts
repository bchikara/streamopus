import mongoose, { Document, Schema } from 'mongoose';

/**
 * How the Publisher worker behaves in one workspace (services/publisher/).
 * On by default in drafts-for-approval mode (ux-ai-trust: approve first):
 * every connected account gets drafts a person approves; nothing posts by
 * itself. Autopilot (posting approved-by-rule drafts without a person)
 * is opted into per account by someone who may publish with it (`setBy`),
 * and is re-checked against that person's rights when each post goes out.
 * Holds no post content. Deleted with the workspace; `userId` (who last
 * changed it) and `setBy` are cleared when that account is deleted.
 */

export type PublisherMode = 'off' | 'drafts' | 'auto';

export interface IPublisherAccount {
  accountId: mongoose.Types.ObjectId;
  mode: PublisherMode;
  /** Auto-approve only clips scoring at least this (0-100). */
  autoThreshold: number;
  dailyCap: number;
  weeklyCap: number;
  /** The YouTube "made for kids" answer the person gave for this channel (COPPA). */
  madeForKids: boolean;
  /** Who turned autopilot on: posts go out in their name and with their rights. */
  setBy?: mongoose.Types.ObjectId;
  /**
   * When that person accepted the autopilot warning ("posts go out without
   * asking you"). Autopilot without it counts as drafts (settings.ts
   * accountSettings), so a mode stored before the warning existed asks first.
   */
  autoAckAt?: Date;
}

export interface IPublisherSettings extends Document {
  workspaceId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  enabled: boolean;
  /** Pause all: nothing is drafted and no Publisher post goes out until resumed. */
  paused: boolean;
  pausedAt?: Date;
  /** Draft only clips scoring at least this (0-100). */
  draftThreshold: number;
  /** No Publisher post lands between these minutes of the day (workspace posting time zone). */
  quietHours: { on: boolean; startMinute: number; endMinute: number };
  accounts: IPublisherAccount[];
  lastRun?: { at: Date; drafted: number; autoApproved: number; skipped: number; note: string };
  createdAt: Date;
  updatedAt: Date;
}

const AccountSchema = new Schema<IPublisherAccount>({
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true },
  mode: { type: String, enum: ['off', 'drafts', 'auto'], default: 'drafts' },
  autoThreshold: { type: Number, min: 0, max: 100, default: 80 },
  dailyCap: { type: Number, min: 0, max: 20, default: 1 },
  weeklyCap: { type: Number, min: 0, max: 100, default: 5 },
  madeForKids: { type: Boolean, default: false },
  setBy: { type: Schema.Types.ObjectId, ref: 'User' },
  autoAckAt: { type: Date },
}, { _id: false });

const PublisherSettingsSchema = new Schema<IPublisherSettings>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    // Approve first by default (ux-ai-trust): a workspace drafts for approval until someone turns it off.
    enabled: { type: Boolean, default: true },
    paused: { type: Boolean, default: false },
    pausedAt: { type: Date },
    draftThreshold: { type: Number, min: 0, max: 100, default: 60 },
    quietHours: {
      type: new Schema({ on: { type: Boolean, default: true }, startMinute: { type: Number, min: 0, max: 1439, default: 22 * 60 }, endMinute: { type: Number, min: 0, max: 1439, default: 8 * 60 } }, { _id: false }),
      default: () => ({ on: true, startMinute: 22 * 60, endMinute: 8 * 60 }),
    },
    accounts: { type: [AccountSchema], default: [] },
    lastRun: { type: new Schema({ at: Date, drafted: Number, autoApproved: Number, skipped: Number, note: String }, { _id: false }) },
  },
  { timestamps: true },
);

PublisherSettingsSchema.index({ 'accounts.setBy': 1 });

export const PublisherSettings = mongoose.model<IPublisherSettings>('PublisherSettings', PublisherSettingsSchema);
