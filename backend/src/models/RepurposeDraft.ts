import mongoose, { Document, Schema } from 'mongoose';

/**
 * Writing made from one take's transcript (services/repurpose/): show notes,
 * a blog post, a newsletter, an X thread and a LinkedIn post. One document
 * per take and kind, as Markdown the owner edits. `source` says who wrote the
 * current text: AI, Cue's starter (built from the transcript and chapters
 * without AI), or the owner. Earlier texts are kept, lightly, in `versions`
 * (newest first, at most REPURPOSE_MAX_VERSIONS) so a rewrite can be undone.
 */

export const REPURPOSE_KINDS = ['show-notes', 'blog', 'newsletter', 'x-thread', 'linkedin'] as const;
export type RepurposeKind = (typeof REPURPOSE_KINDS)[number];
export const REPURPOSE_SOURCES = ['ai', 'starter', 'owner'] as const;
export type RepurposeSource = (typeof REPURPOSE_SOURCES)[number];
export const REPURPOSE_MAX_VERSIONS = 10;
export const REPURPOSE_MAX_CHARS = 40_000;

export interface IRepurposeVersion {
  body: string;
  source: RepurposeSource;
  savedAt: Date;
}

export interface IRepurposeDraft extends Document {
  recordingId: mongoose.Types.ObjectId;
  /** The take's owner, so an account's drafts can be found, exported and deleted. */
  userId: mongoose.Types.ObjectId;
  kind: RepurposeKind;
  body: string;
  source: RepurposeSource;
  /** The owner changed the text since it was written; writing it again needs an explicit request. */
  edited: boolean;
  llmModel: string;
  /** The model saw the whole transcript, or summaries of its parts (long takes). */
  transcriptMode: 'full' | 'summarised';
  generatedAt: Date;
  versions: IRepurposeVersion[];
  /** Show notes only: the podcast episode they were last copied into, and when. */
  pushedTo?: { episodeId: mongoose.Types.ObjectId; at: Date };
  createdAt: Date;
  updatedAt: Date;
}

const VersionSchema = new Schema<IRepurposeVersion>({
  body: { type: String, default: '', maxlength: REPURPOSE_MAX_CHARS },
  source: { type: String, enum: REPURPOSE_SOURCES, required: true },
  savedAt: { type: Date, required: true },
}, { _id: false });

const RepurposeDraftSchema = new Schema<IRepurposeDraft>({
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: REPURPOSE_KINDS, required: true },
  body: { type: String, default: '', maxlength: REPURPOSE_MAX_CHARS },
  source: { type: String, enum: REPURPOSE_SOURCES, required: true },
  edited: { type: Boolean, default: false },
  llmModel: { type: String, default: '' },
  transcriptMode: { type: String, enum: ['full', 'summarised'], default: 'full' },
  generatedAt: { type: Date, default: Date.now },
  versions: { type: [VersionSchema], default: [] },
  pushedTo: { episodeId: { type: Schema.Types.ObjectId }, at: { type: Date } },
}, { timestamps: true });

RepurposeDraftSchema.index({ recordingId: 1, kind: 1 }, { unique: true });

export const RepurposeDraft = mongoose.model<IRepurposeDraft>('RepurposeDraft', RepurposeDraftSchema);
