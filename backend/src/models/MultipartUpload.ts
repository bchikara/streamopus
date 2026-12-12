import mongoose, { Document, Schema } from 'mongoose';

export interface ICompletedPart {
  partNumber: number;
  ETag: string;
  size: number;
  uploadedAt: Date;
}

export interface IMultipartUpload extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  sessionId?: mongoose.Types.ObjectId; // Studio session this upload belongs to (optional — file uploads have none)
  recordingClientId?: string; // Client-generated recordingId, links uploads from same recording session
  /** Studio take segments only; see InitiateUploadParams in types/services.ts. */
  streamType?: 'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music';
  segmentIndex?: number;
  segmentStartMs?: number;
  /** A take segment the orphan sweep found assembled (services/takeOrphans.ts); it is not looked at again. */
  orphanCheckedAt?: Date;
  /** A file of several imported together: "<recordingId>:<slot>" (services/multitrack/multitrackImport.ts). */
  multitrack?: string;
  /** Library files: matches a re-picked file to this upload after a reload (services/multipartResume/resumable.ts). */
  fingerprint?: string;
  /** Library files: bytes per part, so a resumed upload cuts the file the same way. */
  partSize?: number;
  /** Sent from a phone with a "From your phone" link (services/phoneUpload.ts): that link's id. */
  phoneUploadId?: mongoose.Types.ObjectId;
  /** A take segment recorded by a phone used as someone's camera (services/phoneCamera.ts): that phone's id. */
  phoneCameraId?: mongoose.Types.ObjectId;
  /** A whole file once it became a recording. */
  recordingId?: mongoose.Types.ObjectId;
  uploadId: string; // R2 multipart upload ID
  key: string; // R2 object key (path in bucket)
  bucket: string; // R2 bucket name
  fileName: string; // Original filename
  fileSize: number; // Total file size in bytes
  fileType: 'video' | 'audio' | 'image';
  mimeType: string;
  totalParts: number; // Total number of parts to upload
  completedParts: ICompletedPart[]; // Parts that have been uploaded
  status: 'pending' | 'uploading' | 'completed' | 'failed' | 'aborted';
  error?: string; // Error message if failed
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;

  // Methods
  isComplete(): boolean;
  getProgress(): number;
  getUploadedSize(): number;
}

const CompletedPartSchema = new Schema<ICompletedPart>({
  partNumber: { type: Number, required: true },
  ETag: { type: String, required: true },
  size: { type: Number, required: true },
  uploadedAt: { type: Date, default: Date.now },
});

const MultipartUploadSchema = new Schema<IMultipartUpload>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', index: true },
    recordingClientId: { type: String, index: true },
    streamType: { type: String, enum: ['camera', 'screen', 'screen2', 'screen3', 'audio', 'wav', 'phone', 'music'] },
    segmentIndex: { type: Number, min: 0 },
    segmentStartMs: { type: Number, min: 0 },
    orphanCheckedAt: { type: Date },
    multitrack: { type: String, maxlength: 40 },
    fingerprint: { type: String, maxlength: 120 },
    partSize: { type: Number, min: 1 },
    phoneUploadId: { type: Schema.Types.ObjectId, ref: 'PhoneUpload', index: true, sparse: true },
    phoneCameraId: { type: Schema.Types.ObjectId, ref: 'PhoneCamera' },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
    uploadId: { type: String, required: true, unique: true, index: true },
    key: { type: String, required: true },
    bucket: { type: String, required: true, default: 'opus' },
    fileName: { type: String, required: true },
    fileSize: { type: Number, required: true },
    fileType: { type: String, enum: ['video', 'audio', 'image'], required: true },
    mimeType: { type: String, required: true },
    totalParts: { type: Number, required: true },
    completedParts: [CompletedPartSchema],
    status: {
      type: String,
      enum: ['pending', 'uploading', 'completed', 'failed', 'aborted'],
      default: 'pending',
      index: true,
    },
    error: { type: String },
    completedAt: { type: Date },
  },
  {
    timestamps: true,
  }
);

// Index for cleanup queries
MultipartUploadSchema.index({ status: 1, createdAt: 1 });

// A person's unfinished uploads (the upload tray's "paused" list) and the stale sweep by last activity.
MultipartUploadSchema.index({ userId: 1, status: 1, updatedAt: -1 });
MultipartUploadSchema.index({ status: 1, updatedAt: 1 });

// Take assembly reads every segment of one take for one user, per stream, in order.
MultipartUploadSchema.index({ recordingClientId: 1, userId: 1, streamType: 1, segmentIndex: 1 });

// Method to check if upload is complete
MultipartUploadSchema.methods.isComplete = function (): boolean {
  return this.completedParts.length === this.totalParts;
};

// Method to get upload progress
MultipartUploadSchema.methods.getProgress = function (): number {
  return (this.completedParts.length / this.totalParts) * 100;
};

// Method to get total uploaded size
MultipartUploadSchema.methods.getUploadedSize = function (): number {
  return this.completedParts.reduce((sum, part) => sum + part.size, 0);
};

export const MultipartUpload = mongoose.model<IMultipartUpload>(
  'MultipartUpload',
  MultipartUploadSchema
);
