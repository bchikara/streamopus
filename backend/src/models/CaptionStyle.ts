import mongoose, { Schema, Document } from 'mongoose';
import type { CaptionLook } from '../utils/captionSchema';

/** A caption look a person saved ("Save as my style" in the editor's Captions panel); utils/captionSchema.ts. */
export interface ICaptionStyle extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  look: CaptionLook;
  createdAt: Date;
  updatedAt: Date;
}

const CaptionStyleSchema = new Schema<ICaptionStyle>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  look: { type: Schema.Types.Mixed, required: true },
}, { timestamps: true });

export default mongoose.model<ICaptionStyle>('CaptionStyle', CaptionStyleSchema);
