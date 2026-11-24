import mongoose, { Document, Schema } from 'mongoose';

/**
 * Publishing copy for one take, written by AI from its transcript and then
 * edited by the owner: title options and the chosen one, a description,
 * tags, and a version per platform. One document per recording. Once the
 * owner edits it, writing it again needs an explicit request.
 */

export interface IPlatformCopy {
  youtube: { title: string; description: string; tags: string[] };
  tiktok: { caption: string };
  linkedin: { post: string };
}

export interface IMetadataDraft extends Document {
  recordingId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  titles: string[];
  chosenTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  platforms: IPlatformCopy;
  /** The take's chapters were added to the YouTube description as timestamps. */
  chaptersIncluded: boolean;
  /** The model saw the whole transcript, or summaries of its parts (long takes). */
  transcriptMode: 'full' | 'summarised';
  llmModel: string;
  edited: boolean;
  generatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PlatformSchema = new Schema<IPlatformCopy>({
  youtube: {
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    tags: { type: [String], default: [] },
  },
  tiktok: { caption: { type: String, default: '' } },
  linkedin: { post: { type: String, default: '' } },
}, { _id: false });

const MetadataDraftSchema = new Schema<IMetadataDraft>({
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  titles: { type: [String], default: [] },
  chosenTitle: { type: String, default: '' },
  description: { type: String, default: '' },
  tags: { type: [String], default: [] },
  hashtags: { type: [String], default: [] },
  platforms: { type: PlatformSchema, required: true },
  chaptersIncluded: { type: Boolean, default: false },
  transcriptMode: { type: String, enum: ['full', 'summarised'], default: 'full' },
  llmModel: { type: String, default: '' },
  edited: { type: Boolean, default: false },
  generatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

export const MetadataDraft = mongoose.model<IMetadataDraft>('MetadataDraft', MetadataDraftSchema);
