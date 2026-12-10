import mongoose, { Document, Schema } from 'mongoose';

export interface ITrackProxy {
  status: 'none' | 'making' | 'ready' | 'error';
  /** Why a copy is (or is not) made, in plain words for logs and support. */
  reason?: string;
  /** Storage key, under uploads/proxies/ so the recording's purge removes it. */
  key?: string;
  progress?: number;
  sizeBytes?: number;
  error?: string;
}

export interface ITrack extends Document {
  recordingId: mongoose.Types.ObjectId;
  participantId: mongoose.Types.ObjectId;

  // Source identification
  sourceId: string; // 'camera-1', 'screen-1', 'mic-1', etc.
  /** 'music': sound played through Cue (soundboard, clips into the show), recorded on its own (utils/musicFilter.ts). */
  sourceType: 'camera' | 'screen' | 'mic' | 'system-audio' | 'hdmi' | 'browser' | 'program' | 'music';
  sourceName: string; // Display name: "John's Camera", "Screen Share", etc.

  // Track type
  type: 'video' | 'audio';

  // File reference (processed track file)
  s3Bucket: string;
  s3Key: string; // Full S3 path to processed track file
  url: string; // CDN URL for playback
  size: number;
  checksum?: string;

  // Media metadata
  codec: string; // e.g., 'h264', 'vp9', 'aac', 'opus'
  bitrate: number; // bits per second
  duration: number; // seconds
  format: string; // 'mp4', 'webm', 'mp3', etc.

  // Video-specific metadata
  resolution?: string; // '1920x1080', '1280x720', etc.
  width?: number;
  height?: number;
  fps?: number;
  aspectRatio?: string; // '16:9', '4:3', etc.

  // Audio-specific metadata
  sampleRate?: number; // 44100, 48000, etc.
  channels?: number; // 1 (mono), 2 (stereo), etc.
  audioCodec?: string;

  // Read from the file itself after upload (services/media/probe.ts). `width`/`height` above are as SHOWN:
  // already turned by `rotation`, the degrees clockwise the stored picture must be turned to stand upright.
  rotation?: number;
  hasAudio?: boolean;
  hasVideo?: boolean;
  /** ffprobe's container name, e.g. 'mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'avi'. */
  container?: string;
  /** The longest gap between keyframes in the first minute, seconds (seek cost in the browser). */
  keyframeGapSec?: number;
  probedAt?: Date;
  /** A light H.264/AAC copy for playing in the browser (editor, Library). Export always reads the original. */
  proxy?: ITrackProxy;

  // Processing
  status: 'processing' | 'ready' | 'error';
  processingError?: string;
  processedAt?: Date;

  // Chunks that make up this track
  chunkIds: mongoose.Types.ObjectId[]; // References to Chunk collection
  chunkCount: number;

  // Quality profile
  qualityProfile: 'source' | 'high' | 'medium' | 'low';
  isOriginalQuality: boolean; // True if this is the source/lossless version

  // Waveform data (for audio visualization)
  waveformData?: number[]; // Array of amplitude values
  waveformGenerated?: boolean;

  // UI state
  hidden: boolean; // Hide from UI (e.g., video track used only for playback)
  /** Stretches of this computer-sound track silenced in its file (services/musicFilter.ts muteComputerSound). */
  soundMutes?: Array<{ startSec: number; endSec: number }>;
  displayOrder?: number; // Order in timeline/editor

  // Translation/dubbing (for translated audio tracks)
  targetLanguage?: string; // ISO language code: 'es', 'fr', 'de'
  voiceId?: string; // TTS voice ID used for dubbing
  isTranslatedTrack?: boolean;
  originalTrackId?: mongoose.Types.ObjectId; // Reference to original track

  // Timestamps
  createdAt: Date;
  updatedAt: Date;

  // Instance methods
  markAsReady(): Promise<ITrack>;
  markAsError(error: string): Promise<ITrack>;
  addChunk(chunkId: mongoose.Types.ObjectId): Promise<ITrack>;
}

