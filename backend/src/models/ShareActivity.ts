import mongoose, { Document, Schema } from 'mongoose';

/**
 * What happened on one review link (tracker collab-share-activity; Frame.io's
 * share activity): opened, played, commented, downloaded, approved or asked
 * for changes, by whom and when. Shown to the link's owner in the share
 * dialog (services/review/shareActivity.ts).
 *
 * Privacy-light (docs/legal/DATA_RETENTION.md): the name the visitor typed
 * or their account name, whether they were signed in, and `who`, a hash
 * that only groups one visitor's repeats (a reviewer's key hash, or an
 * HMAC of the account id); never an address, device or location. One row
 * per visitor, kind and 30 minutes (`slot`). Kept ACTIVITY_DAYS, at most
 * MAX_ROWS per link; gone with the link, its take/edit/export or the owner.
 */

export const SHARE_ACTIVITY_KINDS = ['opened', 'viewed', 'commented', 'downloaded', 'approved', 'changes_requested'] as const;
export type ShareActivityKind = (typeof SHARE_ACTIVITY_KINDS)[number];
export const ACTIVITY_DAYS = 180;
export const MAX_ROWS = 500;

export interface IShareActivity extends Document {
  shareId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  kind: ShareActivityKind;
  name: string;
  signedIn: boolean;
  who: string;
  slot: number;
  at: Date;
  purgeAt: Date;
}

const ShareActivitySchema = new Schema<IShareActivity>({
  shareId: { type: Schema.Types.ObjectId, ref: 'ShareLink', required: true },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: SHARE_ACTIVITY_KINDS, required: true },
  name: { type: String, maxlength: 80, default: '' },
  signedIn: { type: Boolean, default: false },
  who: { type: String, required: true, maxlength: 64 },
  slot: { type: Number, required: true },
  at: { type: Date, required: true },
  purgeAt: { type: Date, required: true },
});

ShareActivitySchema.index({ shareId: 1, who: 1, kind: 1, slot: 1 }, { unique: true });
ShareActivitySchema.index({ shareId: 1, at: -1 });
ShareActivitySchema.index({ ownerId: 1 });
ShareActivitySchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const ShareActivity = mongoose.model<IShareActivity>('ShareActivity', ShareActivitySchema);
