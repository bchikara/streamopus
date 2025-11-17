import mongoose, { Document, Schema } from 'mongoose';

export interface IChunk extends Document {
  recordingId?: mongoose.Types.ObjectId; // Optional - will be set when Recording is created
  tempRecordingId?: string; // Frontend's temporary recording ID (rec_timestamp_random) - for correlation
  sessionId?: mongoose.Types.ObjectId; // Session this chunk belongs to
  participantId: mongoose.Types.ObjectId;
  sourceId: string; // 'camera-1', 'screen-1', 'mic-1', etc.

  // Storage
  s3Bucket: string;
  s3Key: string; // Full S3 path: recordings/{participantId}/{sourceType}/{chunkId}.webm
  size: number;
  checksum?: string; // MD5/SHA256 for integrity validation

  // Sequence
  chunkIndex: number; // Ordered sequence number
  timestamp: number; // Recording timestamp in milliseconds
  duration: number; // Chunk duration in milliseconds
  sourceStartOffset?: number; // When this source started relative to recording start (ms) - 0 = started with recording, 10000 = started 10s later

  // Session-based timing (for distributed recording sync)
  sessionStartTime?: number; // When the session started (absolute timestamp in ms)
  chunkStartTime?: number; // When this chunk started (absolute timestamp in ms)
  participantJoinTime?: number; // When this participant joined the session (absolute timestamp in ms)
  sessionOffset?: number; // Milliseconds from session start to chunk start (calculated)
  participantOffset?: number; // Milliseconds from participant join to chunk start (calculated)

  // Source metadata
  sourceType: 'camera' | 'screen' | 'mic' | 'system-audio' | 'hdmi' | 'browser';
  streamType: 'video' | 'audio' | 'audio-video'; // What the chunk contains

  // Upload tracking
  uploadStatus: 'pending' | 'uploading' | 'completed' | 'failed';
  uploadedAt?: Date;
  uploadRetryCount: number;
  uploadError?: string;

  // Validation
  isValid: boolean;
  validationError?: string;
  validatedAt?: Date;

  // Processing
  processedAt?: Date;
  trackId?: mongoose.Types.ObjectId; // Linked after processing

  // Lifecycle & cleanup
  retentionPolicy: 'delete-after-processing' | 'archive' | 'keep';
  scheduledDeletionAt?: Date; // When chunk should be deleted
  deletedAt?: Date; // Soft delete

  // Timestamps
  createdAt: Date;
  updatedAt: Date;

  // Instance methods
  markAsProcessed(trackId: mongoose.Types.ObjectId): Promise<IChunk>;
  softDelete(): Promise<IChunk>;
}

