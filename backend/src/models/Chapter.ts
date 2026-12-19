import mongoose, { Document, Schema } from 'mongoose';

/**
 * The chapters of one take: where each topic starts and what it is called.
 * One document per recording. Cue writes a first draft from the transcript
 * (services/chapterGenerator.ts); the owner can rename, move, add and remove
 * chapters, and once they have, Cue never overwrites the list on its own.
 */

export type ChapterSource =
  | 'auto'    // found by Cue where the topic changes
  | 'mark'    // starts at a moment the host marked and named
  | 'manual'; // added by the owner

export type ChapterSetStatus =
  | 'ready'      // has chapters (or the owner emptied the list)
  | 'too-short'  // not enough speech to split
  | 'no-speech'  // the transcript is empty
  | 'one-topic'; // long enough, but no clear change of topic

export interface IChapter {
  _id: mongoose.Types.ObjectId;
  startSec: number;
  title: string;
  source: ChapterSource;
  /** The owner changed this chapter's name or time. */
  edited: boolean;
}

export interface IChapterSet extends Document {
  recordingId: mongoose.Types.ObjectId;
  /** The take's owner, so an account's chapters can be found and deleted. */
  userId: mongoose.Types.ObjectId;
  status: ChapterSetStatus;
  chapters: IChapter[];
  /** True once the owner changed anything; generation then needs an explicit request. */
  edited: boolean;
  generatorVersion: string;
  /** Which titler wrote the draft titles (a language model can replace it later). */
  titler: string;
  generatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ChapterSchema = new Schema<IChapter>({
  startSec: { type: Number, required: true, min: 0 },
  title: { type: String, required: true, trim: true, maxlength: 100 },
  source: { type: String, enum: ['auto', 'mark', 'manual'], required: true, default: 'auto' },
  edited: { type: Boolean, default: false },
});

const ChapterSetSchema = new Schema<IChapterSet>(
  {
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: { type: String, enum: ['ready', 'too-short', 'no-speech', 'one-topic'], required: true },
    chapters: { type: [ChapterSchema], default: [] },
    edited: { type: Boolean, default: false },
    generatorVersion: { type: String, required: true },
    titler: { type: String, required: true },
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

export const ChapterSet = mongoose.model<IChapterSet>('ChapterSet', ChapterSetSchema);

export default ChapterSet;
