import mongoose, { Document, Schema } from 'mongoose';
import { FONTS } from '../utils/brandSchema';
import { QUOTE_LAYOUTS, QUOTE_PICTURES, QUOTE_SIZE_IDS, type QuoteStyle } from '../utils/quoteCard';

/**
 * A shareable quote card made from one line of a take (utils/quoteScore
 * picks the lines, utils/quoteCard and quoteGraph draw it). The PNG is made
 * when the card is saved; the short video of the line is made on request by
 * queues/quoteVideoQueue. Listed in the Library's Moments tab next to clips
 * and audiograms. Owner only.
 */

export interface IQuoteFile { s3Key: string; size: number; width: number; height: number; look: string }
export type QuoteVideoStatus = 'none' | 'rendering' | 'ready' | 'error';

export interface IQuoteCard extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  /** The line's place in the take, seconds. */
  startSec: number;
  endSec: number;
  /** What was said, and the card's (possibly edited) text. */
  spoken: string;
  text: string;
  speaker: string;
  show: string;
  style: QuoteStyle;
  png?: IQuoteFile;
  video: { status: QuoteVideoStatus; file?: IQuoteFile; progress?: number; error?: string };
  createdAt: Date;
  updatedAt: Date;
}

const FileSchema = new Schema<IQuoteFile>({
  s3Key: { type: String, required: true },
  size: { type: Number, required: true },
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  look: { type: String, required: true },
}, { _id: false });

const QuoteCardSchema = new Schema<IQuoteCard>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
  startSec: { type: Number, required: true, min: 0 },
  endSec: { type: Number, required: true, min: 0 },
  spoken: { type: String, default: '' },
  text: { type: String, required: true, maxlength: 400 },
  speaker: { type: String, default: '' },
  show: { type: String, default: '' },
  style: {
    type: new Schema({
      layout: { type: String, enum: [...QUOTE_LAYOUTS], required: true },
      size: { type: String, enum: QUOTE_SIZE_IDS, required: true },
      picture: { type: String, enum: [...QUOTE_PICTURES], required: true },
      background: { type: String, required: true },
      text: { type: String, required: true },
      accent: { type: String, required: true },
      font: { type: String, enum: [...FONTS], required: true },
      logo: { type: Boolean, default: false },
    }, { _id: false }),
    required: true,
  },
  png: { type: FileSchema },
  video: {
    type: new Schema({
      status: { type: String, enum: ['none', 'rendering', 'ready', 'error'], default: 'none' },
      file: { type: FileSchema },
      progress: { type: Number, min: 0, max: 1 },
      error: { type: String },
    }, { _id: false }),
    default: () => ({ status: 'none' }),
  },
}, { timestamps: true });

QuoteCardSchema.index({ recordingId: 1, createdAt: -1 });

export const QuoteCard = (mongoose.models.QuoteCard as mongoose.Model<IQuoteCard>) || mongoose.model<IQuoteCard>('QuoteCard', QuoteCardSchema);
