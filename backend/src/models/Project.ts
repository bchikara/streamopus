import mongoose, { Document, Schema } from 'mongoose';
import type { ResolvedBookends } from '../utils/bookendRules';
import type { IMultitrack } from './Multitrack';
import type { RecordingBackupCopy } from '../types/backupCopy';
import type { ImportTags } from '../services/media/importTags';
import { withSoftDelete, withTrash, type ISoftDeleted, type ITrashed } from './trash';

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

/**
 * An uploaded file's way to the editor (services/media/prepare.ts): read, then a
 * browser copy when the original would not play well, then the transcript.
 * Absent on studio takes. `editable` turns true as soon as the editor can play it.
 */
export interface IRecordingPrep {
  state: 'preparing' | 'ready' | 'error';
  editable: boolean;
  /** 'uploading' and 'syncing': files imported together (services/multitrack/). */
  step?: 'reading' | 'preview' | 'done' | 'uploading' | 'syncing';
  /** 0..100 while the browser copy is being made. */
  progress?: number;
  /** Plain words for the Library when the file cannot be used. */
  error?: string;
  startedAt?: Date;
  editableAt?: Date;
  doneAt?: Date;
  /** The automatic transcript: waiting for the sound, started, or why not. */
  transcript?: 'waiting' | 'started' | 'refused' | 'skipped' | 'failed';
  transcriptNote?: string;
}

export interface IRecording extends Document, ITrashed {
  projectId: mongoose.Types.ObjectId;
  sessionId?: mongoose.Types.ObjectId; // Link to Session
  tempRecordingId?: string; // Frontend's temporary recording ID (for correlation with chunks)
  /** The take was recorded in audio-only mode: it has no picture by design. */
  audioOnly?: boolean;
  music?: { out?: boolean; computerSound?: boolean }; // Keep music out switch + computer sound at take start (utils/musicFilter.ts)
  name: string;
  duration: number;
  thumbnail?: string;
  /** Random name of the public poster URL /api/stream/poster/<key> (services/posterUrl.ts); posterPick 1 = frame checked for black (thumbnails/posterFrame.ts). */
  posterKey?: string; posterPick?: number;
  videoUrl?: string; // Store video file path for playback

  // PHASE 3: Multi-participant support
  participants: IRecordingParticipant[]; // Multiple participants
  trackIds: mongoose.Types.ObjectId[]; // All tracks (denormalized for quick queries)

  // DEPRECATED: Legacy embedded tracks (kept for backward compatibility)
  tracks: ITrack[];

  transcriptId?: mongoose.Types.ObjectId; // Reference to Transcript document
  transcript?: ITranscript; // Deprecated: kept for backward compatibility
  transcriptStatus?: 'pending' | 'queued' | 'processing' | 'completed' | 'error';
  /** Percent of the transcript written while it is processing (long files go piece by piece). */
  transcriptProgress?: number;
  status: 'processing' | 'ready' | 'error';
  prep?: IRecordingPrep;
  /** A picture added for the editor (services/stillRecording.ts): its size; one image track, no sound. Not listed in the Library. */
  still?: { width: number; height: number };
  /** Files imported together as one take, synced by their sound (services/multitrack/). */
  multitrack?: IMultitrack;
  /** Studio takes: each participant's assembly, keyed by user id (services/takeParts.ts). */
  takeParts?: Record<string, { status: 'assembling' | 'ready' | 'error'; error?: string; at: Date; streams?: Record<string, { durationSec: number }> }>;
  /** Set while the take is approved (services/approvals/flow.ts): writes that build its media are conditional on it being absent (takeParts.ts OPEN_TAKE). */
  mediaLockedAt?: Date;

  // DEPRECATED: Old processing metadata (kept for backward compatibility)
  processingMetadata?: IProcessingMetadata;

  // Processing job reference
  processingJobId?: mongoose.Types.ObjectId;

