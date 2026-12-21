import mongoose, { Document, Schema } from 'mongoose';

/**
 * An address that pressed "Didn't ask for this? Stop these emails" in a
 * review reply confirmation (services/review/replyEmailGuard.ts). Only a
 * hash of the normalised address is kept; no confirmation email is sent to
 * it again and it can never be confirmed for reply emails.
 */
export interface IReviewEmailSuppression extends Document {
  toHash: string;
  createdAt: Date;
  updatedAt: Date;
}

const ReviewEmailSuppressionSchema = new Schema<IReviewEmailSuppression>({
  toHash: { type: String, required: true, maxlength: 64 },
}, { timestamps: true });

ReviewEmailSuppressionSchema.index({ toHash: 1 }, { unique: true });

export const ReviewEmailSuppression = mongoose.model<IReviewEmailSuppression>('ReviewEmailSuppression', ReviewEmailSuppressionSchema);
