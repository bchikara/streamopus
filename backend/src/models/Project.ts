import mongoose, { Document, Schema } from 'mongoose';

export interface ITrack {
  id: string;
  name: string;
  type: 'audio' | 'video';
  url: string;
  duration: number;
  speakerName?: string;
  waveformData?: number[]; // Array of amplitude values for waveform visualization
  status: 'processing' | 'ready' | 'error';
  hidden?: boolean; // Hide from UI (e.g., video track used only for playback)
  targetLanguage?: string; // For translation tracks - the target language code (e.g., 'es', 'fr')
  voiceId?: string; // For translation tracks - the voice ID used for TTS
}

export interface ITranscriptWord {
  start: number;      // Start time in seconds
  end: number;        // End time in seconds
  text: string;       // Word/phrase text
  confidence?: number; // Confidence score (0-1)
}

export interface ITranscript {
  language: string;            // Detected language (e.g., "en")
  words: ITranscriptWord[];    // Array of timestamped words
  fullText: string;            // Complete transcript text
  duration: number;            // Total audio duration
  generatedAt: Date;           // When transcript was created
}

export interface IProcessingMetadata {
  chunkIds: string[];              // Chunk IDs for retry support
  participantId: string;           // Participant who created the recording
  streamTypes: string[];           // Stream types recorded (camera, screen, audio)
  totalSize?: number;              // Total size in bytes
  lastAttempt?: Date;              // Last processing attempt timestamp
  attemptCount?: number;           // Number of processing attempts
  errorMessage?: string;           // Last error message if failed
}

export interface IRecordingParticipant {
  participantId: mongoose.Types.ObjectId;
  participantName: string;
  role: 'host' | 'producer' | 'guest';
  tracks: mongoose.Types.ObjectId[]; // References to Track collection
  recordingStart: Date;
  recordingEnd?: Date;
}

export interface IRecording extends Document {
  projectId: mongoose.Types.ObjectId;
  sessionId?: mongoose.Types.ObjectId; // Link to Session
  tempRecordingId?: string; // Frontend's temporary recording ID (for correlation with chunks)
  /** The take was recorded in audio-only mode: it has no picture by design. */
  audioOnly?: boolean;
  name: string;
  duration: number;
  thumbnail?: string;
  videoUrl?: string; // Store video file path for playback

  // PHASE 3: Multi-participant support
  participants: IRecordingParticipant[]; // Multiple participants
  trackIds: mongoose.Types.ObjectId[]; // All tracks (denormalized for quick queries)

  // DEPRECATED: Legacy embedded tracks (kept for backward compatibility)
  tracks: ITrack[];

  transcriptId?: mongoose.Types.ObjectId; // Reference to Transcript document
  transcript?: ITranscript; // Deprecated: kept for backward compatibility
  transcriptStatus?: 'pending' | 'queued' | 'processing' | 'completed' | 'error';
  status: 'processing' | 'ready' | 'error';
  /** Studio takes: each participant's assembly, keyed by user id (services/takeParts.ts). */
  takeParts?: Record<string, { status: 'assembling' | 'ready' | 'error'; error?: string; at: Date; streams?: Record<string, { durationSec: number }> }>;

  // DEPRECATED: Old processing metadata (kept for backward compatibility)
  processingMetadata?: IProcessingMetadata;

  // Processing job reference
  processingJobId?: mongoose.Types.ObjectId;