  // Recording timestamps
  recordingStartedAt?: Date;
  recordingEndedAt?: Date;
  /** Where the host paused the take, on its finished timeline (utils/takePauses.ts); the paused stretch is not in it. */
  pauses?: Array<{ atSec: number; durationSec: number }>;
  /** The server's backup copy of each person (services/backupCopy/). */
  backupCopy?: RecordingBackupCopy;
  /** Added files: date, type, length and picture size read from the file (services/media/importTags.ts). */
  importTags?: ImportTags;

  createdAt: Date;
  updatedAt: Date;
}

export interface IEdit extends Document, ITrashed {
  projectId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  /** Who made it: the owner of the take. Every read and write is filtered by it. */
  userId?: mongoose.Types.ObjectId;
  name: string;
  /** The edit document (EditDoc v1, utils/editSchema.ts), sanitized before every save. */
  timeline: unknown;
  /** Goes up by one on every save, so two tabs cannot overwrite each other unnoticed. */
  rev: number;
  /** The id the editor gave its last save, so a save sent as the page closed can be told from someone else's. */
  lastSave?: string;
  /** Fingerprint of `timeline` (utils/docHash.ts), kept with every save so lists can tell an out-of-date export without loading documents. */
  docHash?: string;
  thumbnail?: string;
  duration: number;
  createdAt: Date;
  updatedAt: Date;
}

/** One stored file of an export: the finished video or audio, or one person's file of a "separate tracks" export. */
export interface IExportFile { key: string; name: string; sizeBytes: number; contentType: string; personId?: string }