const ChunkSchema = new Schema<IChunk>(
  {
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: false, // Optional initially - will be set when Recording is created
      index: true,
    },
    tempRecordingId: {
      type: String,
      required: false,
      index: true, // Index for fast lookup during finalization
    },
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
      required: false,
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
    s3Bucket: {
      type: String,
      required: true,
    },
    s3Key: {
      type: String,
      required: true,
      unique: true, // Prevent duplicate uploads
      index: true,
    },
    size: {
      type: Number,
      required: true,
    },
    checksum: {
      type: String,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    timestamp: {
      type: Number,
      required: true,
    },
    duration: {
      type: Number,
      required: true,
      default: 10000, // Default 10 second chunks
    },
    sourceStartOffset: {
      type: Number,
      required: false,
      default: 0, // Default to 0 (started with recording)
    },
    // Session-based timing fields
    sessionStartTime: {
      type: Number,
      required: false,
    },
    chunkStartTime: {
      type: Number,
      required: false,
    },
    participantJoinTime: {
      type: Number,
      required: false,
    },
    sessionOffset: {
      type: Number,
      required: false,
    },
    participantOffset: {
      type: Number,
      required: false,
    },
    sourceType: {
      type: String,
      enum: ['camera', 'screen', 'mic', 'system-audio', 'hdmi', 'browser'],
      required: true,
    },
    streamType: {
      type: String,
      enum: ['video', 'audio', 'audio-video'],
      required: true,
      default: 'audio-video',
    },
    uploadStatus: {
      type: String,
      enum: ['pending', 'uploading', 'completed', 'failed'],
      default: 'completed', // Chunks are uploaded before creating this record
      index: true,
    },
    uploadedAt: {
      type: Date,
    },
    uploadRetryCount: {
      type: Number,
      default: 0,
    },
    uploadError: {
      type: String,
    },
    isValid: {
      type: Boolean,
      default: true, // Assume valid until proven otherwise
    },
    validationError: {
      type: String,
    },
    validatedAt: {
      type: Date,
    },
    processedAt: {
      type: Date,
    },
    trackId: {
      type: Schema.Types.ObjectId,
      ref: 'Track',
    },
    retentionPolicy: {
      type: String,
      enum: ['delete-after-processing', 'archive', 'keep'],
      default: 'delete-after-processing', // Default: clean up after processing
    },
    scheduledDeletionAt: {
      type: Date,
    },
    deletedAt: {
      type: Date,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for common queries
ChunkSchema.index({ recordingId: 1, chunkIndex: 1 }); // Get chunks in order
ChunkSchema.index({ recordingId: 1, sourceId: 1, chunkIndex: 1 }); // Get chunks for specific source
ChunkSchema.index({ participantId: 1, createdAt: -1 }); // Participant's chunks
ChunkSchema.index({ sessionId: 1, participantId: 1, recordingId: 1, createdAt: -1 }); // Finalization queue
ChunkSchema.index({ uploadStatus: 1, uploadRetryCount: 1 }); // Find failed uploads
ChunkSchema.index({ retentionPolicy: 1, scheduledDeletionAt: 1 }); // Cleanup queries
ChunkSchema.index({ processedAt: 1, deletedAt: 1 }); // Find unprocessed chunks

// Virtual for CDN URL
ChunkSchema.virtual('url').get(function() {
  if (process.env.CDN_URL) {
    return `${process.env.CDN_URL}/${this.s3Key}`;
  }
  return `https://${this.s3Bucket}.s3.amazonaws.com/${this.s3Key}`;
});

// Instance methods
ChunkSchema.methods.markAsProcessed = async function(trackId: mongoose.Types.ObjectId) {
  this.processedAt = new Date();
  this.trackId = trackId;

  // Schedule deletion based on retention policy
  if (this.retentionPolicy === 'delete-after-processing') {
    // Delete 7 days after processing (grace period for retries)
    const gracePeriodDays = parseInt(process.env.CHUNK_RETENTION_DAYS || '7');
    this.scheduledDeletionAt = new Date(Date.now() + gracePeriodDays * 24 * 60 * 60 * 1000);
  }

  return this.save();
};

ChunkSchema.methods.softDelete = async function() {
  this.deletedAt = new Date();
  return this.save();
};

// Static methods
ChunkSchema.statics.findByRecording = function(recordingId: string) {
  return this.find({
    recordingId,
    deletedAt: null, // Exclude soft-deleted
  }).sort({ chunkIndex: 1 });
};

ChunkSchema.statics.findBySource = function(recordingId: string, sourceId: string) {
  return this.find({
    recordingId,
    sourceId,
    deletedAt: null,
  }).sort({ chunkIndex: 1 });
};

ChunkSchema.statics.findUnprocessed = function() {
  return this.find({
    processedAt: null,
    uploadStatus: 'completed',
    isValid: true,
    deletedAt: null,
  });
};

ChunkSchema.statics.findForCleanup = function() {
  return this.find({
    deletedAt: null,
    scheduledDeletionAt: { $lte: new Date() },
  });
};

export const Chunk = mongoose.model<IChunk>('Chunk', ChunkSchema);
export default Chunk;
