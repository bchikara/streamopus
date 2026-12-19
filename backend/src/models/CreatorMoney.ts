import mongoose, { Document, Schema } from 'mongoose';
import { randomBytes } from 'crypto';
import { TIP_DEFAULTS, type TipSettings } from '../utils/payments/tipRules';

/**
 * A creator's tips and memberships settings, one per Cue account
 * (services/money/). `publicId` is the random address of their public page
 * (/tip/<publicId>), so a name can never be squatted or guessed. The money
 * itself goes to their Stripe account (models/PayoutAccount.ts).
 */
export interface ICreatorMoney extends Document {
  userId: mongoose.Types.ObjectId;
  publicId: string;
  tips: TipSettings;
  members: { enabled: boolean };
  /** The customer portal configuration made on the creator's account (cancel at period end, card, receipts). */
  portalConfigId?: string;
  portalConfigAccount?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CreatorMoneySchema = new Schema<ICreatorMoney>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  publicId: { type: String, required: true, unique: true, default: () => randomBytes(9).toString('base64url') },
  tips: {
    enabled: { type: Boolean, default: TIP_DEFAULTS.enabled },
    currency: { type: String, default: TIP_DEFAULTS.currency },
    presets: { type: [Number], default: () => [...TIP_DEFAULTS.presets] },
    alerts: { type: Boolean, default: TIP_DEFAULTS.alerts },
  },
  members: { enabled: { type: Boolean, default: false } },
  portalConfigId: { type: String },
  portalConfigAccount: { type: String },
}, { timestamps: true });

export default mongoose.model<ICreatorMoney>('CreatorMoney', CreatorMoneySchema);
