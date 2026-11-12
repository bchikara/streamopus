import mongoose, { Schema, Document } from 'mongoose';
import type { Scene } from '../utils/sceneSchema';

/**
 * A user's own template (S1b): one scene saved as a preset, or a whole setup
 * (its scenes and the brand it used) saved to start new setups from.
 */
export interface ITemplate extends Document {
  userId: mongoose.Types.ObjectId;
  kind: 'scene' | 'setup';
  name: string;
  scenes: Scene[];
  brandId?: mongoose.Types.ObjectId;
  createdAt: Date;
}

const TemplateSchema = new Schema<ITemplate>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['scene', 'setup'], required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  scenes: { type: Schema.Types.Mixed, required: true },
  brandId: { type: Schema.Types.ObjectId, ref: 'Brand' },
}, { timestamps: true });

export default mongoose.model<ITemplate>('Template', TemplateSchema);
