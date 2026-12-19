import mongoose, { Document, Schema } from 'mongoose';
import type { ClipExtras } from '../utils/clipExtras';

/**
 * A clip preset a person saved ("Save as preset" in the clip review): which
 * extras a clip gets (hook length, end card, auto-zoom, music bed), applied to
 * another clip in one press. The hook's words belong to each clip, so a
 * preset keeps the hook's length, never its text (utils/clipExtras presetExtras).
 */
export interface IClipPreset extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  extras: ClipExtras;
  createdAt: Date;
  updatedAt: Date;
}

const ClipPresetSchema = new Schema<IClipPreset>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  extras: { type: Schema.Types.Mixed, required: true },
}, { timestamps: true });

export const ClipPreset = mongoose.model<IClipPreset>('ClipPreset', ClipPresetSchema);
