import mongoose, { Document, Schema } from 'mongoose';

/**
 * Speaker notes for one slide picture (tracker web-slides P2). Keyed by the
 * picture's stored address (`/api/setups/assets/<uuid>.jpg`), which is unique
 * per imported page, so notes travel with the slideshow wherever its pictures
 * go and survive reordering. Filled from the PDF page's text when the deck is
 * imported (services/slideText.ts), then edited in the presenter window.
 * Never on air: only the crew and named presenters read them (socket slides:notes:*).
 */
export interface ISlideNote extends Document {
  src: string;
  text: string;
  /** Who imported the deck; kept for clean-up with the account. */
  userId?: mongoose.Types.ObjectId;
  updatedAt: Date;
}

const SlideNoteSchema = new Schema<ISlideNote>(
  {
    src: { type: String, required: true, unique: true, maxlength: 300 },
    text: { type: String, default: '', maxlength: 4000 },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export default mongoose.model<ISlideNote>('SlideNote', SlideNoteSchema);
