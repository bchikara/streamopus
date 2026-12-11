import mongoose, { Document, Schema } from 'mongoose';
import { BOOKEND_KINDS, type BookendFile } from '../utils/bookendRules';

/**
 * A show's saved intro and outro (utils/bookendRules.ts): one row per show (Project), set by anyone
 * who may edit the show, from files in their asset library. Each file is copied in as it was when
 * chosen (address, name, kind, length), so exports and episodes read it without another lookup.
 * Deleted with the show and with the account that owns it.
 */
export interface IShowBookends extends Document {
  projectId: mongoose.Types.ObjectId;
  /** Who last changed it (the asset owner of the files). */
  userId: mongoose.Types.ObjectId;
  intro?: BookendFile;
  outro?: BookendFile;
  crossfadeSec: number;
  duckDb: number;
  createdAt: Date;
  updatedAt: Date;
}

const FileSchema = new Schema<BookendFile>({
  assetId: { type: String, required: true, maxlength: 24 },
  src: { type: String, required: true, maxlength: 300 },
  name: { type: String, required: true, maxlength: 120 },
  kind: { type: String, enum: BOOKEND_KINDS, required: true },
  durationSec: { type: Number, required: true },
}, { _id: false });

const ShowBookendsSchema = new Schema<IShowBookends>({
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  intro: { type: FileSchema, default: undefined },
  outro: { type: FileSchema, default: undefined },
  crossfadeSec: { type: Number, default: 2, min: 0, max: 5 },
  duckDb: { type: Number, default: 12, min: 3, max: 24 },
}, { timestamps: true });

export const ShowBookends = mongoose.model<IShowBookends>('ShowBookends', ShowBookendsSchema);
