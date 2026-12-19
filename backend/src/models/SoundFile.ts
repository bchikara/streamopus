import mongoose, { Document, Schema } from 'mongoose';

/**
 * A sound a person uploaded for the editor (music, an effect, a voiceover).
 * The file sits in storage at uploads/setup-assets/<file>, the address the
 * exporter already reads added sounds from, and an edit refers to it as
 * /api/setups/assets/<file>. Only its owner can play it, list it or put it in
 * an edit (controllers/editSoundController.ts, utils/editSounds.ts).
 */

export interface ISoundFile extends Document {
  userId: mongoose.Types.ObjectId;
  /** `<uuid>.<ext>`, the name in storage. */
  file: string;
  name: string;
  /** Detected from the file's content: mp3, wav, m4a, ogg or aac. */
  format: string;
  mime: string;
  sizeBytes: number;
  /** Seconds. */
  duration: number;
  /** Loudest sample per 50 ms, 0..255, one byte each. */
  peaks: Buffer;
  createdAt: Date;
  updatedAt: Date;
}

const SoundFileSchema = new Schema<ISoundFile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    file: { type: String, required: true, unique: true },
    name: { type: String, required: true, maxlength: 120 },
    format: { type: String, required: true },
    mime: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    duration: { type: Number, required: true },
    peaks: { type: Buffer, default: () => Buffer.alloc(0) },
  },
  { timestamps: true },
);

SoundFileSchema.index({ userId: 1, createdAt: -1 });

export const SoundFile = mongoose.model<ISoundFile>('SoundFile', SoundFileSchema);
