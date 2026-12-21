import mongoose, { Document, Schema } from 'mongoose';

/**
 * A review-link reviewer without an account who asked to hear about replies
 * to their comments (services/review/replyEmail.ts; Frame.io, Vimeo and
 * Riverside ask guests for an email the same way). Opt-in, one address per
 * reviewer per link, nothing else stored. Deleted with the link: the collab
 * tick removes rows whose link was turned off, ran out or is gone; the
 * reviewer can stop it from the page or the one-click unsubscribe.
 */

export interface IReviewerEmail extends Document {
  shareId: mongoose.Types.ObjectId;
  /** utils/reviewToken.ts reviewerIdOf: the reviewer's browser key hashed for this link. */
  reviewerId: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
}

const ReviewerEmailSchema = new Schema<IReviewerEmail>({
  shareId: { type: Schema.Types.ObjectId, ref: 'ShareLink', required: true },
  reviewerId: { type: String, required: true, maxlength: 64 },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
}, { timestamps: true });

ReviewerEmailSchema.index({ shareId: 1, reviewerId: 1 }, { unique: true });

export const ReviewerEmail = mongoose.model<IReviewerEmail>('ReviewerEmail', ReviewerEmailSchema);
