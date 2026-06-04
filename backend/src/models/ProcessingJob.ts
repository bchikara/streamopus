import mongoose, { Document, Schema } from 'mongoose';

export interface IProcessingStage {
  name: string; // 'download_chunks', 'validate', 'concatenate', 'extract_audio', 'generate_thumbnail'
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  progress: number; // 0-100
  startedAt?: Date;
  completedAt?: Date;
  error?: string;

  // Stage-specific metadata
  metadata?: {
    // Download stage
    chunksDownloaded?: number;
    chunksFailed?: number;
    totalChunks?: number;

    // Concatenate stage
    outputPath?: string;
    outputSize?: number;

    // Extract audio stage
    audioPath?: string;
    audioSize?: number;

    // Generate thumbnail stage
    thumbnailPath?: string;
    thumbnailSize?: number;

    // Generic
    duration?: number; // Stage duration in ms
    [key: string]: unknown;
  };
}

export type ProcessingStageMetadata = NonNullable<IProcessingStage['metadata']>;

export interface IProcessingJob extends Document {
  recordingId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;

  // Job type
  type: 'recording-processing' | 'transcription' | 'translation' | 'export';

  // Processing stages
  stages: IProcessingStage[];

  // Overall status
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  currentStage?: string; // Name of currently running stage
  overallProgress: number; // 0-100 (weighted average of all stages)

  // Input data
  input: {
    chunkIds?: string[]; // For recording processing
    participantId?: string;
    streamTypes?: string[];

    // For other job types
    sourceTrackId?: mongoose.Types.ObjectId;
    targetLanguage?: string;
    exportFormat?: string;
    [key: string]: unknown;
  };

  // Output data
  output?: {
    videoPath?: string;
    audioPath?: string;
    thumbnailPath?: string;
    trackIds?: mongoose.Types.ObjectId[];
    duration?: number;
    [key: string]: unknown;
  };

  // Retry logic
  attemptCount: number;
  maxAttempts: number;
  lastError?: string;
  canRetry: boolean;

  // Performance metrics
  metrics?: {
    totalDuration?: number; // Total processing time in ms
    downloadSpeed?: number; // MB/s
    processingSpeed?: number; // x realtime (e.g., 2.0x = 2x faster than realtime)
    cpuUsage?: number; // Percentage
    memoryUsage?: number; // MB
  };

  // Queue management
  queuePosition?: number;
  priority: number; // Higher = more urgent (default: 0)
  bullJobId?: string; // Reference to Bull queue job ID

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  cancelledAt?: Date;

  // Instance methods
  startStage(stageName: string): Promise<IProcessingJob>;
  updateStageProgress(stageName: string, progress: number, metadata?: ProcessingStageMetadata): Promise<IProcessingJob>;
  completeStage(stageName: string, metadata?: ProcessingStageMetadata): Promise<IProcessingJob>;
  failStage(stageName: string, error: string): Promise<IProcessingJob>;
  complete(output?: ProcessingJobOutput): Promise<IProcessingJob>;
  fail(error: string): Promise<IProcessingJob>;
  cancel(): Promise<IProcessingJob>;
  retry(): Promise<IProcessingJob>;
}

export type ProcessingJobOutput = NonNullable<IProcessingJob['output']>;

const ProcessingStageSchema = new Schema<IProcessingStage>({
  name: {
    type: String,
    required: true,
  },
  status: {
    type: String,
    enum: ['pending', 'running', 'completed', 'failed', 'skipped'],
    default: 'pending',
  },
  progress: {
    type: Number,
    default: 0,
    min: 0,
    max: 100,
  },
  startedAt: {
    type: Date,
  },
  completedAt: {
    type: Date,
  },
  error: {
    type: String,
  },
  metadata: {
    type: Schema.Types.Mixed,
    default: {},
  },
});

