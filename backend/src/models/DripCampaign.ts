import mongoose, { Document, Schema } from 'mongoose';

/**
 * A drip (tracker social-crosspost-drip): a set of clips spread over days or
 * weeks into the workspace's posting times, each clip posted to the chosen
 * accounts. The posts are ordinary scheduled SocialPosts (`dripId`); this
 * row groups them so the whole drip can be moved, re-worded or cancelled.
 */

export interface IDripItem { clipId: mongoose.Types.ObjectId; name: string; at: Date; postIds: mongoose.Types.ObjectId[] }

export interface IDripCampaign extends Document {
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  name: string;
  status: 'active' | 'cancelled' | 'done';
  accountIds: mongoose.Types.ObjectId[];
  days: number;
  perDay: number;
  items: IDripItem[];
  requestKey?: string;
  cancelledAt?: Date;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ItemSchema = new Schema<IDripItem>({
  clipId: { type: Schema.Types.ObjectId, ref: 'Clip', required: true },
  name: { type: String, default: '', maxlength: 200 },
  at: { type: Date, required: true },
  postIds: { type: [Schema.Types.ObjectId], default: [] },
}, { _id: false });

const DripCampaignSchema = new Schema<IDripCampaign>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, default: '', maxlength: 80 },
  status: { type: String, enum: ['active', 'cancelled', 'done'], default: 'active' },
  accountIds: { type: [Schema.Types.ObjectId], default: [] },
  days: { type: Number, default: 7 },
  perDay: { type: Number, default: 1 },
  items: { type: [ItemSchema], default: [] },
  requestKey: { type: String },
  cancelledAt: { type: Date },
  purgeAt: { type: Date },
}, { timestamps: true });

DripCampaignSchema.index({ userId: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string' } } });
DripCampaignSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const DripCampaign = mongoose.model<IDripCampaign>('DripCampaign', DripCampaignSchema);
