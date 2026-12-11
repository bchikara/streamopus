import mongoose, { Schema, Document } from 'mongoose';
import type { BrandKit } from '../utils/brandSchema';
import { WIDGET_STYLES } from '../utils/packArt';

/**
 * A workspace brand kit, shared by any of its setups (utils/brandSchema.ts).
 * Kits without `pack` are the workspace's own: owners and admins change them,
 * everyone else uses them (services/brandKits.ts). A kit made from a show pack
 * is that setup's look and editors may change it.
 */
export interface IBrand extends Document, BrandKit {
  userId: mongoose.Types.ObjectId;
  /** The team workspace it is in; absent: its maker's personal workspace. */
  workspaceId?: mongoose.Types.ObjectId;
  /** The workspace's default kit (one per workspace): new setups, clips, audiograms and webinar pages start from it. */
  isDefault?: boolean;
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
  logoDark: { type: String, default: undefined },
  voice: { type: String, maxlength: 1000, default: undefined },
  fontFiles: { type: [{ _id: false, family: { type: String, maxlength: 40 }, url: { type: String, maxlength: 120 } }], default: undefined },
  isDefault: { type: Boolean, default: false },
}, { timestamps: true });

export default mongoose.model<IBrand>('Brand', BrandSchema);
