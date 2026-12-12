import { randomBytes } from 'crypto';
import mongoose, { Document, Schema } from 'mongoose';
import type { ProductKind } from '../utils/payments/productRules';

/**
 * Something a creator sells once (services/money/products.ts): a file they
 * uploaded (stored in R2 under money/products/, never public; handed out
 * only as a short-lived signed link) or pay-per-view of one of their own
 * replays or edit exports (read at watch time, so a deleted or trashed
 * source stops playing). `publicId` is the random address of its page
 * (/p/<publicId>). `sessionId` is the show it belongs to, for revenue by show.
 */
export interface IProduct extends Document {
  userId: mongoose.Types.ObjectId;
  publicId: string;
  kind: ProductKind;
  title: string;
  description: string;
  price: number;
  currency: string;
  downloadCap: number;
  file?: { key: string; name: string; ext: string; size: number; contentType: string; label: string } | null;
  source?: { type: 'export' | 'replay'; exportId?: mongoose.Types.ObjectId | null; sessionId?: mongoose.Types.ObjectId | null } | null;
  sessionId?: mongoose.Types.ObjectId | null;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ProductSchema = new Schema<IProduct>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  publicId: { type: String, required: true, unique: true, default: () => randomBytes(9).toString('base64url') },
  kind: { type: String, enum: ['file', 'video'], required: true },
  title: { type: String, required: true, maxlength: 100 },
  description: { type: String, default: '', maxlength: 2000 },
  price: { type: Number, required: true },
  currency: { type: String, required: true },
  downloadCap: { type: Number, required: true },
  file: {
    type: new Schema({
      key: { type: String, required: true }, name: { type: String, default: '' }, ext: { type: String, required: true },
      size: { type: Number, required: true }, contentType: { type: String, required: true }, label: { type: String, default: 'File' },
    }, { _id: false }),
    default: null,
  },
  source: {
    type: new Schema({
      type: { type: String, enum: ['export', 'replay'], required: true },
      exportId: { type: Schema.Types.ObjectId, default: null },
      sessionId: { type: Schema.Types.ObjectId, default: null },
    }, { _id: false }),
    default: null,
  },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', default: null },
  archivedAt: { type: Date, default: null },
}, { timestamps: true });

ProductSchema.index({ userId: 1, archivedAt: 1, createdAt: -1 });

export default mongoose.model<IProduct>('Product', ProductSchema);
