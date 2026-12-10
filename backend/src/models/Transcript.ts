import mongoose, { Document, Schema } from 'mongoose';

export interface ITranscriptWord {
  start: number;      // Start time in seconds
  end: number;        // End time in seconds
  text: string;       // Word/phrase text
  confidence?: number; // Confidence score (0-1)
  speaker?: string;    // Who said it (person-by-person transcripts)
  original?: string;   // What speech-to-text heard, when the owner corrected the text
}

export interface ISpeakerEntry {
  id: string;       // The label on the words
  name?: string;    // What to show for it
  sameAs?: string;  // Another label that is the same person
}

export interface ITranslation {
  language: string;           // Language code (e.g., 'es', 'fr', 'zh-CN')
  fullText: string;          // Complete translated text
  translatedAt: Date;        // When translation was created
  audioTrackId?: string;     // Optional: ID of generated audio track for this translation
}

export interface ITranscript extends Document {
  recordingId: mongoose.Types.ObjectId;
  language: string;            // Original detected language (e.g., "en")
  words: ITranscriptWord[];    // Array of timestamped words
  fullText: string;            // Complete original transcript text
  duration: number;            // Total audio duration
  translations: ITranslation[]; // Array of translations to different languages
  speakers: ISpeakerEntry[];   // Names and merges the owner chose (utils/speakerNames.ts); words keep their labels
  /** Where the words' speaker labels came from: each person's own track (exact), the provider's model (mixed audio), or none. */
  speakerSource?: 'tracks' | 'model' | 'none';
  generatedAt: Date;           // When transcript was created
  createdAt: Date;
  updatedAt: Date;
}

// Transcript Word Schema
const TranscriptWordSchema = new Schema<ITranscriptWord>({
  start: { type: Number, required: true },
  end: { type: Number, required: true },
  text: { type: String, required: true },
  confidence: { type: Number, min: 0, max: 1 },
  speaker: { type: String },
  original: { type: String },
}, { _id: false });

// Translation Schema
const TranslationSchema = new Schema<ITranslation>({
  language: { type: String, required: true },
  fullText: { type: String, required: true },
  translatedAt: { type: Date, default: Date.now },
  audioTrackId: { type: String },
}, { _id: false });

const SpeakerEntrySchema = new Schema<ISpeakerEntry>({
  id: { type: String, required: true },
  name: { type: String },
  sameAs: { type: String },
}, { _id: false });

// Transcript Schema
const TranscriptSchema = new Schema<ITranscript>(
  {
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: true,
      index: true,
      unique: true, // One transcript per recording
    },
    language: {
      type: String,
      required: true,
      trim: true,
    },
    words: {
      type: [TranscriptWordSchema],
      required: true,
      default: [],
    },
    // Empty when nobody spoke (a silent take is a real result, not a failure).
    fullText: {
      type: String,
      default: '',
    },
    duration: {
      type: Number,
      required: true,
    },
    translations: {
      type: [TranslationSchema],
      default: [],
    },
    speakers: {
      type: [SpeakerEntrySchema],
      default: [],
    },
    speakerSource: { type: String, enum: ['tracks', 'model', 'none'] },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
TranscriptSchema.index({ recordingId: 1 });
TranscriptSchema.index({ 'translations.language': 1 });

// Export model
export const Transcript = mongoose.model<ITranscript>('Transcript', TranscriptSchema);

export default Transcript;