export interface IExport extends Document {
  projectId: mongoose.Types.ObjectId;
  editId?: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  /** Who asked for it: the owner of the edit. Every read and write is filtered by it. */
  userId?: mongoose.Types.ObjectId;
  name: string;
  format: 'mp4' | 'mov' | 'webm' | 'mp3' | 'wav' | 'm4a' | 'png' | 'gif' | 'fcpxml' | 'xml';
  resolution?: string;
  /** A video's codec and quality (services/export/codecs.ts); absent on H.264 at standard quality, as every export before them. */
  codec?: 'hevc' | 'prores' | 'vp9' | 'dnxhr';
  quality?: 'high' | 'small';
  url?: string;
  /** queued, rendering, ready, error and cancelled are the ones in use; the first four older names are kept so old rows still load. */
  status: 'pending' | 'processing' | 'completed' | 'error' | 'queued' | 'rendering' | 'ready' | 'cancelled';
  kind?: 'video' | 'audio' | 'tracks' | 'still' | 'gif' | 'timeline';
  /** A timeline export: the original media files are copied into it as well as linked. */
  withMedia?: boolean;
  /** Frame rate of a video or GIF; absent on exports made at the fixed 30 fps. */
  fps?: number;
  /** Only this part of the edit, EDITED seconds; absent for the whole edit. */
  range?: { from: number; to: number };
  /** A still frame: the EDITED time of the frame. */
  at?: number;
  gifWidth?: number;
  /** The preset the export was started from (youtube, vertical, square, podcast), for showing it again. */
  preset?: string;
  /** The take's chapters when the export was asked for (SOURCE seconds), and what was written into the file (seconds of the file). */
  takeChapters?: Array<{ startSec: number; title: string }>;
  chapters?: Array<{ start: number; title: string }>;
  /** Captions as files: SRT and VTT next to the file, a subtitle track inside the MP4; `subtitleCues` (the editor's, EDITED seconds, not loaded unless asked for) are what is written. */
  subtitles?: { sidecar: boolean; track: boolean; language?: string };
  subtitleCues?: Array<{ start: number; end: number; text: string; speaker?: string }>;
  /** The show's intro and outro this export was asked with (utils/bookendRules.ts), copied at request time; `bookendAt`: where the edit starts in the finished file once added. */
  bookends?: ResolvedBookends; bookendAt?: number;
  /** A "Send for review" preview (services/review/reviewPreview.ts): the link to make when it is ready, and the one made. */
  reviewShare?: { access: 'comment' | 'view'; expiresInDays: number | null; linkId?: mongoose.Types.ObjectId; claimedAt?: Date };
  /** The edit's rev and document when the export was asked for: later saves do not change a running export. */
  rev?: number;
  doc?: unknown;
  /** Fingerprint of `doc` (utils/docHash.ts): the export is out of date when the edit's document no longer has it. */
  docHash?: string;
  /** 0..1, from what ffmpeg has written against the edited length. */
  progress?: number;
  etaSec?: number;
  sizeBytes?: number;
  durationSec?: number;
  /** What the edit asks for that the renderer left out (overlays, captions, enhance). */
  skipped?: string[];
  /** Plain words for the person, set when status is error. */
  error?: string;
  files?: IExportFile[];
  /** Storage key of a cover made in the thumbnail designer (services/thumbnails/); for an audio export, the episode image. */
  thumbnail?: string;
  /** `reached` is false when the target could not be met without distortion; `integrated` is then as loud as it could cleanly go. */
  loudness?: { target: number; integrated: number; truePeak: number; reached?: boolean };
  /** Set while the export is queued or rendering, unique, so the same export cannot be started twice. */
  activeKey?: string;
  jobId?: string;
  /** The worker run that holds this export; a run that lost it stops and leaves the files of the one that has it alone. */
  claim?: string;
  /** Times a worker picked it up again after another one died. */
  recoveries?: number;
  startedAt?: Date;
  /** Written every few seconds by the worker rendering it; an old one means that worker is gone. */
  heartbeatAt?: Date;
  readyAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IProject extends Document, ISoftDeleted {
  userId: mongoose.Types.ObjectId;
  /** The team workspace it is in; absent on shows made before workspaces, which are in their maker's personal workspace (utils/workspaceRoles.ts docHome). */
  workspaceId?: mongoose.Types.ObjectId;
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
    music: { out: { type: Boolean }, computerSound: { type: Boolean } },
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
    // Random name of the public poster URL (services/posterUrl.ts); made on first read, renewed when the picture changes. posterPick: frame checked for black.
    posterKey: { type: String }, posterPick: { type: Number },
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
    transcriptProgress: { type: Number, min: 0, max: 100 },
    status: { type: String, enum: ['processing', 'ready', 'error'], default: 'processing' },
    takeParts: { type: Schema.Types.Mixed, default: undefined },
    mediaLockedAt: { type: Date },
    still: {
      type: new Schema({ width: { type: Number, required: true }, height: { type: Number, required: true } }, { _id: false }),
      default: undefined,
    },
    multitrack: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    prep: {
      type: new Schema({
        state: { type: String, enum: ['preparing', 'ready', 'error'], required: true },
        editable: { type: Boolean, default: false },
        step: { type: String, enum: ['reading', 'preview', 'done', 'uploading', 'syncing'] },
        progress: Number, error: String, startedAt: Date, editableAt: Date, doneAt: Date,
        transcript: { type: String, enum: ['waiting', 'started', 'refused', 'skipped', 'failed'] },
        transcriptNote: String,
      }, { _id: false }),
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
    recordingStartedAt: { type: Date },
    recordingEndedAt: { type: Date },
    backupCopy: { type: Schema.Types.Mixed, default: undefined },
    importTags: { type: Schema.Types.Mixed, default: undefined },
    pauses: { type: [{ _id: false, atSec: Number, durationSec: Number }], default: undefined },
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
    lastSave: { type: String },
    docHash: { type: String },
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
    thumbnail: { type: String },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    editId: { type: Schema.Types.ObjectId, ref: 'Edit' },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
    name: { type: String, required: true, trim: true },
    format: { type: String, enum: ['mp4', 'mov', 'webm', 'mp3', 'wav', 'm4a', 'png', 'gif', 'fcpxml', 'xml'], required: true },
    resolution: { type: String },
    url: { type: String },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'error', 'queued', 'rendering', 'ready', 'cancelled'],
      default: 'pending',
    },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    kind: { type: String, enum: ['video', 'audio', 'tracks', 'still', 'gif', 'timeline'] },
    withMedia: { type: Boolean },
    fps: { type: Number },
    range: { type: { _id: false, from: Number, to: Number }, default: undefined },
    at: { type: Number },
    gifWidth: { type: Number },
    preset: { type: String },
    codec: { type: String, enum: ['hevc', 'prores', 'vp9', 'dnxhr'] },
    quality: { type: String, enum: ['high', 'small'] },
    takeChapters: { type: [{ _id: false, startSec: Number, title: String }], default: undefined },
    chapters: { type: [{ _id: false, start: Number, title: String }], default: undefined },
    subtitles: { type: { _id: false, sidecar: Boolean, track: Boolean, language: String }, default: undefined },
    subtitleCues: { type: [{ _id: false, start: Number, end: Number, text: String, speaker: String }], default: undefined, select: false },
    bookends: { type: Schema.Types.Mixed, default: undefined },
    reviewShare: { type: Schema.Types.Mixed, default: undefined },
    bookendAt: { type: Number },
    rev: { type: Number },
    doc: { type: Schema.Types.Mixed },
    docHash: { type: String },
    progress: { type: Number, default: 0 },
    etaSec: { type: Number },
    sizeBytes: { type: Number },
    durationSec: { type: Number },
    skipped: { type: [String], default: undefined },
    error: { type: String },
    files: {
      type: [{ _id: false, key: String, name: String, sizeBytes: Number, contentType: String, personId: String }],
      default: undefined,
    },
    loudness: { type: { _id: false, target: Number, integrated: Number, truePeak: Number, reached: Boolean }, default: undefined },
    activeKey: { type: String },
    jobId: { type: String },
    claim: { type: String },
    recoveries: { type: Number, default: 0 },
    startedAt: { type: Date },
    heartbeatAt: { type: Date },
    readyAt: { type: Date },
  },
  {
    timestamps: true,
    // The edit document snapshot keeps its empty objects (people: {}).
    minimize: false,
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
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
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
ProjectSchema.index({ workspaceId: 1, lastViewedAt: -1 });

RecordingSchema.index({ projectId: 1, createdAt: -1 });
RecordingSchema.index({ 'backupCopy.pieces.deleteAfter': 1 }, { sparse: true }); // backupCopy/retention.ts, was a full scan
RecordingSchema.index({ posterKey: 1 }, { unique: true, partialFilterExpression: { posterKey: { $type: 'string' } } });
// One Recording per studio take. Host and guests assemble their takes in
// parallel and all upsert the same Recording; without uniqueness two racing
// upserts can both insert. Partial so recordings without a take id are unaffected.
RecordingSchema.index(RECORDING_TAKE_INDEX, {
  unique: true,
  partialFilterExpression: { tempRecordingId: { $type: 'string' } },
});
EditSchema.index({ projectId: 1, createdAt: -1 });
EditSchema.index({ recordingId: 1, updatedAt: -1 });
EditSchema.index({ userId: 1, updatedAt: -1 });
ExportSchema.index({ projectId: 1, createdAt: -1 });
ExportSchema.index({ editId: 1, createdAt: -1 });
ExportSchema.index({ userId: 1, status: 1 });
ExportSchema.index({ recordingId: 1 });
ExportSchema.index({ status: 1, createdAt: 1 }); // export recovery (editExportQueue.ts), was a full scan
// One running export per edit and settings: a second identical request finds the first.
ExportSchema.index({ activeKey: 1 }, { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } });

// Models (takes and edits can be put in the Trash: models/trash.ts)
withTrash(RecordingSchema); withTrash(EditSchema);
// Shows too (agent-soft-delete): hidden from every read while in the Trash.
withSoftDelete(ProjectSchema);
export const Project = mongoose.model<IProject>('Project', ProjectSchema);
export const Recording = mongoose.model<IRecording>('Recording', RecordingSchema);
export const Edit = mongoose.model<IEdit>('Edit', EditSchema);
export const Export = mongoose.model<IExport>('Export', ExportSchema);

export default Project;