const ProcessingJobSchema = new Schema<IProcessingJob>(
  {
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: true,
      index: true,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['recording-processing', 'transcription', 'translation', 'export'],
      required: true,
      index: true,
    },
    stages: [ProcessingStageSchema],
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    currentStage: {
      type: String,
    },
    overallProgress: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    input: {
      type: Schema.Types.Mixed,
      required: true,
    },
    output: {
      type: Schema.Types.Mixed,
    },
    attemptCount: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    lastError: {
      type: String,
    },
    canRetry: {
      type: Boolean,
      default: true,
    },
    metrics: {
      type: Schema.Types.Mixed,
    },
    queuePosition: {
      type: Number,
    },
    priority: {
      type: Number,
      default: 0,
      index: true,
    },
    bullJobId: {
      type: String,
      index: true,
    },
    startedAt: {
      type: Date,
    },
    completedAt: {
      type: Date,
    },
    cancelledAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for common queries
ProcessingJobSchema.index({ status: 1, priority: -1, createdAt: 1 }); // Queue management
ProcessingJobSchema.index({ recordingId: 1, type: 1, status: 1 }); // Find jobs for recording
ProcessingJobSchema.index({ type: 1, status: 1, updatedAt: -1 }); // Job monitoring
ProcessingJobSchema.index({ bullJobId: 1 }); // Link to Bull queue

// Instance methods
ProcessingJobSchema.methods.startStage = async function(stageName: string) {
  const stage = this.stages.find((s: IProcessingStage) => s.name === stageName);
  if (stage) {
    stage.status = 'running';
    stage.startedAt = new Date();
    stage.progress = 0;

    this.currentStage = stageName;
    this.status = 'processing';
    if (!this.startedAt) {
      this.startedAt = new Date();
    }

    return this.save();
  }
  throw new Error(`Stage not found: ${stageName}`);
};

ProcessingJobSchema.methods.updateStageProgress = async function(
  stageName: string,
  progress: number,
  metadata?: ProcessingStageMetadata
) {
  const stage = this.stages.find((s: IProcessingStage) => s.name === stageName);
  if (stage) {
    stage.progress = Math.min(100, Math.max(0, progress));
    if (metadata) {
      stage.metadata = { ...stage.metadata, ...metadata };
    }

    // Calculate overall progress (weighted average)
    const totalStages = this.stages.length;
    const completedProgress = this.stages.reduce((sum, s) => sum + s.progress, 0);
    this.overallProgress = Math.floor(completedProgress / totalStages);

    return this.save();
  }
};

ProcessingJobSchema.methods.completeStage = async function(
  stageName: string,
  metadata?: ProcessingStageMetadata
) {
  const stage = this.stages.find((s: IProcessingStage) => s.name === stageName);
  if (stage) {
    stage.status = 'completed';
    stage.progress = 100;
    stage.completedAt = new Date();
    if (metadata) {
      stage.metadata = { ...stage.metadata, ...metadata };
    }

    // Calculate stage duration
    if (stage.startedAt && stage.completedAt) {
      const duration = stage.completedAt.getTime() - stage.startedAt.getTime();
      stage.metadata = { ...stage.metadata, duration };
    }

    // Update overall progress
    const totalStages = this.stages.length;
    const completedProgress = this.stages.reduce((sum, s) => sum + s.progress, 0);
    this.overallProgress = Math.floor(completedProgress / totalStages);

    return this.save();
  }
};

ProcessingJobSchema.methods.failStage = async function(
  stageName: string,
  error: string
) {
  const stage = this.stages.find((s: IProcessingStage) => s.name === stageName);
  if (stage) {
    stage.status = 'failed';
    stage.error = error;
    stage.completedAt = new Date();

    this.status = 'failed';
    this.lastError = `${stageName}: ${error}`;
    this.attemptCount += 1;

    // Check if can retry
    if (this.attemptCount >= this.maxAttempts) {
      this.canRetry = false;
    }

    return this.save();
  }
};

ProcessingJobSchema.methods.complete = async function(output?: ProcessingJobOutput) {
  this.status = 'completed';
  this.completedAt = new Date();
  this.currentStage = undefined;
  this.overallProgress = 100;

  if (output) {
    this.output = { ...this.output, ...output };
  }

  // Calculate total duration
  if (this.startedAt && this.completedAt) {
    const totalDuration = this.completedAt.getTime() - this.startedAt.getTime();
    this.metrics = { ...this.metrics, totalDuration };
  }

  return this.save();
};

ProcessingJobSchema.methods.fail = async function(error: string) {
  this.status = 'failed';
  this.lastError = error;
  this.attemptCount += 1;
  this.completedAt = new Date();

  if (this.attemptCount >= this.maxAttempts) {
    this.canRetry = false;
  }

  return this.save();
};

ProcessingJobSchema.methods.cancel = async function() {
  this.status = 'cancelled';
  this.cancelledAt = new Date();
  this.canRetry = false;
  return this.save();
};

ProcessingJobSchema.methods.retry = async function() {
  if (!this.canRetry || this.attemptCount >= this.maxAttempts) {
    throw new Error('Cannot retry job - max attempts reached');
  }

  // Reset stages to pending
  this.stages.forEach((stage) => {
    if (stage.status === 'failed') {
      stage.status = 'pending';
      stage.progress = 0;
      stage.error = undefined;
      stage.startedAt = undefined;
      stage.completedAt = undefined;
    }
  });

  this.status = 'pending';
  this.currentStage = undefined;
  this.overallProgress = 0;
  this.lastError = undefined;

  return this.save();
};

// Static methods
ProcessingJobSchema.statics.findPendingJobs = function() {
  return this.find({
    status: 'pending',
  }).sort({ priority: -1, createdAt: 1 });
};

ProcessingJobSchema.statics.findByRecording = function(recordingId: string) {
  return this.find({ recordingId }).sort({ createdAt: -1 });
};

ProcessingJobSchema.statics.findActiveJobs = function() {
  return this.find({
    status: { $in: ['pending', 'processing'] },
  }).sort({ priority: -1, createdAt: 1 });
};

ProcessingJobSchema.statics.findFailedJobs = function() {
  return this.find({
    status: 'failed',
    canRetry: true,
  }).sort({ updatedAt: -1 });
};

export const ProcessingJob = mongoose.model<IProcessingJob>('ProcessingJob', ProcessingJobSchema);
export default ProcessingJob;