  // Recording timestamps
  recordingStartedAt?: Date;
  recordingEndedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

export interface IEdit extends Document {
  projectId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  /** Who made it: the owner of the take. Every read and write is filtered by it. */
  userId?: mongoose.Types.ObjectId;
  name: string;
  /** The edit document (EditDoc v1, utils/editSchema.ts), sanitized before every save. */
  timeline: unknown;
  /** Goes up by one on every save, so two tabs cannot overwrite each other unnoticed. */
  rev: number;
  thumbnail?: string;
  duration: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface IExport extends Document {
  projectId: mongoose.Types.ObjectId;
  editId?: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  name: string;
  format: 'mp4' | 'mov' | 'mp3' | 'wav';
  resolution?: string;
  url?: string;
  status: 'pending' | 'processing' | 'completed' | 'error';
  createdAt: Date;
  updatedAt: Date;
}

export interface IProject extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  description?: string;
  thumbnail?: string;
  shareLink?: string;
  sessionId?: mongoose.Types.ObjectId;
  recordings: mongoose.Types.ObjectId[];
  edits: mongoose.Types.ObjectId[];
  exports: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
  lastViewedAt?: Date;
}

// Track Schema
const TrackSchema = new Schema<ITrack>({
  id: { type: String, required: true },
  name: { type: String, required: true },
  type: { type: String, enum: ['audio', 'video'], required: true },
  url: { type: String, required: false, default: '' }, // Optional for processing tracks
  duration: { type: Number, required: true },
  speakerName: { type: String },
  waveformData: { type: [Number], default: undefined }, // Array of amplitude values
  status: {
    type: String,
    enum: ['processing', 'ready', 'error'],
    default: 'processing'
  },
  hidden: { type: Boolean, default: false }, // Hide from UI
  targetLanguage: { type: String }, // For translation tracks
  voiceId: { type: String }, // For translation tracks
});

// Recording Participant Schema
const RecordingParticipantSchema = new Schema({
  participantId: {
    type: Schema.Types.ObjectId,
    ref: 'Participant',
    required: true,
  },
  participantName: {
    type: String,
    required: true,
  },
  role: {
    type: String,
    enum: ['host', 'producer', 'guest'],
    required: true,
  },
  tracks: [{
    type: Schema.Types.ObjectId,
    ref: 'Track',
  }],
  recordingStart: {
    type: Date,
    required: true,
  },
  recordingEnd: {
    type: Date,
  },
});

// Recording Schema
export const RECORDING_TAKE_INDEX = { projectId: 1, tempRecordingId: 1 } as const;

const RecordingSchema = new Schema<IRecording>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
      index: true,
    },
    tempRecordingId: {
      type: String,
      required: false,
      index: true, // Index for correlation with chunks
    },
    audioOnly: { type: Boolean },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    duration: {
      type: Number,
      required: true,
    },
    thumbnail: {
      type: String,
    },
    videoUrl: {
      type: String,
    },
    // PHASE 3: Multi-participant support
    participants: {
      type: [RecordingParticipantSchema],
      default: [],
    },
    trackIds: [{
      type: Schema.Types.ObjectId,
      ref: 'Track',
    }],
    // DEPRECATED: Legacy embedded tracks
    tracks: {
      type: [TrackSchema],
      default: [],
    },
    transcriptId: {
      type: Schema.Types.ObjectId,
      ref: 'Transcript',
    },
    transcript: {
      type: Schema.Types.Mixed, // Deprecated: kept for backward compatibility
    },
    transcriptStatus: {
      type: String,
      enum: ['pending', 'queued', 'processing', 'completed', 'error'],
      default: 'pending',
    },
    status: {
      type: String,
      enum: ['processing', 'ready', 'error'],
      default: 'processing',
    },
    takeParts: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    // DEPRECATED: Old processing metadata
    processingMetadata: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    processingJobId: {
      type: Schema.Types.ObjectId,
      ref: 'ProcessingJob',
    },
    recordingStartedAt: {
      type: Date,
    },
    recordingEndedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

// Edit Schema
const EditSchema = new Schema<IEdit>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    timeline: {
      type: Schema.Types.Mixed,
      required: true,
    },
    rev: {
      type: Number,
      default: 1,
    },
    thumbnail: {
      type: String,
    },
    duration: {
      type: Number,
      required: true,
    },
  },
  {
    timestamps: true,
    // The edit document keeps its empty objects (people: {}), which Mongoose would otherwise drop.
    minimize: false,
  }
);

// Export Schema
const ExportSchema = new Schema<IExport>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    editId: {
      type: Schema.Types.ObjectId,
      ref: 'Edit',
    },
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    format: {
      type: String,
      enum: ['mp4', 'mov', 'mp3', 'wav'],
      required: true,
    },
    resolution: {
      type: String,
    },
    url: {
      type: String,
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'error'],
      default: 'pending',
    },
  },
  {
    timestamps: true,
  }
);

// Project Schema
const ProjectSchema = new Schema<IProject>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      default: 'Untitled',
    },
    description: {
      type: String,
      trim: true,
    },
    thumbnail: {
      type: String,
    },
    shareLink: {
      type: String,
      unique: true,
      sparse: true,
    },
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
    },
    recordings: [{
      type: Schema.Types.ObjectId,
      ref: 'Recording',
    }],
    edits: [{
      type: Schema.Types.ObjectId,
      ref: 'Edit',
    }],
    exports: [{
      type: Schema.Types.ObjectId,
      ref: 'Export',
    }],
    lastViewedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
ProjectSchema.index({ userId: 1, createdAt: -1 });
ProjectSchema.index({ userId: 1, lastViewedAt: -1 });
ProjectSchema.index({ userId: 1, name: 1 });

RecordingSchema.index({ projectId: 1, createdAt: -1 });
// One Recording per studio take. Host and guests assemble their takes in
// parallel and all upsert the same Recording; without uniqueness two racing
// upserts can both insert. Partial so recordings without a take id are unaffected.
RecordingSchema.index(RECORDING_TAKE_INDEX, {
  unique: true,
  partialFilterExpression: { tempRecordingId: { $type: 'string' } },
});
EditSchema.index({ projectId: 1, createdAt: -1 });
EditSchema.index({ recordingId: 1, updatedAt: -1 });
ExportSchema.index({ projectId: 1, createdAt: -1 });

// Models
export const Project = mongoose.model<IProject>('Project', ProjectSchema);
export const Recording = mongoose.model<IRecording>('Recording', RecordingSchema);
export const Edit = mongoose.model<IEdit>('Edit', EditSchema);
export const Export = mongoose.model<IExport>('Export', ExportSchema);

export default Project;
