import mongoose, { Document, Schema } from 'mongoose';

/**
 * A review-link reviewer without an account who asked to hear about replies
 * to their comments (services/review/replyEmail.ts; Frame.io, Vimeo and
 * Riverside ask guests for an email the same way). Opt-in and confirmed by
 * the address itself (double opt-in), one address per reviewer per link,
 * nothing else stored; an address left unconfirmed for a day is deleted. Deleted with the link: the collab
 * tick removes rows whose link was turned off, ran out or is gone; the
 * reviewer can stop it from the page or the one-click unsubscribe.
 */

export interface IReviewerEmail extends Document {
  shareId: mongoose.Types.ObjectId;
  /** utils/reviewToken.ts reviewerIdOf: the reviewer's browser key hashed for this link. */
  reviewerId: string;
  email: string;
  /** replyEmailGuard.ts toHashOf: the normalised mailbox hashed, for the per-address limits and suppressions. */
  toHash?: string;
  /** Double opt-in (security review 2026-12-21): replies are emailed only once the address confirmed it. */
  confirmedAt?: Date;
  /** SHA-256 of the single-use confirmation token, and when it ends. */
  confirmHash?: string;
  confirmExpiresAt?: Date;
  /** The last confirmation email, so one browser cannot use the form to mail an address over and over. */
  confirmSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ReviewerEmailSchema = new Schema<IReviewerEmail>({
  shareId: { type: Schema.Types.ObjectId, ref: 'ShareLink', required: true },
  reviewerId: { type: String, required: true, maxlength: 64 },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  toHash: { type: String, maxlength: 64 },
  confirmedAt: { type: Date },
  confirmHash: { type: String, maxlength: 64 },
  confirmExpiresAt: { type: Date },
  confirmSentAt: { type: Date },
}, { timestamps: true });

ReviewerEmailSchema.index({ shareId: 1, reviewerId: 1 }, { unique: true });
ReviewerEmailSchema.index({ confirmHash: 1 }, { sparse: true });
ReviewerEmailSchema.index({ toHash: 1 }, { sparse: true });

export const ReviewerEmail = mongoose.model<IReviewerEmail>('ReviewerEmail', ReviewerEmailSchema);
