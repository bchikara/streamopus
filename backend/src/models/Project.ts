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

export interface IRecording extends Document {
  projectId: mongoose.Types.ObjectId;
  name: string;
  duration: number;
  thumbnail?: string;
  videoUrl?: string; // Store video file path for playback
  tracks: ITrack[];
  transcriptId?: mongoose.Types.ObjectId; // Reference to Transcript document
  transcript?: ITranscript; // Deprecated: kept for backward compatibility
  transcriptStatus?: 'pending' | 'queued' | 'processing' | 'completed' | 'error';
  status: 'processing' | 'ready' | 'error';
  createdAt: Date;
  updatedAt: Date;
}

export interface IEdit extends Document {
  projectId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  name: string;
  timeline: any; // Will store editor timeline state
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

// Recording Schema
const RecordingSchema = new Schema<IRecording>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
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
    tracks: [TrackSchema],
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
    name: {
      type: String,
      required: true,
      trim: true,
    },
    timeline: {
      type: Schema.Types.Mixed,
      required: true,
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
EditSchema.index({ projectId: 1, createdAt: -1 });
ExportSchema.index({ projectId: 1, createdAt: -1 });

// Models
export const Project = mongoose.model<IProject>('Project', ProjectSchema);
export const Recording = mongoose.model<IRecording>('Recording', RecordingSchema);
export const Edit = mongoose.model<IEdit>('Edit', EditSchema);
export const Export = mongoose.model<IExport>('Export', ExportSchema);

export default Project;
