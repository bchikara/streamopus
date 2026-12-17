import mongoose, { Document, Schema } from 'mongoose';

/**
 * A host's guest release (services/guestBooking/releases.ts). Versioned:
 * editing the text appends a version and never changes an earlier one, so
 * every signature points at the exact words signed. Archived forms stay for
 * the signatures that use them.
 */
export interface IReleaseForm extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  versions: Array<{ v: number; text: string; at: Date }>;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ReleaseFormSchema = new Schema<IReleaseForm>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, maxlength: 80 },
    versions: { type: [{ _id: false, v: Number, text: { type: String, maxlength: 6000 }, at: Date }], default: [] },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const ReleaseForm = mongoose.model<IReleaseForm>('ReleaseForm', ReleaseFormSchema);

/** The version guests sign now. */
export const currentVersion = (f: Pick<IReleaseForm, 'versions'>): { v: number; text: string } | null => {
  const last = f.versions[f.versions.length - 1];
  return last ? { v: last.v, text: last.text } : null;
};
