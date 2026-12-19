import mongoose, { Schema } from 'mongoose';

/**
 * Who has a review page open (tracker collab-coediting, phase 2): one row
 * per visitor and link, refreshed by the page's heartbeat
 * (`POST /api/review/:token/here`, services/review/reviewPresence.ts) and
 * gone a minute after the last one (TTL). The editor's presence list shows
 * them next to the people editing. `key` is the account id, or the
 * reviewer's hashed browser key; `name` what they signed comments with.
 */

export interface IReviewPresence {
  shareId: mongoose.Types.ObjectId;
  key: string;
  name: string;
  signedIn: boolean;
  /** The edits the link shows (an export's edit, or every edit of a shared take). */
  editIds: mongoose.Types.ObjectId[];
  /** Anonymous viewers only: HMAC of the link and the visitor's network (/24, /64; never the address); goes with the row (TTL). */
  ipHash?: string;
  /** Heartbeats seen; 2 or more is an established viewer, never pushed out for another network's newcomer (services/review/reviewAdmission.ts). */
  beats?: number;
  seenAt: Date;
}

const ReviewPresenceSchema = new Schema<IReviewPresence>({
  shareId: { type: Schema.Types.ObjectId, required: true },
  key: { type: String, required: true },
  name: { type: String, default: '' },
  signedIn: { type: Boolean, default: false },
  editIds: { type: [Schema.Types.ObjectId], default: [] },
  ipHash: { type: String },
  beats: { type: Number },
  seenAt: { type: Date, default: Date.now },
});

ReviewPresenceSchema.index({ shareId: 1, key: 1 }, { unique: true });
ReviewPresenceSchema.index({ editIds: 1, seenAt: -1 });
ReviewPresenceSchema.index({ shareId: 1, signedIn: 1, seenAt: 1 });
ReviewPresenceSchema.index({ shareId: 1, ipHash: 1 });
ReviewPresenceSchema.index({ seenAt: 1 }, { expireAfterSeconds: 60 });

export const ReviewPresence = mongoose.model<IReviewPresence>('ReviewPresence', ReviewPresenceSchema);
