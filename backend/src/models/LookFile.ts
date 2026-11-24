import mongoose, { Document, Schema } from 'mongoose';

/**
 * A colour look (a .cube LUT) a person imported for the editor. The file is read and checked on upload
 * (utils/looks.ts parseCube) and kept here as the cube itself, `size` points a side, each value a 16-bit
 * level (looks.ts lutToLevels): at most 65^3 entries, about 1.6 MB, so it lives with its row and the export
 * reads it without a trip to storage. An edit refers to it as `lut:<_id>`; only its owner can use it.
 */

export interface ILookFile extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  /** The file's TITLE line, when it has one. */
  title: string;
  /** Points per side of the stored cube (a 1D file is stored as a 33-point cube). */
  size: number;
  /** What the file held. */
  kind: '1d' | '3d';
  /** Looks made for log footage (looks.ts looksLogInput): the editor suggests a lower intensity. */
  forLog: boolean;
  /** The uploaded file's size. */
  sizeBytes: number;
  levels: Buffer;
  createdAt: Date;
  updatedAt: Date;
}

const LookFileSchema = new Schema<ILookFile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, maxlength: 120 },
    title: { type: String, default: '', maxlength: 120 },
    size: { type: Number, required: true, min: 2, max: 65 },
    kind: { type: String, enum: ['1d', '3d'], required: true },
    forLog: { type: Boolean, default: false },
    sizeBytes: { type: Number, required: true },
    levels: { type: Buffer, required: true },
  },
  { timestamps: true },
);

LookFileSchema.index({ userId: 1, createdAt: -1 });

export const LookFile = mongoose.model<ILookFile>('LookFile', LookFileSchema);