const TrackSchema = new Schema<ITrack>(
  {
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: true,
      index: true,
    },
    participantId: {
      type: Schema.Types.ObjectId,
      ref: 'Participant',
      required: true,
      index: true,
    },
    sourceId: {
      type: String,
      required: true,
      index: true,
    },
    sourceType: {
      type: String,
      enum: ['camera', 'screen', 'mic', 'system-audio', 'hdmi', 'browser', 'program', 'music'],
      required: true,
    },
    sourceName: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: ['video', 'audio'],
      required: true,
      index: true,
    },
    s3Bucket: {
      type: String,
      required: true,
    },
    s3Key: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    url: {
      type: String,
      required: true,
    },
    size: {
      type: Number,
      required: true,
    },
    checksum: {
      type: String,
    },
    codec: {
      type: String,
      required: true,
    },
    bitrate: {
      type: Number,
      required: true,
    },
    duration: {
      type: Number,
      required: true,
    },
    format: {
      type: String,
      required: true,
    },
    resolution: {
      type: String,
    },
    width: {
      type: Number,
    },
    height: {
      type: Number,
    },
    fps: {
      type: Number,
    },
    aspectRatio: {
      type: String,
    },
    sampleRate: {
      type: Number,
    },
    channels: {
      type: Number,
    },
    audioCodec: {
      type: String,
    },
    rotation: { type: Number },
    hasAudio: { type: Boolean },
    hasVideo: { type: Boolean },
    container: { type: String },
    keyframeGapSec: { type: Number },
    probedAt: { type: Date },
    proxy: {
      type: new Schema({
        status: { type: String, enum: ['none', 'making', 'ready', 'error'], required: true },
        reason: String, key: String, progress: Number, sizeBytes: Number, error: String,
      }, { _id: false }),
      default: undefined,
    },
    status: {
      type: String,
      enum: ['processing', 'ready', 'error'],
      default: 'processing',
      index: true,
    },
    processingError: {
      type: String,
    },
    processedAt: {
      type: Date,
    },
    chunkIds: [{
      type: Schema.Types.ObjectId,
      ref: 'Chunk',
    }],
    chunkCount: {
      type: Number,
      default: 0,
    },
    qualityProfile: {
      type: String,
      enum: ['source', 'high', 'medium', 'low'],
      default: 'source',
    },
    isOriginalQuality: {
      type: Boolean,
      default: true,
    },
    waveformData: {
      type: [Number],
    },
    waveformGenerated: {
      type: Boolean,
      default: false,
    },
    hidden: {
      type: Boolean,
      default: false,
    },
    soundMutes: { type: [{ _id: false, startSec: Number, endSec: Number }], default: undefined },
    displayOrder: {
      type: Number,
    },
    targetLanguage: {
      type: String,
    },
    voiceId: {
      type: String,
    },
    isTranslatedTrack: {
      type: Boolean,
      default: false,
    },
    originalTrackId: {
      type: Schema.Types.ObjectId,
      ref: 'Track',
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for common queries
TrackSchema.index({ recordingId: 1, type: 1 }); // Get all video or audio tracks
TrackSchema.index({ recordingId: 1, participantId: 1 }); // Get participant's tracks
TrackSchema.index({ recordingId: 1, sourceId: 1 }); // Get tracks for specific source
TrackSchema.index({ participantId: 1, type: 1, createdAt: -1 }); // Participant's tracks by type
TrackSchema.index({ status: 1, updatedAt: -1 }); // Processing status queries
TrackSchema.index({ isTranslatedTrack: 1, originalTrackId: 1 }); // Find translations

// Virtual for CDN URL (in case url field is not populated)
TrackSchema.virtual('cdnUrl').get(function() {
  if (this.url) return this.url;
  if (process.env.CDN_URL) {
    return `${process.env.CDN_URL}/${this.s3Key}`;
  }
  return `https://${this.s3Bucket}.s3.amazonaws.com/${this.s3Key}`;
});

// Instance methods
TrackSchema.methods.markAsReady = async function() {
  this.status = 'ready';
  this.processedAt = new Date();
  return this.save();
};

TrackSchema.methods.markAsError = async function(error: string) {
  this.status = 'error';
  this.processingError = error;
  return this.save();
};

TrackSchema.methods.addChunk = async function(chunkId: mongoose.Types.ObjectId) {
  if (!this.chunkIds.includes(chunkId)) {
    this.chunkIds.push(chunkId);
    this.chunkCount = this.chunkIds.length;
    return this.save();
  }
  return this;
};

// Static methods
TrackSchema.statics.findByRecording = function(recordingId: string) {
  return this.find({
    recordingId,
    status: { $ne: 'error' }, // Exclude failed tracks
  }).sort({ displayOrder: 1, createdAt: 1 });
};

TrackSchema.statics.findByParticipant = function(recordingId: string, participantId: string) {
  return this.find({
    recordingId,
    participantId,
    status: { $ne: 'error' },
  }).sort({ type: 1, sourceType: 1 }); // Video first, then audio
};

TrackSchema.statics.findVideoTracks = function(recordingId: string) {
  return this.find({
    recordingId,
    type: 'video',
    status: 'ready',
  });
};

TrackSchema.statics.findAudioTracks = function(recordingId: string) {
  return this.find({
    recordingId,
    type: 'audio',
    status: 'ready',
  });
};

TrackSchema.statics.findBySource = function(recordingId: string, sourceId: string) {
  return this.findOne({
    recordingId,
    sourceId,
  });
};

export const Track = mongoose.model<ITrack>('Track', TrackSchema);
export default Track;
