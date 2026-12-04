import mongoose, { Schema, Document } from 'mongoose';
import type { BrandKit } from '../utils/brandSchema';
import { WIDGET_STYLES } from '../utils/packArt';

/** A user's brand kit, shared by any of their setups (utils/brandSchema.ts). */
export interface IBrand extends Document, BrandKit {
  userId: mongoose.Types.ObjectId;
  /** The team workspace it is in; absent: its maker's personal workspace. */
  workspaceId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const BrandSchema = new Schema<IBrand>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  colors: { type: Schema.Types.Mixed, required: true },
  fonts: { type: Schema.Types.Mixed, required: true },
  nameTag: { type: String, required: true },
  frame: { type: Schema.Types.Mixed, required: true },
  logo: { type: String, default: '' },
  handles: { type: Schema.Types.Mixed, default: {} },
  graphics: { type: String, enum: [...WIDGET_STYLES] },
  pack: { type: String, maxlength: 40 },
}, { timestamps: true });

export default mongoose.model<IBrand>('Brand', BrandSchema);
