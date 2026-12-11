import mongoose, { Document, Schema } from 'mongoose';

/**
 * A kept copy of an edit's document: a named version ("Before clean-up") or
 * an automatic one (taken after a stretch of editing, before a big one-shot
 * change, and before a restore). Restoring one never destroys anything: the
 * current state is kept as an automatic version first. Deleted with its edit,
 * its recording and its account (services/editVersions.ts).
 */

export interface IEditVersion extends Document {
  editId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  /** Given by the person for a named version; for an automatic one, what it was taken before ("Before Followed the speaker"), or empty. */
  name: string;
  auto: boolean;
  doc: unknown;
  docHash: string;
  /** Edited length, seconds. */
  duration: number;
  /** What changed from the version before it (utils/editVersionDiff.ts). */
  summary?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const EditVersionSchema = new Schema<IEditVersion>(
  {
    editId: { type: Schema.Types.ObjectId, ref: 'Edit', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    name: { type: String, default: '', maxlength: 120 },
    auto: { type: Boolean, default: false },
    doc: { type: Schema.Types.Mixed, required: true },
    docHash: { type: String, required: true },
    duration: { type: Number, default: 0 },
    summary: { type: [String], default: undefined },
  },
  { timestamps: true, minimize: false },
);

EditVersionSchema.index({ editId: 1, createdAt: -1 });

export const EditVersion = mongoose.model<IEditVersion>('EditVersion', EditVersionSchema);
