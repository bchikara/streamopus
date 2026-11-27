import mongoose, { Document, Schema } from 'mongoose';

/**
 * One import from a link, Google Drive or Dropbox (Add recordings; services/urlImport/runImport.ts).
 * The desktop dialog polls it while the server downloads and reads the file.
 * Deleted 7 days after it was made; the recording it made stays.
 * `driveToken`: for a Drive file, the person's short-lived Google access token
 * (drive.file scope, about an hour), sealed (utils/secretBox) and removed as
 * soon as the download ends, however it ends. No refresh token is ever kept.
 */
export type UrlImportState = 'queued' | 'downloading' | 'reading' | 'done' | 'failed' | 'cancelled';
export type UrlImportSource = 'link' | 'drive' | 'dropbox';
export const OPEN_IMPORT_STATES: UrlImportState[] = ['queued', 'downloading', 'reading'];

export interface IUrlImport extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  source: UrlImportSource;
  url: string;
  host: string;
  driveToken?: string;
  name: string;
  state: UrlImportState;
  bytes: number;
  total?: number;
  maxBytes: number;
  error?: string;
  recordingId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const UrlImportSchema = new Schema<IUrlImport>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    source: { type: String, enum: ['link', 'drive', 'dropbox'], default: 'link' },
    url: { type: String, required: true, maxlength: 2048 },
    driveToken: { type: String, select: false, maxlength: 8192 },
    host: { type: String, required: true, maxlength: 255 },
    name: { type: String, required: true, maxlength: 200 },
    state: { type: String, enum: ['queued', 'downloading', 'reading', 'done', 'failed', 'cancelled'], default: 'queued' },
    bytes: { type: Number, default: 0 },
    total: { type: Number },
    maxBytes: { type: Number, required: true },
    error: { type: String, maxlength: 500 },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
  },
  { timestamps: true },
);

UrlImportSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });

export const UrlImport = mongoose.model<IUrlImport>('UrlImport', UrlImportSchema);
